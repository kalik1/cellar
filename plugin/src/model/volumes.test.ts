import { obj } from './testing';
import { csiDriverOf, methodOf, methodSpec, planVolume, snapshotClassFor, VolumeWorld } from './volumes';

const vsc = (name: string, driver: string, o: { labels?: Record<string, string>; annotations?: Record<string, string> } = {}) =>
  obj('VolumeSnapshotClass', name, { driver, metadata: { name, ...o } } as any);

const pvc = (name: string, o: { volumeName?: string; sc?: string; mode?: string; annotations?: Record<string, string> } = {}) =>
  obj('PersistentVolumeClaim', name, {
    metadata: { name, namespace: 'shop', annotations: o.annotations },
    spec: { volumeName: o.volumeName ?? `pv-${name}`, storageClassName: o.sc ?? 'fast', volumeMode: o.mode ?? 'Filesystem' },
  });

const world = (o: Partial<VolumeWorld> = {}): VolumeWorld => ({
  pvs: [obj('PersistentVolume', 'pv-data', { spec: { csi: { driver: 'hostpath.csi.k8s.io' } } }), obj('PersistentVolume', 'pv-local', { spec: { hostPath: { path: '/x' } } })],
  storageClasses: [obj('StorageClass', 'fast', { provisioner: 'hostpath.csi.k8s.io' } as any)],
  snapshotClasses: [vsc('hp-snap', 'hostpath.csi.k8s.io', { labels: { 'velero.io/csi-volumesnapshot-class': 'true' } })],
  csiDrivers: [obj('CSIDriver', 'hostpath.csi.k8s.io')],
  pods: [],
  snapshotApi: true,
  csiFeature: true,
  nodeAgents: true,
  ...o,
});

describe('snapshotClassFor (Velero 1.19 order)', () => {
  const classes = [vsc('a', 'd'), vsc('b', 'd', { annotations: { 'snapshot.storage.kubernetes.io/is-default-class': 'false' } }), vsc('c', 'd', { labels: { 'velero.io/csi-volumesnapshot-class': '' } })];

  it('the PVC annotation, then the backup annotation, then the Velero label, then the default annotation (present), then the only one', () => {
    expect(snapshotClassFor('d', pvc('x', { annotations: { 'velero.io/csi-volumesnapshot-class': 'a' } }), classes).name).toBe('a');
    expect(snapshotClassFor('d', null, classes, { 'velero.io/csi-volumesnapshot-class_d': 'b' }).name).toBe('b');
    expect(snapshotClassFor('d', null, classes)).toEqual({ name: 'c', why: 'marked for Velero' });
    expect(snapshotClassFor('d', null, classes.slice(0, 2))).toEqual({ name: 'b', why: "the driver's default class" });
    expect(snapshotClassFor('d', null, classes.slice(0, 1))).toEqual({ name: 'a', why: 'the only class of the driver' });
    expect(snapshotClassFor('d', null, [vsc('a', 'd'), vsc('z', 'd')]).name).toBeUndefined();
    expect(snapshotClassFor('e', null, classes).why).toBe('no snapshot class for the driver e');
  });
});

describe('planVolume', () => {
  it('snapshot and copy on a CSI volume with a marked class', () => {
    expect(planVolume(pvc('data'), 'snapshot-and-copy', world())).toMatchObject({ method: 'snapshot-and-copy', ready: true, snapshotClass: 'hp-snap', driver: 'hostpath.csi.k8s.io' });
  });

  it('says why a snapshot cannot work, and the fix', () => {
    expect(planVolume(pvc('local'), 'snapshot', world())).toMatchObject({ ready: false, problem: expect.stringMatching(/Not a CSI volume/) });
    expect(planVolume(pvc('data'), 'snapshot', world({ snapshotClasses: [] }))).toMatchObject({ ready: false, fix: expect.stringMatching(/Mark a snapshot class/) });
    expect(planVolume(pvc('data'), 'snapshot', world({ csiFeature: false }))).toMatchObject({ ready: false, problem: expect.stringMatching(/EnableCSI/) });
    expect(planVolume(pvc('data'), 'snapshot-and-copy', world({ nodeAgents: false }))).toMatchObject({ ready: false, problem: expect.stringMatching(/node agent/) });
  });

  it('file copy needs a running pod and a Filesystem volume', () => {
    const pod = obj('Pod', 'web', { metadata: { name: 'web', namespace: 'shop' }, spec: { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'data' } }] }, status: { phase: 'Running' } });
    expect(planVolume(pvc('data'), 'file-copy', world({ pods: [pod] }))).toMatchObject({ method: 'file-copy', ready: true });
    expect(planVolume(pvc('data'), 'file-copy', world({ pods: [] }))).toMatchObject({ ready: false, problem: expect.stringMatching(/No running pod/) });
    expect(planVolume(pvc('data', { mode: 'Block' }), 'file-copy', world({ pods: [pod] }))).toMatchObject({ ready: false });
  });

  it('file copy skips hostPath volumes (dev cluster: local-path)', () => {
    const pod = obj('Pod', 'web', { metadata: { name: 'web', namespace: 'shop' }, spec: { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'local' } }] }, status: { phase: 'Running' } });
    expect(planVolume(pvc('local'), 'file-copy', world({ pods: [pod] }))).toMatchObject({ ready: false, problem: expect.stringMatching(/hostPath/) });
  });

  it('a pod opting a volume in to file copy wins over snapshots', () => {
    const pod = obj('Pod', 'web', {
      metadata: { name: 'web', namespace: 'shop', annotations: { 'backup.velero.io/backup-volumes': 'd' } },
      spec: { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'data' } }] },
      status: { phase: 'Running' },
    });
    expect(planVolume(pvc('data'), 'snapshot', world({ pods: [pod] })).method).toBe('file-copy');
  });

  it('finds the driver from the PV, else the StorageClass', () => {
    expect(csiDriverOf(pvc('data'), world())).toBe('hostpath.csi.k8s.io');
    expect(csiDriverOf(pvc('pending', { volumeName: '' }), world())).toBe('hostpath.csi.k8s.io');
    expect(csiDriverOf(pvc('local'), world())).toBeUndefined();
  });
});

describe('methods', () => {
  it('write explicit false values', () => {
    expect(methodSpec('snapshot')).toEqual({ snapshotVolumes: true, snapshotMoveData: false, defaultVolumesToFsBackup: false });
    expect(methodSpec('skip')).toEqual({ snapshotVolumes: false, snapshotMoveData: false, defaultVolumesToFsBackup: false });
  });

  it('read a spec, server defaults filling the gaps', () => {
    const d = { snapshotMoveData: true, volumesToFsBackup: false };
    expect(methodOf({}, d)).toBe('snapshot-and-copy');
    expect(methodOf({ snapshotMoveData: false }, d)).toBe('snapshot');
    expect(methodOf({ defaultVolumesToFsBackup: true }, d)).toBe('file-copy');
    expect(methodOf({ snapshotVolumes: false }, d)).toBe('skip');
  });
});
