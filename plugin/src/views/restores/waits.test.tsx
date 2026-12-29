// What a restore waits for, on the pages: the wizard's note before it runs (with the look inside the
// backup only when asked), and the restore's page while it runs and after Velero gave up.

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

const list = (items: any[] = [], more = {}) => ({ items, loaded: true, error: null, missing: false, forbidden: false, ...more });
const v = vi.hoisted(() => ({}) as any);
const files = vi.hoisted(() => ({ contents: null as null | (() => Promise<any>), reads: 0 }));
vi.mock('../../api/velero', () => ({ useVelero: () => v, usePods: () => v.pods, readItems: (l: any) => (l.loaded && !l.error ? l.items : null) }));
vi.mock('../../api/artifacts', () => ({
  ArtifactUnavailable: class extends Error {},
  gunzip: async (b: Uint8Array) => b,
  readArtifact: () => {
    files.reads++;
    return files.contents!();
  },
}));
vi.mock('../../shell/nav', () => ({ hrefFor: () => '/', headlampUrl: () => null }));
vi.mock('../backups/actions', () => ({ artifactContext: () => ({ ns: 'velero', location: null, can: { download: true, exec: true } }) }));
vi.mock('../../model/backupContents', () => ({ backupObjects: (x: any) => x }));

import { copiedVolumes, RestoreWaitNote, useRestoreWaits, waitConsequences } from './WaitCheck';
import { RestoreWaiting } from './Waiting';

const meta = (name: string, namespace = 'shop', more = {}) => ({ name, namespace, creationTimestamp: '2026-12-01T00:00:00Z', ...more });
const stoppedVm = { metadata: meta('web'), spec: { runStrategy: 'Halted', template: { spec: { volumes: [{ name: 'root', dataVolume: { name: 'web-root' } }] } } }, status: { created: false } };
const upload = (pvc: string) => ({ metadata: meta(`u-${pvc}`, 'velero', { labels: { 'velero.io/backup-name': 'shop-1' } }), spec: { sourceNamespace: 'shop', sourcePVC: pvc, csiSnapshot: { storageClass: 'topolvm-provisioner' } }, status: { phase: 'Completed' } });
const download = (name: string, pvc: string, status: object) => ({ metadata: meta(name, 'velero', { labels: { 'velero.io/restore-name': 'r1' } }), spec: { targetVolume: { namespace: 'shop', pvc } }, status });

beforeEach(() => {
  files.reads = 0;
  Object.assign(v, {
    ns: 'velero',
    capabilities: { kubevirt: true },
    nodeAgents: { flags: {}, configMap: 'velero-node-agent' },
    server: { configMaps: {} },
    configMaps: list([{ metadata: meta('velero-node-agent', 'velero'), data: { 'c.json': '{}' } }]),
    dataUploads: list([upload('web-root')]),
    dataDownloads: list(),
    storageClasses: list([{ metadata: { name: 'topolvm-provisioner' }, volumeBindingMode: 'WaitForFirstConsumer' }]),
    pvcs: list(),
    vms: list(),
    pods: list(),
    nodeAgentPods: list([{ metadata: meta('na', 'velero'), spec: { nodeName: 'n1' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } }]),
  });
});

const backup = { metadata: { name: 'shop-1', uid: 'u' }, spec: { includedNamespaces: ['shop'], snapshotMoveData: true }, status: { phase: 'Completed', startTimestamp: '2026-12-29T03:00:00Z' } } as any;
const file = (json: any) => ({ loading: false, data: { via: 'exec', shape: 'file', json }, error: null, reload: () => undefined }) as any;
const seen: { lines?: string[] } = {};

function Wizard({ resources, spec = { backupName: 'shop-1' } }: { resources: any; spec?: any }) {
  const w = useRestoreWaits(backup, spec, undefined, file(resources), file([]));
  seen.lines = waitConsequences(w);
  return <RestoreWaitNote w={w} />;
}

