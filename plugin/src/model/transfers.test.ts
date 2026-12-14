import { obj, T } from './testing';
import { allTransfers, cancelConsequences, nodeLanes, speedOf, toTransfer, waitReason, withCancel } from './transfers';

const du = (name: string, phase: string, o: { node?: string; done?: number; total?: number; started?: string } = {}) =>
  obj('DataUpload', name, {
    metadata: { name, namespace: 'velero', labels: { 'velero.io/backup-name': 'shop-1' }, creationTimestamp: '2026-12-14T03:00:00Z' },
    spec: { sourceNamespace: 'shop', sourcePVC: 'data', datamover: 'velero' },
    status: { phase, node: o.node, progress: { bytesDone: o.done, totalBytes: o.total }, startTimestamp: o.started },
  });
const pvb = obj('PodVolumeBackup', 'files-1', { metadata: { name: 'files-1', labels: { 'velero.io/backup-name': 'files-fsb-1' } }, spec: { node: 'w1', pod: { namespace: 'files', name: 'files-0' }, volume: 'uploads', uploaderType: 'kopia' }, status: { phase: 'Completed' } });
const agent = (node: string, ready = true) => obj('Pod', `node-agent-${node}`, { spec: { nodeName: node }, status: { phase: 'Running', conditions: [{ type: 'Ready', status: ready ? 'True' : 'False' }] } });

describe('transfers', () => {
  it('reads the four kinds alike', () => {
    expect(toTransfer('DataUpload', du('a', 'InProgress', { node: 'w1' }))).toMatchObject({ target: 'shop/data', owner: 'shop-1', node: 'w1', running: true, final: false, dataMover: 'velero' });
    expect(toTransfer('PodVolumeBackup', pvb)).toMatchObject({ target: 'files/files-0, volume uploads', owner: 'files-fsb-1', node: 'w1', final: true, dataMover: 'kopia' });
    expect(allTransfers({ dataUploads: [du('a', 'Completed'), du('b', 'InProgress')], dataDownloads: [], podVolumeBackups: [], podVolumeRestores: [] }).map(x => x.name)).toEqual(['b', 'a']);
  });

  it('speed from the start time', () => {
    const x = toTransfer('DataUpload', du('a', 'InProgress', { node: 'w1', done: 100 * 2 ** 20, total: 1024 * 2 ** 20, started: '2026-12-14T03:00:00Z' }));
    expect(speedOf(x, T('2026-12-14T03:00:10Z'))).toBeCloseTo(10 * 2 ** 20);
    expect(speedOf(toTransfer('DataUpload', du('b', 'New')), T('2026-12-14T03:00:10Z'))).toBeNull();
  });

  it('one lane per node, with its agent and slots', () => {
    const xs = [toTransfer('DataUpload', du('a', 'InProgress', { node: 'w1', done: 10, total: 100 })), toTransfer('DataUpload', du('b', 'Prepared', { node: 'w1' }))];
    const lanes = nodeLanes([obj('Node', 'cp'), obj('Node', 'w1')], [agent('w1')], xs, T('2026-12-14T03:01:00Z'), () => 1);
    expect(lanes.map(l => [l.node, l.agent, l.active.length, l.copying.length, l.bytesDone, l.totalBytes])).toEqual([
      ['cp', 'none', 0, 0, 0, 0],
      ['w1', 'ready', 2, 1, 10, 100],
    ]);
    expect(waitReason(xs[1], { agentsReady: 1, prepareQueue: 5, preparing: 0, lanes })).toMatch(/free slot on w1: 1 copying, 1 at a time/);
  });

  it('why it waits', () => {
    const n = toTransfer('DataUpload', du('n', 'New'));
    expect(waitReason(n, { agentsReady: 0, prepareQueue: 5, preparing: 0, lanes: [] })).toMatch(/No node agent/);
    expect(waitReason(n, { agentsReady: 1, prepareQueue: 5, preparing: 5, lanes: [] })).toMatch(/prepare queue: 5/);
    expect(waitReason(toTransfer('DataUpload', du('a', 'Accepted', { node: 'w1' })), { agentsReady: 1, prepareQueue: 5, preparing: 1, lanes: [] })).toMatch(/Being prepared by w1/);
    expect(waitReason(toTransfer('DataUpload', du('c', 'Completed')), { agentsReady: 1, prepareQueue: 5, preparing: 0, lanes: [] })).toBeNull();
  });

  it('cancel: the consequences, and only spec.cancel changes', () => {
    expect(cancelConsequences(toTransfer('DataUpload', du('a', 'InProgress')))[1]).toMatch(/backup shop-1 ends Partially failed/);
    const o = du('a', 'InProgress');
    expect(withCancel(o).spec).toEqual({ ...o.spec, cancel: true });
  });
});
