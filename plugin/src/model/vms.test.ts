import yaml from 'js-yaml';
import { parsePolicies } from './policies';
import { backup, ns, obj, schedule, T } from './testing';
import { freezeOf, kubevirtPluginLoaded, vmBackup, vmBackupHolds, vmClaims, vmDisksHeld, vmHeldForSure, vmMethodChoices, vmPolicyConfigMap, vmRackRows, vmRestore, vmRows, vmsRecent } from './vms';

// Fixtures shaped as KubeVirt 1.9 serves them (not from a live cluster: the devlab has no KubeVirt).
const vm = (name: string, o: { status?: string; volumes?: any[] } = {}) =>
  obj('VirtualMachine', name, {
    apiVersion: 'kubevirt.io/v1',
    metadata: { name, namespace: 'vms' },
    spec: { template: { spec: { volumes: o.volumes ?? [{ name: 'root', dataVolume: { name: `${name}-root` } }, { name: 'data', persistentVolumeClaim: { claimName: `${name}-data` } }, { name: 'ci', cloudInitNoCloud: {} }] } } },
    status: { printableStatus: o.status ?? 'Running' },
  });
/** A backup made for one VM, with the volumes its status records (the KubeVirt plugin adds the VM's claims; without it, none). */
const vmMade = (name: string, at: string, snapshots: number) => {
  const b = backup(name, { at, ns: ['vms'], labels: { 'cellar.magesgate.com/vm': 'db', 'cellar.magesgate.com/vm-namespace': 'vms' }, spec: { resourcePolicy: { kind: 'configmap', name: 'cellar-vm-vms-db' }, snapshotMoveData: false } });
  return { ...b, status: { ...b.status, csiVolumeSnapshotsCompleted: snapshots } };
};
const vmi = (name: string, o: { agent?: boolean; skip?: boolean } = {}) =>
  obj('VirtualMachineInstance', name, {
    metadata: { name, namespace: 'vms', annotations: o.skip ? { 'kubevirt.io/skip-backup-hooks': 'true' } : undefined },
    status: { phase: 'Running', conditions: o.agent ? [{ type: 'AgentConnected', status: 'True' }] : [{ type: 'Ready', status: 'True' }] },
  });

