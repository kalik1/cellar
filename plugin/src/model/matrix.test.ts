import { buildMatrix, driverClasses, matrixVerdict, MatrixWorld, storageNotes, withVeleroMark } from './matrix';
import { obj } from './testing';

const LBL = { 'velero.io/csi-volumesnapshot-class': 'true' };
const vsc = (name: string, driver: string, o: { labels?: Record<string, string>; annotations?: Record<string, string> } = {}) =>
  obj('VolumeSnapshotClass', name, { driver, metadata: { name, ...o } } as any);
const sc = (name: string, provisioner: string, def = false) =>
  obj('StorageClass', name, { provisioner, metadata: { name, annotations: def ? { 'storageclass.kubernetes.io/is-default-class': 'true' } : undefined } } as any);

// The devlab: csi-hostpath-sc (CSI, marked class), local-nosnap (static local), standard (local-path, host paths).
const devlab = (o: Partial<MatrixWorld> = {}): MatrixWorld => ({
  storageClasses: [sc('standard', 'rancher.io/local-path'), sc('local-nosnap', 'kubernetes.io/no-provisioner'), sc('csi-hostpath-sc', 'hostpath.csi.k8s.io', true)],
  snapshotClasses: [vsc('csi-hostpath-snapclass', 'hostpath.csi.k8s.io', { labels: LBL })],
  csiDrivers: [obj('CSIDriver', 'hostpath.csi.k8s.io')],
  pvs: [obj('PersistentVolume', 'pvc-1', { spec: { storageClassName: 'standard', hostPath: { path: '/var/local-path/x' } } })],
  pvcs: [obj('PersistentVolumeClaim', 'a', { spec: { storageClassName: 'csi-hostpath-sc' } }), obj('PersistentVolumeClaim', 'b', { spec: { storageClassName: 'standard' } })],
  snapshotApi: true,
  csiFeature: true,
  nodeAgents: true,
  ...o,
});

describe('driverClasses (GetVolumeSnapshotClassForStorageClass at v1.19.0)', () => {
  it('the first marked class by name wins; else the default; else the only one', () => {
    expect(driverClasses('d', [vsc('zeta', 'd', { labels: LBL }), vsc('alpha', 'd', { labels: { 'velero.io/csi-volumesnapshot-class': '' } })])).toMatchObject({
      chosen: 'alpha',
      marked: ['alpha', 'zeta'],
      why: expect.stringMatching(/first by name of the 2/),
    });
    expect(driverClasses('d', [vsc('a', 'd'), vsc('b', 'd', { annotations: { 'snapshot.storage.kubernetes.io/is-default-class': 'false' } })]).chosen).toBe('b');
    expect(driverClasses('d', [vsc('a', 'd')]).chosen).toBe('a');
    expect(driverClasses('d', [vsc('a', 'd'), vsc('b', 'd')]).chosen).toBeUndefined();
    expect(driverClasses('d', [vsc('a', 'd'), vsc('b', 'd')]).why).toMatch(/none marked/);
  });
});

describe('buildMatrix', () => {
  it('the devlab: default class first; CSI ready, local static no snapshot, local-path no file copy', () => {
    const rows = buildMatrix(devlab());
    expect(rows.map(r => r.name)).toEqual(['csi-hostpath-sc', 'local-nosnap', 'standard']);
    expect(rows[0].cells.map(c => c.state)).toEqual(['ready', 'ready', 'ready']);
    expect(rows[0].cells[0].words).toBe('Class csi-hostpath-snapclass (marked for Velero)');
    expect(rows[1].cells.map(c => c.state)).toEqual(['no', 'no', 'ready']);
    expect(rows[2].cells.map(c => c.state)).toEqual(['no', 'no', 'no']);
    expect(rows[2].cells[2].words).toMatch(/Host path/);
    expect(rows[0].volumes).toBe(1);
  });

  it('offers to mark a class when the driver has classes but none Velero can take', () => {
    const rows = buildMatrix(devlab({ snapshotClasses: [vsc('a', 'hostpath.csi.k8s.io'), vsc('b', 'hostpath.csi.k8s.io')] }));
    expect(rows[0].cells[0]).toMatchObject({ state: 'fix', mark: { driver: 'hostpath.csi.k8s.io', className: 'a' } });
  });

  it('says why: no snapshot API, no EnableCSI, no node agent', () => {
    expect(buildMatrix(devlab({ snapshotApi: false }))[0].cells[1].words).toMatch(/snapshot API/);
    expect(buildMatrix(devlab({ csiFeature: false }))[0].cells[1].words).toMatch(/EnableCSI/);
    const noAgents = buildMatrix(devlab({ nodeAgents: false }))[0].cells;
    expect(noAgents.map(c => c.state)).toEqual(['no', 'ready', 'no']);
  });

  it("leaves out Rook's bucket classes: they make buckets, not volumes", () => {
    const rows = buildMatrix(devlab({ storageClasses: [...devlab().storageClasses, sc('velero-test-bucket', 'rook-ceph.ceph.rook.io/bucket')] }));
    expect(rows.map(r => r.name)).toEqual(['csi-hostpath-sc', 'local-nosnap', 'standard']);
  });

  it('the verdict counts the classes in use', () => {
    expect(matrixVerdict(buildMatrix(devlab()))).toEqual({ sentence: '1 of 2 StorageClasses in use can be copied out of the cluster; one cannot.', tone: 'err' });
  });
});

describe('storage notes and the mark', () => {
  it('names where snapshots live', () => {
    expect(storageNotes('topolvm.io')[0]).toMatch(/same volume group, on the same node/);
    expect(storageNotes('openshift-storage.rbd.csi.ceph.com')[0]).toMatch(/same Ceph pool/);
    expect(storageNotes('nfs.csi.k8s.io')[0]).toMatch(/full tar copies/);
  });

  it('adds or removes only the Velero label', () => {
    const c = vsc('a', 'd', { labels: { app: 'x' } });
    expect(withVeleroMark(c, true).metadata.labels).toEqual({ app: 'x', 'velero.io/csi-volumesnapshot-class': 'true' });
    expect(withVeleroMark(withVeleroMark(c, true), false).metadata.labels).toEqual({ app: 'x' });
    expect(withVeleroMark(vsc('b', 'd', { labels: LBL }), false).metadata.labels).toBeUndefined();
  });
});
