import { backup, ns, obj, schedule } from '../model/testing';
import { NO_LISTS, vmRows } from '../model/vms';
import { excludedNote } from '../ui/reasons';
import { protectionOf, sectionBackUpNote, sectionBackUpReason, sectionNames } from './protection';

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

  describe('a PVC or a namespace Velero leaves out keeps its older recovery points; no schedule counts', () => {
    const EX = { 'velero.io/exclude-from-backup': 'true' };
    const pvc = (labels?: Record<string, string>) => obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'shop', labels } });
    // Made while the namespace was labelled: Velero wrote it into the backup's excludedNamespaces.
    const whileNsLabelled = backup('shop-3', { at: '2026-12-14T05:00:00Z', ns: ['*'], spec: { excludedNamespaces: ['shop'] } });
    // Made while only the PVC was labelled: nothing in the backup's spec says so.
    const whilePvcLabelled = backup('shop-4', { at: '2026-12-14T06:00:00Z', ns: ['shop'] });

    it('a PVC labelled itself: the newest backup of its namespace, which may not hold it (no trace in the spec)', () => {
      const p = protectionOf(pvc(EX), [whilePvcLabelled, ...backups], schedules, ns('shop'));
      expect(p).toMatchObject({ excluded: 'object', schedules: [] });
      expect(p.last?.metadata.name).toBe('shop-4');
      expect(protectionOf(pvc(EX), backups, schedules, ns('shop')).last?.metadata.name).toBe('shop-1');
    });

    it('a PVC in a labelled namespace: backups made while the label was set are not counted, the older ones are', () => {
      const p = protectionOf(pvc(), [whileNsLabelled, ...backups], schedules, ns('shop', EX));
      expect(p).toMatchObject({ excluded: 'namespace', schedules: [] });
      expect(p.last?.metadata.name).toBe('shop-1');
    });

    it('a labelled namespace: the same, by the backups\' own excludedNamespaces', () => {
      const p = protectionOf(ns('shop', EX), [whileNsLabelled, ...backups], schedules);
      expect(p).toMatchObject({ excluded: 'object', schedules: [] });
      expect(p.last?.metadata.name).toBe('shop-1');
      // Only backups made while it was labelled: none kept.
      expect(protectionOf(ns('shop', EX), [whileNsLabelled], schedules).last).toBeUndefined();
    });

    it('without the label nothing changes', () => {
      expect(protectionOf(pvc(), backups, schedules, ns('shop'))).toMatchObject({ excluded: null });
      expect(protectionOf(pvc(), backups, schedules, ns('shop')).schedules.map(x => x.s.metadata.name)).toEqual(['nightly', 'paused']);
      expect(protectionOf(ns('shop'), [whileNsLabelled, ...backups], schedules).last?.metadata.name).toBe('shop-1');
    });

    it('Back up now (its namespace) is off only when the namespace is left out, with the label and where it is set', () => {
      expect(sectionBackUpReason('PersistentVolumeClaim', 'namespace', 'shop', true)).toBe('Velero leaves this PVC out of every new backup: velero.io/exclude-from-backup=true is set on its namespace shop');
      expect(sectionBackUpReason('Namespace', 'object', 'shop', false)).toBe('Velero leaves this namespace out of every new backup: velero.io/exclude-from-backup=true is set on the namespace');
      expect(sectionBackUpReason('Namespace', null, 'shop', false)).toBeNull();
      expect(sectionBackUpReason('PersistentVolumeClaim', null, 'shop', false)).toBeNull();
      expect(sectionBackUpNote('Namespace', 'object', false)).toBeNull();
      expect(sectionBackUpNote('PersistentVolumeClaim', 'namespace', true)).toBeNull();
    });

    it('a PVC labelled itself in a labelled namespace: Back up now is off (Velero refuses the namespace), with the namespace reason and no PVC note', () => {
      const p = protectionOf(pvc(EX), backups, schedules, ns('shop', EX));
      expect(p.excluded).toBe('object');
      expect(sectionBackUpReason('PersistentVolumeClaim', p.excluded, 'shop', true)).toBe('Velero leaves this PVC out of every new backup: velero.io/exclude-from-backup=true is set on its namespace shop');
      expect(sectionBackUpNote('PersistentVolumeClaim', p.excluded, true)).toBeNull();
      // A labelled Namespace's own page: the same reason whatever is passed for its namespace.
      expect(sectionBackUpReason('Namespace', 'object', 'shop', false)).toBe('Velero leaves this namespace out of every new backup: velero.io/exclude-from-backup=true is set on the namespace');
    });

    it('a PVC labelled itself keeps Back up now (Velero backs its namespace up, without the PVC), with a warning', () => {
      expect(sectionBackUpReason('PersistentVolumeClaim', 'object', 'shop', false)).toBeNull();
      expect(sectionBackUpNote('PersistentVolumeClaim', 'object', false)).toBe('The backup of its namespace leaves this PVC out: velero.io/exclude-from-backup=true is set on the PVC.');
      expect(sectionBackUpNote('PersistentVolumeClaim', null, false)).toBeNull();
    });

    it('the warning: a labelled PVC gets the VM\'s words (pick a backup made before the label); a labelled namespace, the namespace words', () => {
      expect(excludedNote('object', sectionNames('PersistentVolumeClaim').thing)).toBe(
        "Its schedules no longer protect it; remove the label to back it up again. Every backup made while the label is set leaves the PVC out, and nothing in a backup's spec says so: before you restore, pick a backup made before the label was set."
      );
      expect(excludedNote('object', sectionNames('Namespace').thing)).toBe(excludedNote('namespace', 'PVC'));
      expect(excludedNote('object', sectionNames('Namespace').thing)).toMatch(/Backups made while the label was set leave the namespace out and are not counted here/);
    });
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
    expect(own).toMatchObject({ excluded: 'object', schedules: [], unsure: true });
    expect(own.last?.metadata.name).toBe('shop-1');
    expect(inNs.unsure).toBe(false);
  });

  describe('a namespace labelled now, by the server\'s version (Velero writes it into backups since 1.10.0)', () => {
    const EX = { 'velero.io/exclude-from-backup': 'true' };
    const pvc = obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'shop' } });
    // A backup made after the label by a server that did not record it: nothing in its spec leaves shop out.
    const unrecorded = backup('shop-5', { at: '2026-12-14T09:00:00Z', ns: ['shop'] });
    const since = Date.parse('2026-12-14T08:00:00Z');

    it('known and recording (1.19.0): the backups\' specs decide, as before, and no dating is said', () => {
      const p = protectionOf(pvc, [unrecorded, ...backups], schedules, ns('shop', EX), undefined, { recorded: true, since: null });
      expect(p.last?.metadata.name).toBe('shop-5');
      expect(p.dated).toBeNull();
      expect(protectionOf(pvc, [unrecorded, ...backups], schedules, ns('shop', EX)).last?.metadata.name).toBe('shop-5');
    });

    it('older (1.9.x) or unknown: only backups made before the label\'s time count, and the dating is said', () => {
      for (const recorded of [false, null]) {
        const p = protectionOf(pvc, [unrecorded, ...backups], schedules, ns('shop', EX), undefined, { recorded, since });
        expect(p.last?.metadata.name).toBe('shop-1');
        expect(p.dated).toEqual({ recorded, since });
        // The labelled namespace's own section: the same.
        expect(protectionOf(ns('shop', EX), [unrecorded, ...backups], schedules, null, undefined, { recorded, since }).last?.metadata.name).toBe('shop-1');
      }
    });

    it('older or unknown, and no time for the label: no backup counts', () => {
      const p = protectionOf(pvc, [unrecorded, ...backups], schedules, ns('shop', EX), undefined, { recorded: null, since: null });
      expect(p.last).toBeUndefined();
      expect(p.dated).toEqual({ recorded: null, since: null });
    });

    it('a namespace not labelled now: the dating changes nothing', () => {
      const p = protectionOf(pvc, [unrecorded, ...backups], schedules, ns('shop'), undefined, { recorded: null, since: null });
      expect(p.last?.metadata.name).toBe('shop-5');
      expect(p.dated).toBeNull();
    });
  });

  it('labelled itself, a VM or a PVC is unsure (its last recovery point carries the caveat); a labelled namespace, or one inside it, is not', () => {
    const EX = { 'velero.io/exclude-from-backup': 'true' };
    const pvc = (labels?: Record<string, string>) => obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'shop', labels } });
    expect(protectionOf(pvc(EX), backups, schedules, ns('shop'))).toMatchObject({ excluded: 'object', unsure: true });
    expect(protectionOf(pvc(), backups, schedules, ns('shop', EX))).toMatchObject({ excluded: 'namespace', unsure: false });
    expect(protectionOf(ns('shop', EX), backups, schedules)).toMatchObject({ excluded: 'object', unsure: false });
    expect(protectionOf(pvc(), backups, schedules, ns('shop'))).toMatchObject({ excluded: null, unsure: false });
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

  it('a VM backup with file copies: the details section and the VM list say the same', () => {
    const vm = obj('VirtualMachine', 'vm1', { apiVersion: 'kubevirt.io/v1', metadata: { name: 'vm1', namespace: 'shop' }, spec: { template: { spec: { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'vm1-disk' } }] } } } });
    const forVm = { 'cellar.magesgate.com/vm': 'vm1', 'cellar.magesgate.com/vm-namespace': 'shop' };
    // File copy leaves no count in the status; Velero writes the server's default into the spec when it starts.
    const fsb = backup('vm1-fsb', { at: '2026-12-14T04:00:00Z', ns: ['shop'], labels: forVm, spec: { defaultVolumesToFsBackup: true, snapshotMoveData: false } });
    const none = backup('vm1-none', { at: '2026-12-14T05:00:00Z', ns: ['shop'], labels: forVm, spec: { defaultVolumesToFsBackup: false, snapshotMoveData: false } });
    const pvb = (b: string) => obj('PodVolumeBackup', `${b}-x`, { metadata: { name: `${b}-x`, namespace: 'velero', labels: { 'velero.io/backup-name': b } } });
    const both = (sources: typeof NO_LISTS) => {
      const list = vmRows({ vms: [vm], vmis: [], backups: [fsb, none], schedules: [], namespaces: [ns('shop')], sourcesOf: () => sources })[0].last?.metadata.name;
      const details = protectionOf(vm, [fsb, none], [], ns('shop'), () => sources).last?.metadata.name;
      return { list, details };
    };
    // The lists read: what the PodVolumeBackups say.
    expect(both({ dataUploads: [], podVolumeBackups: [pvb('vm1-fsb')] })).toEqual({ list: 'vm1-fsb', details: 'vm1-fsb' });
    expect(both({ dataUploads: [], podVolumeBackups: [pvb('vm1-none')] })).toEqual({ list: 'vm1-none', details: 'vm1-none' });
    expect(both({ dataUploads: [], podVolumeBackups: [] })).toEqual({ list: undefined, details: undefined });
    // Not read (forbidden, or not yet): a backup that asked for file copy holds the disks; one that did not, not.
    expect(both(NO_LISTS)).toEqual({ list: 'vm1-fsb', details: 'vm1-fsb' });
  });
});