describe('before a restore', () => {
  it('names the stopped VM and its disk, what happens and what to do, also in the change preview', () => {
    v.vms = list([stoppedVm]);
    render(<Wizard resources={{ 'v1/Pod': [], 'kubevirt.io/v1/VirtualMachine': ['shop/web'] }} spec={{ backupName: 'shop-1', namespaceMapping: { shop: 'shop-2' } }} />);
    expect(screen.getByText('This restore will wait: nothing uses 1 volume it brings back')).toBeTruthy();
    expect(screen.getByText('The VM shop-2/web stays stopped after the restore: its disk web-root.')).toBeTruthy();
    expect(screen.getByText(/After 30 minutes Velero gives up: the restore ends Partially failed/)).toBeTruthy();
    expect(seen.lines?.[1]).toMatch(/^Start the VM shop-2\/web while the restore runs/);
    expect(screen.queryByRole('button', { name: /Look inside/ })).toBeNull();
  });

  it("the server's default modifier counts only when its ConfigMap exists", () => {
    v.server = { configMaps: { defaultResourceModifier: 'velero-default-resource-modifiers' } };
    v.vms = list([stoppedVm]);
    const resources = { 'v1/Pod': [], 'kubevirt.io/v1/VirtualMachine': ['shop/web'] };
    const { unmount } = render(<Wizard resources={resources} />);
    expect(screen.getByText('This restore will wait: nothing uses 1 volume it brings back')).toBeTruthy();
    unmount();
    v.configMaps = list([...v.configMaps.items, { metadata: meta('velero-default-resource-modifiers', 'velero'), data: { 'm.yaml': 'version: v1' } }]);
    render(<Wizard resources={resources} />);
    expect(screen.queryByText(/will wait/)).toBeNull();
    expect(screen.getByText(/also the server's default one\), so Cellar cannot tell/)).toBeTruthy();
  });

  it('a pod that is gone: says it cannot tell, and looks inside the backup only when asked', async () => {
    files.contents = async () => ({ bytes: { pods: [], claims: [], vms: [], workloads: [] } });
    render(<Wizard resources={{ 'v1/Pod': ['shop/api-1'] }} />);
    expect(screen.getByText(/^Cellar cannot tell from the backup's lists whether something uses shop\/web-root/)).toBeTruthy();
    expect(files.reads).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Look inside the backup' }));
    expect(await screen.findByText('shop/web-root: no pod in the backup uses it.')).toBeTruthy();
    expect(files.reads).toBe(1);
    expect(screen.queryByText(/cannot tell/)).toBeNull();
  });

  it('contents that cannot be read leave "cannot tell", with the reason', async () => {
    files.contents = async () => Promise.reject(new Error('The contents end too early'));
    render(<Wizard resources={{ 'v1/Pod': ['shop/api-1'] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Look inside the backup' }));
    expect(await screen.findByText(/could not read the backup's contents\. The contents end too early/)).toBeTruthy();
    expect(screen.getByText(/^Cellar cannot tell from/)).toBeTruthy();
  });

  it('nothing to say on classes that bind at once', () => {
    v.storageClasses = list([{ metadata: { name: 'topolvm-provisioner' }, volumeBindingMode: 'Immediate' }]);
    const { container } = render(<Wizard resources={{ 'v1/Pod': [] }} />);
    expect(container.textContent).toBe('');
  });

  it('delayed binding ignored: no wait, but a VM with two disks can be split', () => {
    v.configMaps = list([{ metadata: meta('velero-node-agent', 'velero'), data: { 'c.json': '{"restorePVC":{"ignoreDelayBinding":true}}' } }]);
    v.dataUploads = list([upload('web-root'), upload('web-data')]);
    const two = { ...stoppedVm, spec: { ...stoppedVm.spec, template: { spec: { volumes: [{ dataVolume: { name: 'web-root' } }, { dataVolume: { name: 'web-data' } }] } } } };
    v.vms = list([two]);
    render(<Wizard resources={{ 'v1/Pod': [], 'kubevirt.io/v1/VirtualMachine': ['shop/web'] }} />);
    expect(screen.getByText(/the disks of shop\/web can land on different nodes/)).toBeTruthy();
    expect(screen.queryByText(/will wait/)).toBeNull();
  });

  it('the volumes copied out: from the uploads, else from the backup’s details, else not known', () => {
    const info = [{ pvcNamespace: 'shop', pvcName: 'data', snapshotDataMoved: true }, { pvcNamespace: 'shop', pvcName: 'snap', snapshotDataMoved: false }];
    expect(copiedVolumes([upload('web-root')], null)).toEqual([{ namespace: 'shop', pvc: 'web-root', storageClass: 'topolvm-provisioner' }]);
    expect(copiedVolumes([], info)).toEqual([{ namespace: 'shop', pvc: 'data' }]);
    expect(copiedVolumes(null, null)).toBeNull();
    expect(copiedVolumes([], null)).toBeNull();
    expect(copiedVolumes([{ ...upload('x'), status: { phase: 'Failed' } }], [])).toEqual([]);
  });
});

describe('a restore that runs', () => {
  const restore = (phase: string) => ({ metadata: { name: 'r1' }, status: { phase } }) as any;
  const now = Date.parse('2026-12-29T10:05:00Z');
  const podOf = (claim: string) => ({ metadata: meta('api-1'), spec: { volumes: [{ persistentVolumeClaim: { claimName: claim } }] }, status: { phase: 'Pending' } });
  const pending = (name: string) => ({ metadata: meta(name), spec: { storageClassName: 'topolvm-provisioner' }, status: { phase: 'Pending' } });

  it('says which volume it waits for, of which VM, the way out, the deadline and what is held up', () => {
    v.vms = list([stoppedVm]);
    v.pvcs = list([pending('web-root'), pending('data')]);
    v.pods = list([podOf('data')]);
    v.dataDownloads = list([download('d1', 'web-root', { phase: 'Accepted', acceptedByNode: 'n1', acceptedTimestamp: '2026-12-29T10:00:00Z' }), download('d2', 'data', {})]);
    render(<RestoreWaiting r={restore('WaitingForPluginOperations')} now={now} />);
    expect(screen.getByText('Waiting for something to use shop/web-root, a disk of the VM web')).toBeTruthy();
    expect(screen.getByText(/^The VM web is stopped, so nothing uses its disk\. Start it/)).toBeTruthy();
    expect(screen.getByText(/after 30 minutes: the restore will end Partially failed.*Held up behind it: shop\/data\. The node agent on n1 starts no other download/)).toBeTruthy();
    // Cellar starts nothing itself.
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the volumes that wait after it, and what to do for them now', () => {
    v.vms = list([stoppedVm]);
    v.pvcs = list([pending('old'), pending('web-root'), pending('data')]);
    v.pods = list([podOf('data')]);
    v.dataDownloads = list([download('d1', 'old', { phase: 'Accepted', acceptedByNode: 'n1', acceptedTimestamp: '2026-12-29T10:00:00Z' }), download('d2', 'web-root', {}), download('d3', 'data', {})]);
    render(<RestoreWaiting r={restore('WaitingForPluginOperations')} now={now} />);
    expect(screen.getByText('Nothing uses shop/web-root (a disk of the VM web) either: Velero waits for it next, another 30 minutes. Start the VM shop/web now too.')).toBeTruthy();
    expect(screen.getByText(/Held up behind it: shop\/data\. The node agent/)).toBeTruthy();
  });

  it('every node agent waits: says once what none took, and with each what stands ready on its node', () => {
    const agent = (node: string) => ({ ...v.nodeAgentPods.items[0], metadata: meta(`na-${node}`, 'velero'), spec: { nodeName: node } });
    v.nodeAgentPods = list([agent('n1'), agent('n2')]);
    v.pvcs = list([pending('a'), pending('b'), pending('web-root')]);
    v.vms = list([stoppedVm]);
    const accepted = (node: string, at: string) => ({ phase: 'Accepted', acceptedByNode: node, acceptedTimestamp: at });
    v.dataDownloads = list([download('d1', 'a', accepted('n1', '2026-12-29T10:00:00Z')), download('d2', 'b', accepted('n2', '2026-12-29T10:01:00Z')), download('d3', 'web-root', {}), download('d4', 'data', { phase: 'Prepared', node: 'n2' })]);
    render(<RestoreWaiting r={restore('WaitingForPluginOperations')} now={now} />);
    expect(screen.getAllByText(/^Nothing uses shop\/web-root/)).toHaveLength(1);
    expect(screen.getByText(/Held up behind it: shop\/data\. The node agent on n2 starts/)).toBeTruthy();
  });

  it('nothing while it copies, and after the end only what Velero gave up on', () => {
    v.pvcs = list([pending('web-root')]);
    v.dataDownloads = list([download('d1', 'web-root', { phase: 'InProgress', node: 'n1' })]);
    const { container, rerender } = render(<RestoreWaiting r={restore('WaitingForPluginOperations')} now={now} />);
    expect(container.textContent).toBe('');
    v.dataDownloads = list([download('d1', 'web-root', { phase: 'Failed', message: 'error to expose snapshot: error to wait target PVC consumed, shop/web-root: context deadline exceeded' })]);
    rerender(<RestoreWaiting r={restore('PartiallyFailed')} now={now} />);
    expect(screen.getByText('Velero gave up on shop/web-root: nothing used it in time')).toBeTruthy();
    expect(screen.getByText(/Delete what this restore made of it .*and restore again/)).toBeTruthy();
  });
});
