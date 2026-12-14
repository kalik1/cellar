import { backup, ns, obj, schedule } from '../model/testing';
import { protectionOf } from './protection';

describe('protectionOf (details sections)', () => {
  const backups = [
    backup('shop-1', { at: '2026-12-13T02:00:00Z', ns: ['shop'] }),
    backup('shop-2', { at: '2026-12-14T02:00:00Z', ns: ['shop'], phase: 'Failed' }),
    backup('apps', { at: '2026-12-14T03:00:00Z', ns: ['shop'], spec: { labelSelector: { matchLabels: { app: 'x' } } } }),
    backup('all', { at: '2026-12-12T00:00:00Z', ns: ['*'] }),
  ];
  const schedules = [schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', ns: ['shop'] }), schedule('paused', '0 3 * * *', { created: '2026-12-01T00:00:00Z', ns: ['*'], paused: true })];

  it('a namespace: unpaused schedules, the newest whole recovery point', () => {
    const p = protectionOf(ns('shop'), backups, schedules);
    expect(p.schedules.map(x => [x.s.metadata.name, x.paused])).toEqual([
      ['nightly', false],
      ['paused', true],
    ]);
    expect(p.last?.metadata.name).toBe('shop-1');
  });

  it('a PVC: its namespace', () => {
    const p = protectionOf(obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'wiki' } }), backups, schedules);
    expect(p.ns).toBe('wiki');
    expect(p.schedules.map(x => x.s.metadata.name)).toEqual(['paused']);
    expect(p.last?.metadata.name).toBe('all');
  });

  it('a backup older than the object cannot hold it', () => {
    const late = obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'wiki', creationTimestamp: '2026-12-13T00:00:00Z' } });
    expect(protectionOf(late, backups, schedules).last).toBeUndefined();
  });

  it('Velero leaves out a PVC labelled velero.io/exclude-from-backup=true, or one in a namespace so labelled', () => {
    const pvc = (labels?: Record<string, string>) => obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'shop', labels } });
    const own = protectionOf(pvc({ 'velero.io/exclude-from-backup': 'true' }), backups, schedules);
    expect(own).toMatchObject({ excluded: 'object', schedules: [] });
    expect(own.last).toBeUndefined();
    const inNs = protectionOf(pvc(), backups, schedules, ns('shop', { 'velero.io/exclude-from-backup': 'true' }));
    expect(inNs).toMatchObject({ excluded: 'namespace', schedules: [] });
    expect(inNs.last).toBeUndefined();
    expect(protectionOf(pvc(), backups, schedules, ns('shop')).excluded).toBeNull();
  });

  it('a VM Velero leaves out keeps its older recovery points; no schedule counts', () => {
    const vm = (labels?: Record<string, string>) => obj('VirtualMachine', 'vm1', { apiVersion: 'kubevirt.io/v1', metadata: { name: 'vm1', namespace: 'shop', labels } });
    const vmBackup = backup('vm1-1', { at: '2026-12-14T04:00:00Z', ns: ['shop'], labels: { 'cellar.magesgate.com/vm': 'vm1', 'cellar.magesgate.com/vm-namespace': 'shop' } });
    // Made while the namespace was labelled: Velero wrote it into the backup's excludedNamespaces.
    const whileLabelled = backup('shop-3', { at: '2026-12-14T05:00:00Z', ns: ['shop'], spec: { excludedNamespaces: ['shop'] } });
    const inNs = protectionOf(vm(), [vmBackup, whileLabelled, ...backups], schedules, ns('shop', { 'velero.io/exclude-from-backup': 'true' }));
    expect(inNs).toMatchObject({ excluded: 'namespace', schedules: [] });
    expect(inNs.last?.metadata.name).toBe('vm1-1');
    const own = protectionOf(vm({ 'velero.io/exclude-from-backup': 'true' }), backups, schedules, ns('shop'));
    expect(own).toMatchObject({ excluded: 'object', schedules: [] });
    expect(own.last?.metadata.name).toBe('shop-1');
  });

  it('a VM: a backup made for it without its disks is not its recovery point', () => {
    const vm = obj('VirtualMachine', 'vm1', { apiVersion: 'kubevirt.io/v1', metadata: { name: 'vm1', namespace: 'shop' }, spec: { template: { spec: { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'vm1-disk' } }] } } } });
    const made = (name: string, snapshots: number) => {
      const b = backup(name, { at: '2026-12-14T04:00:00Z', ns: ['shop'], labels: { 'cellar.magesgate.com/vm': 'vm1', 'cellar.magesgate.com/vm-namespace': 'shop' }, spec: { snapshotMoveData: false } });
      return { ...b, status: { ...b.status, csiVolumeSnapshotsCompleted: snapshots } };
    };
    expect(protectionOf(vm, [made('bare', 0)], [], ns('shop')).last).toBeUndefined();
    expect(protectionOf(vm, [made('disks', 1)], [], ns('shop')).last?.metadata.name).toBe('disks');
  });
});