describe('virtual machines', () => {
  it('a VM disks are its PVC and DataVolume volumes', () => {
    expect(vmClaims(vm('db'))).toEqual(['db-root', 'db-data']);
  });

  it('guest freeze: agent connected, no agent, opted out, stopped', () => {
    expect(freezeOf(vm('db'), vmi('db', { agent: true }))).toBe('frozen');
    expect(freezeOf(vm('db'), vmi('db'))).toBe('no-agent');
    expect(freezeOf(vm('db'), vmi('db', { agent: true, skip: true }))).toBe('skipped');
    expect(freezeOf(vm('db'), vmi('db', { agent: true }), obj('KubeVirt', 'kubevirt', { metadata: { name: 'kubevirt', annotations: { 'kubevirt.io/skip-backup-hooks': 'true' } } }))).toBe('skipped');
    expect(freezeOf(vm('db', { status: 'Stopped' }), null)).toBe('stopped');
  });

  it('finds the KubeVirt plugin among the server plugins', () => {
    expect(kubevirtPluginLoaded([{ name: 'kubevirt-velero-plugin', image: 'quay.io/kubevirt/kubevirt-velero-plugin:v0.9.1' }])).toBe(true);
    expect(kubevirtPluginLoaded([{ name: 'velero-plugin-for-aws', image: 'velero/velero-plugin-for-aws:v1.15.0' }])).toBe(false);
  });

  it('protected by: whole namespace, part, made for the VM; the last recovery point', () => {
    const rows = vmRows({
      vms: [vm('db'), vm('web')],
      vmis: [vmi('db', { agent: true })],
      namespaces: [ns('vms')],
      schedules: [schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', ns: ['vms'] })],
      backups: [
        backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }),
        vmMade('db-only', '2026-12-14T01:00:00Z', 2),
        backup('apps', { at: '2026-12-14T00:30:00Z', ns: ['vms'], spec: { labelSelector: { matchLabels: { app: 'x' } } } }),
        backup('other', { at: '2026-12-14T00:00:00Z', ns: ['shop'] }),
      ],
    });
    expect(rows[0].backups.map(b => [b.backup.metadata.name, b.cover])).toEqual([
      ['db-only', 'vm'],
      ['apps', 'part'],
      ['vms-1', 'all'],
    ]);
    expect(rows[0].last?.metadata.name).toBe('db-only');
    expect(rows[1].backups.map(b => b.backup.metadata.name)).toEqual(['apps', 'vms-1']);
    expect(rows[1].last?.metadata.name).toBe('vms-1');
    expect(rows[0].schedules.map(s => s.schedule.metadata.name)).toEqual(['nightly']);
    const rack = vmRackRows(rows, { from: T('2026-12-13T00:00:00Z'), to: T('2026-12-15T03:00:00Z'), now: T('2026-12-14T03:00:00Z'), allBackups: [], defaultTtlMs: 30 * 86_400_000 });
    expect(rack[0].marks.filter(m => m.kind === 'backup').map(m => [m.backup?.metadata.name, !!m.partial])).toEqual([
      ['vms-1', false],
      ['apps', true],
      ['db-only', false],
    ]);
    expect(rack[0].marks.some(m => m.kind === 'next')).toBe(true);
    const young = { ...vm('db'), metadata: { ...vm('db').metadata, creationTimestamp: '2026-12-14T00:45:00Z' } };
    const later = vmRows({ vms: [young], vmis: [], namespaces: [ns('vms')], schedules: [], backups: [backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }), backup('db-only', { at: '2026-12-14T01:00:00Z', ns: ['vms'] })] });
    expect(later[0].backups.map(b => b.backup.metadata.name)).toEqual(['db-only']);
  });

  it('back up this VM: a namespace backup with a policy naming the VM (Velero 1.19 namespacedFilterPolicies)', () => {
    const cm = vmPolicyConfigMap(vm('db'), 'velero');
    expect(cm.metadata).toMatchObject({ name: 'cellar-vm.vms.db', namespace: 'velero' });
    expect(vmPolicyConfigMap({ ...vm('b-c'), metadata: { name: 'c', namespace: 'a-b' } }, 'velero').metadata.name).not.toBe(vmPolicyConfigMap({ ...vm('x'), metadata: { name: 'b-c', namespace: 'a' } }, 'velero').metadata.name);
    const parsed = parsePolicies(cm);
    expect(parsed.problems).toEqual([]);
    expect(yaml.load(cm.data['policies.yaml'])).toEqual({
      version: 'v1',
      namespacedFilterPolicies: [{ namespaces: ['vms'], resourceFilters: [{ kinds: ['virtualmachines.kubevirt.io'], names: ['db'] }] }],
    });
    const b = vmBackup(vm('db'), { name: 'db-1', veleroNs: 'velero', volumes: { snapshotVolumes: true, snapshotMoveData: true, defaultVolumesToFsBackup: false }, storageLocation: 'default', ttl: '720h0m0s' });
    expect(b.spec).toEqual({
      includedNamespaces: ['vms'],
      resourcePolicy: { kind: 'configmap', name: 'cellar-vm.vms.db' },
      snapshotVolumes: true,
      snapshotMoveData: true,
      defaultVolumesToFsBackup: false,
      storageLocation: 'default',
      ttl: '720h0m0s',
    });
    // Never narrows the resources: the plugin refuses a running VM without its VMI and pod.
    expect(b.spec?.includedResources).toBeUndefined();
    expect(b.metadata.labels).toEqual({ 'cellar.magesgate.com/vm': 'db', 'cellar.magesgate.com/vm-namespace': 'vms' });
  });

  it('says what a VM backup holds, with and without the KubeVirt plugin', () => {
    // With the plugin: the VM's graph, and not the rest of the namespace.
    expect(vmBackupHolds(true).join(' ')).toMatch(/DataVolumes and PVCs .* what the KubeVirt plugin of Velero adds/);
    expect(vmBackupHolds(true).join(' ')).toMatch(/Not the rest of the namespace/);
    // Without it (seen on Velero 1.19.0): the policy lists VirtualMachines only, so the VM object
    // (with its CRD and the namespace object), never its disks.
    const bare = vmBackupHolds(false).join(' ');
    expect(bare).toMatch(/VirtualMachine object only/);
    expect(bare).toMatch(/not its disks/);
    expect(bare).not.toMatch(/what the KubeVirt plugin of Velero adds/);
  });

  it('restore a VM backup, to its namespace or another', () => {
    const b = backup('db-1', { at: '2026-12-14T01:00:00Z', ns: ['vms'] });
    expect(vmRestore(b, vm('db'), { name: 'r', veleroNs: 'velero' }).spec).toEqual({ backupName: 'db-1', includedNamespaces: ['vms'], restorePVs: true });
    expect(vmRestore(b, vm('db'), { name: 'r', veleroNs: 'velero', targetNamespace: 'vms-copy' }).spec?.namespaceMapping).toEqual({ vms: 'vms-copy' });
  });

  it('a backup is the VM\'s recovery point only when it holds its disks (no KubeVirt plugin: the VM object only)', () => {
    expect(vmDisksHeld('all', vm('db'), null)).toBe(true);
    expect(vmDisksHeld('part', vm('db'), null)).toBe(false);
    expect(vmDisksHeld('vm', vm('db'), vmMade('bare', '2026-12-14T01:00:00Z', 0))).toBe(false);
    expect(vmDisksHeld('vm', vm('db'), vmMade('snaps', '2026-12-14T01:00:00Z', 2))).toBe(true);
    expect(vmDisksHeld('vm', vm('db', { volumes: [{ name: 'ci', cloudInitNoCloud: {} }] }), null)).toBe(true);
    const rows = vmRows({
      vms: [vm('db')],
      vmis: [],
      namespaces: [ns('vms')],
      schedules: [],
      backups: [backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }), vmMade('db-bare', '2026-12-14T01:00:00Z', 0)],
    });
    expect(rows[0].last?.metadata.name).toBe('vms-1');
    expect(rows[0].objectOnly?.metadata.name).toBe('db-bare');
    expect(rows[0].backups.map(b => [b.backup.metadata.name, b.disks])).toEqual([
      ['db-bare', false],
      ['vms-1', true],
    ]);
    const rack = vmRackRows(rows, { from: T('2026-12-13T00:00:00Z'), to: T('2026-12-15T03:00:00Z'), now: T('2026-12-14T03:00:00Z'), allBackups: [], defaultTtlMs: 30 * 86_400_000 });
    expect(rack[0].marks.filter(m => m.kind === 'backup').map(m => [m.backup?.metadata.name, !!m.partial])).toEqual([
      ['vms-1', false],
      ['db-bare', true],
    ]);
  });

  it('Back up this VM starts on a way that can be used', () => {
    expect(vmMethodChoices({ agents: true, csiEnabled: true }).start).toBe('snapshot-and-copy');
    expect(vmMethodChoices({ agents: false, csiEnabled: true }).start).toBe('snapshot');
    const none = vmMethodChoices({ agents: true, csiEnabled: false });
    expect(none.choices.every(c => c.reason)).toBe(true);
    expect(none.choices[0].reason).toMatch(/EnableCSI/);
  });

  it('a VM Velero leaves out (its label, or its namespace\'s) keeps its older backups, and no schedule counts', () => {
    const labelled = { ...vm('db'), metadata: { ...vm('db').metadata, labels: { 'velero.io/exclude-from-backup': 'true' } } };
    // Velero writes a labelled namespace into the backup's excludedNamespaces when it starts it (backup_controller.go:539).
    const whileLabelled = backup('vms-2', { at: '2026-12-14T02:00:00Z', ns: ['vms'], spec: { excludedNamespaces: ['vms'] } });
    const input = {
      vmis: [],
      schedules: [schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', ns: ['vms'] })],
      backups: [backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }), whileLabelled],
    };
    const later = backup('vms-3', { at: '2026-12-14T03:00:00Z', ns: ['vms'] });
    const own = vmRows({ ...input, backups: [...input.backups, later], vms: [labelled], namespaces: [ns('vms')] })[0];
    expect(own).toMatchObject({ excluded: 'object', schedules: [] });
    // A label on the VM leaves no trace in a backup: the newest is the last recovery point (vms-2 left the namespace out).
    expect(own.backups.map(b => b.backup.metadata.name)).toEqual(['vms-3', 'vms-1']);
    expect(own.last?.metadata.name).toBe('vms-3');
    const inNs = vmRows({ ...input, vms: [vm('db')], namespaces: [ns('vms', { 'velero.io/exclude-from-backup': 'true' })] })[0];
    expect(inNs).toMatchObject({ excluded: 'namespace', schedules: [] });
    expect(inNs.backups.map(b => b.backup.metadata.name)).toEqual(['vms-1']);
    expect(inNs.last?.metadata.name).toBe('vms-1');
    const plain = vmRows({ ...input, vms: [vm('db')], namespaces: [ns('vms')] })[0];
    expect(plain.excluded).toBeNull();
    expect(plain.schedules.map(s => s.schedule.metadata.name)).toEqual(['nightly']);
    // The rack: the kept marks, no next run, and a warning tone even with a recovery point of the last hour.
    const rack = vmRackRows([inNs], { from: T('2026-12-13T00:00:00Z'), to: T('2026-12-15T03:00:00Z'), now: T('2026-12-13T03:00:00Z'), allBackups: input.backups, defaultTtlMs: 30 * 86_400_000 })[0];
    expect(rack.marks.map(m => m.kind)).toEqual(['backup']);
    expect(rack).toMatchObject({ tone: 'warn', detail: 'vms, left out of new backups' });
  });

  it('a VM in a namespace labelled now, with a Velero older than 1.10.0 or of an unknown version: only backups made before the label\'s time count', () => {
    const EX = { 'velero.io/exclude-from-backup': 'true' };
    // Made after the label by a server that did not record it in the spec.
    const backups = [backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }), backup('vms-3', { at: '2026-12-14T09:00:00Z', ns: ['vms'] })];
    const input = { vmis: [], schedules: [], backups, vms: [vm('db')], namespaces: [ns('vms', EX)] };
    const since = T('2026-12-14T08:00:00Z');
    const recorded = vmRows({ ...input, datingOf: () => ({ recorded: true, since: null }) })[0];
    expect(recorded.last?.metadata.name).toBe('vms-3');
    expect(recorded.dated).toBeNull();
    for (const r of [false, null]) {
      const row = vmRows({ ...input, datingOf: () => ({ recorded: r, since }) })[0];
      expect(row.backups.map(b => b.backup.metadata.name)).toEqual(['vms-1']);
      expect(row.last?.metadata.name).toBe('vms-1');
      expect(row.dated).toEqual({ recorded: r, since });
    }
    expect(vmRows({ ...input, datingOf: () => ({ recorded: null, since: null }) })[0].last).toBeUndefined();
    // Not labelled now: no dating.
    expect(vmRows({ ...input, namespaces: [ns('vms')], datingOf: () => ({ recorded: null, since: null }) })[0]).toMatchObject({ dated: null });
  });

  describe('a VM labelled itself: its backups stay listed, none is presented as protecting it or as recent', () => {
    const labelled = { ...vm('db'), metadata: { ...vm('db').metadata, labels: { 'velero.io/exclude-from-backup': 'true' } } };
    // Made an hour ago, while the label was set (nothing in it says so), and one made the day before.
    const backups = [backup('vms-1', { at: '2026-12-13T02:00:00Z', ns: ['vms'] }), backup('vms-3', { at: '2026-12-14T02:00:00Z', ns: ['vms'] })];
    const input = { vmis: [], schedules: [], backups, namespaces: [ns('vms')] };
    const now = T('2026-12-14T03:00:00Z');
    const own = vmRows({ ...input, vms: [labelled] })[0];
    const plain = vmRows({ ...input, vms: [vm('db')] })[0];

    it('the rows keep every backup and the last one (Restore can pick an older one); the label on the VM marks it unsure', () => {
      expect(own).toMatchObject({ excluded: 'object', unsure: true });
      expect(own.backups.map(b => [b.backup.metadata.name, b.cover])).toEqual([
        ['vms-3', 'all'],
        ['vms-1', 'all'],
      ]);
      expect(own.last?.metadata.name).toBe('vms-3');
      expect(vmHeldForSure(own)).toBe(false);
      expect(plain.unsure).toBe(false);
      expect(vmHeldForSure(plain)).toBe(true);
      // On its namespace the label is recorded in the backups: not unsure.
      expect(vmRows({ ...input, vms: [vm('db')], namespaces: [ns('vms', { 'velero.io/exclude-from-backup': 'true' })] })[0].unsure).toBe(false);
    });

    it('not counted among the VMs with a recovery point from the last 24 hours', () => {
      expect(vmsRecent([plain], now)).toBe(1);
      expect(vmsRecent([own], now)).toBe(0);
      expect(vmsRecent([own, plain], now)).toBe(1);
    });

    it('its rack row: marks in the warning state with the caveat, never "recovery point kept" in the ok tone', () => {
      const row = vmRackRows([own], { from: T('2026-12-13T00:00:00Z'), to: T('2026-12-15T00:00:00Z'), now, allBackups: backups, defaultTtlMs: 30 * 86_400_000 })[0];
      expect(row).toMatchObject({ tone: 'warn', state: 'recovery points that may not hold it', detail: 'vms, left out of new backups' });
      expect(row.marks.map(m => [m.tone, m.partial, m.caveat])).toEqual([
        ['warn', true, 'may not hold the VM (the label on it)'],
        ['warn', true, 'may not hold the VM (the label on it)'],
      ]);
      const unlabelled = vmRackRows([plain], { from: T('2026-12-13T00:00:00Z'), to: T('2026-12-15T00:00:00Z'), now, allBackups: backups, defaultTtlMs: 30 * 86_400_000 })[0];
      expect(unlabelled.marks.every(m => m.tone === 'ok' && !m.partial && !m.caveat)).toBe(true);
    });
  });
});
