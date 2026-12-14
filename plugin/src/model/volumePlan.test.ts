import { obj } from './testing';
import { planWithPolicies, snapshotClassInOrder } from './volumePlan';
import { VolumeWorld } from './volumes';

const D = 'hostpath.csi.k8s.io';
const LBL = { 'velero.io/csi-volumesnapshot-class': 'true' };
const vsc = (name: string, driver = D, labels?: Record<string, string>) => obj('VolumeSnapshotClass', name, { driver, metadata: { name, labels } } as any);
const pvc = (name: string, o: { annotations?: Record<string, string>; sc?: string } = {}) =>
  obj('PersistentVolumeClaim', name, { metadata: { name, namespace: 'shop', annotations: o.annotations }, spec: { volumeName: `pv-${name}`, storageClassName: o.sc ?? 'fast', volumeMode: 'Filesystem' }, status: { phase: 'Bound' } });
const pod = (annotations: Record<string, string>) =>
  obj('Pod', 'db-0', { metadata: { name: 'db-0', namespace: 'shop', annotations }, spec: { volumes: [{ name: 'data', persistentVolumeClaim: { claimName: 'data' } }] }, status: { phase: 'Running' } });

const world = (o: Partial<VolumeWorld> = {}): VolumeWorld => ({
  pvs: [obj('PersistentVolume', 'pv-data', { spec: { capacity: { storage: '5Gi' }, storageClassName: 'fast', csi: { driver: D } } })],
  storageClasses: [obj('StorageClass', 'fast', { provisioner: D } as any)],
  snapshotClasses: [vsc('b-snap', D, LBL), vsc('a-plain')],
  csiDrivers: [obj('CSIDriver', D)],
  pods: [pod({})],
  snapshotApi: true,
  csiFeature: true,
  nodeAgents: true,
  ...o,
});

const src = (type: string, parameters?: Record<string, unknown>, conditions = {}) => [{ scope: 'backup' as const, name: 'p', policies: [{ conditions, action: { type, parameters } }] }];

describe('snapshotClassInOrder (Velero 1.19, with the policy step)', () => {
  it('PVC annotation, policy, backup annotation, label (first by name), default, only', () => {
    const classes = [vsc('z', D, LBL), vsc('y', D, LBL), vsc('x')];
    expect(snapshotClassInOrder(D, pvc('data', { annotations: { 'velero.io/csi-volumesnapshot-class': 'x' } }), classes, 'z').name).toBe('x');
    expect(snapshotClassInOrder(D, null, classes, 'x')).toEqual({ name: 'x', why: 'named by a volume policy' });
    expect(snapshotClassInOrder(D, null, classes, 'not-mine', { [`velero.io/csi-volumesnapshot-class_${D}`]: 'x' }).name).toBe('x');
    expect(snapshotClassInOrder(D, null, classes)).toEqual({ name: 'y', why: 'marked for Velero' });
  });
});

describe('planWithPolicies', () => {
  it('no policy: the backup and the pods decide (planVolume)', () => {
    expect(planWithPolicies(pvc('data'), 'snapshot-and-copy', true, [], world())).toMatchObject({ method: 'snapshot-and-copy', ready: true, snapshotClass: 'b-snap' });
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('skip', undefined, { storageClass: ['other'] }), world()).policy).toBeUndefined();
  });

  it('skip and custom', () => {
    expect(planWithPolicies(pvc('data'), 'snapshot-and-copy', true, src('skip'), world())).toMatchObject({ method: 'skip', ready: true, policy: { index: 0 } });
    expect(planWithPolicies(pvc('data'), 'snapshot-and-copy', true, src('custom'), world())).toMatchObject({ custom: true });
  });

  it('snapshot: copied out only when the backup moves data; the policy class and data mover', () => {
    expect(planWithPolicies(pvc('data'), 'skip', false, src('snapshot'), world())).toMatchObject({ method: 'snapshot', ready: true });
    expect(planWithPolicies(pvc('data'), 'file-copy', true, src('snapshot', { snapshotClass: 'a-plain', dataMover: 'velero-block' }), world())).toMatchObject({
      method: 'snapshot-and-copy',
      snapshotClass: 'a-plain',
      classWhy: 'named by a volume policy',
      dataMover: 'velero-block',
    });
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('snapshot', { snapshotClass: 'ceph' }), world()).problem).toMatch(/not a class of/);
  });

  it('snapshot overrides a pod opt-in to file copy; fs-backup overrides a pod opt-out', () => {
    const optIn = world({ pods: [pod({ 'backup.velero.io/backup-volumes': 'data' })] });
    expect(planWithPolicies(pvc('data'), 'snapshot', false, [], optIn).method).toBe('file-copy');
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('snapshot'), optIn).method).toBe('snapshot');
    const optOut = world({ pods: [pod({ 'backup.velero.io/backup-volumes-excludes': 'data' })] });
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('fs-backup'), optOut)).toMatchObject({ method: 'file-copy', ready: true });
  });

  it('fs-backup still needs a running pod and node agents', () => {
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('fs-backup'), world({ pods: [] }))).toMatchObject({ method: 'file-copy', ready: false });
    expect(planWithPolicies(pvc('data'), 'snapshot', false, src('fs-backup'), world({ nodeAgents: false }))).toMatchObject({ ready: false });
  });
});
