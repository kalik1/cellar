/*
 * Virtual machines (KubeVirt) for the Virtual machines screen: what
 * protects each VM, its recovery points, whether its guest is frozen for
 * the snapshots, and "Back up this VM".
 *
 * Facts (research.md §7, Velero v1.19.0 code; not live-tested: the devlab
 * has no KubeVirt):
 * - The kubevirt-velero-plugin (a server plugin, an initContainer of the
 *   Velero Deployment) adds a VM's graph to its backup: DataVolumes, PVCs
 *   (and their PVs), the VMI and the virt-launcher pod, instance types,
 *   access credentials, network attachment definitions. Without it a
 *   backup holds the VM object and whatever its filters pick, and a
 *   restore re-imports or loses the disks.
 * - Guest freeze: KubeVirt puts Velero's backup hook annotations on each
 *   virt-launcher pod (virt-freezer --freeze/--unfreeze in container
 *   compute, 60 s). Freezing the file systems needs the QEMU guest agent
 *   in the guest (VMI condition AgentConnected); the annotation
 *   kubevirt.io/skip-backup-hooks: "true" on the VMI (or the KubeVirt CR)
 *   turns it off.
 * - Selecting one VM: a label selector filters only Velero's first pass,
 *   and plugin-added items are checked against the namespace and
 *   resource filters (pkg/backup/item_backupper.go itemInclusionChecks);
 *   narrowing includedResources would drop the launcher pod or the VMI and
 *   the plugin then refuses a running VM. Velero 1.19's resource policy
 *   namespacedFilterPolicies names the VM: in its namespace only
 *   virtualmachines.kubevirt.io named <vm> is collected first (an
 *   allowlist: other kinds are not listed), and the plugin's additional
 *   items pass (kinds not listed pass through, item_backupper.go). So
 *   "Back up this VM" = a Backup of the VM's namespace with a per-VM
 *   resource policy ConfigMap.
 */

import { volumeCounts, VolumeSources } from './durability';
import { labelValue } from './names';
import { isRestorable } from './phase';
import { POLICY_VERSION } from './policies';
import { backupMark, RackMark, RackRow } from './rack';
import { backupTime, scheduleRuns, scheduleTtl } from './runs';
import { countsDespiteLabel, coverage, excludedBy, LabelDating, madeBefore } from './scope';
import { Backup, BackupSpec, LABELS, Obj, Schedule } from './types';

/** Labels Cellar puts on a backup of one VM (and its policy ConfigMap). */
export const VM_LABEL = 'cellar.magesgate.com/vm';
export const VM_NS_LABEL = 'cellar.magesgate.com/vm-namespace';
export const SKIP_HOOKS = 'kubevirt.io/skip-backup-hooks';
export const KUBEVIRT_PLUGIN = 'kubevirt-velero-plugin';

/** The PVCs of a VM's disks: persistentVolumeClaim volumes and DataVolumes (a DataVolume's PVC has its name). */
export function vmClaims(vm: Obj): string[] {
  const vols: any[] = vm.spec?.template?.spec?.volumes ?? [];
  const out = new Set<string>();
  for (const v of vols) {
    if (v.persistentVolumeClaim?.claimName) out.add(v.persistentVolumeClaim.claimName);
    if (v.dataVolume?.name) out.add(v.dataVolume.name);
  }
  return [...out];
}

export type Freeze = 'frozen' | 'no-agent' | 'skipped' | 'stopped' | 'unknown';

export const FREEZE_WORDS: Record<Freeze, { word: string; tone: 'ok' | 'warn' | 'idle'; text: string }> = {
  frozen: { word: 'Guest frozen', tone: 'ok', text: 'KubeVirt freezes the guest file systems around the snapshots (the QEMU guest agent is connected): an application-consistent copy.' },
  'no-agent': {
    word: 'No guest agent',
    tone: 'warn',
    text: 'The QEMU guest agent is not connected, so the guest cannot be frozen: the copy is crash-consistent, like pulling the power. Install qemu-guest-agent in the guest.',
  },
  skipped: { word: 'Freeze turned off', tone: 'warn', text: 'kubevirt.io/skip-backup-hooks is set: KubeVirt does not freeze the guest. The copy is crash-consistent.' },
  stopped: { word: 'Stopped', tone: 'idle', text: 'The VM is stopped: nothing writes to its disks, the copy is consistent.' },
  unknown: { word: 'Cannot tell', tone: 'idle', text: 'Cellar cannot read the running instance.' },
};

/** Whether the guest will be frozen during the snapshots. */
export function freezeOf(vm: Obj, vmi: Obj | null | undefined, kubevirtCr?: Obj | null): Freeze {
  const running = !!vmi && vmi.status?.phase === 'Running';
  if (!vmi || !running) return vm.status?.printableStatus === 'Running' ? 'unknown' : 'stopped';
  const skip = (o: Obj | null | undefined) => o?.metadata?.annotations?.[SKIP_HOOKS] === 'true';
  if (skip(vmi) || skip(kubevirtCr)) return 'skipped';
  const agent = (vmi.status?.conditions ?? []).some((c: any) => c.type === 'AgentConnected' && c.status === 'True');
  return agent ? 'frozen' : 'no-agent';
}

/** The kubevirt-velero-plugin is among the server's plugins. */
export function kubevirtPluginLoaded(plugins: { name: string; image: string }[]): boolean {
  return plugins.some(p => p.name.includes(KUBEVIRT_PLUGIN) || p.image.includes(KUBEVIRT_PLUGIN));
}

export type VmCover = 'vm' | 'all' | 'part';

/** How a backup (or a schedule's template) covers a VM: made for it, its whole namespace, or part of the namespace (filters: it may or may not hold the VM). */
export function vmCoverage(spec: BackupSpec | undefined, labels: Record<string, string> | undefined, vm: Obj, nsObj?: Obj | null): VmCover | null {
  const ns = vm.metadata.namespace ?? '';
  if (labels?.[VM_LABEL] !== undefined) return labels[VM_LABEL] === labelValue(vm.metadata.name) && labels?.[VM_NS_LABEL] === labelValue(ns) ? 'vm' : null;
  const c = coverage(spec, ns, nsObj);
  if (c === 'none') return null;
  if (c === 'part' || spec?.resourcePolicy) return 'part';
  return 'all';
}

/** No transfer list at hand: a backup's volumes are counted from its status. */
export const NO_LISTS: VolumeSources = { dataUploads: null, podVolumeBackups: null };

/**
 * Whether a backup that covers a VM holds its disks, which is what makes it
 * the VM's recovery point. A backup of its whole namespace holds its claims.
 * One made for the VM holds them only when it saved volumes (data-mover
 * copies, snapshots, file copies, from its records or its status): the
 * KubeVirt plugin adds the VM's claims; without it Velero saves the
 * VirtualMachine object only (seen on 1.19.0). A VM without a claim has no
 * disk to hold. Part of a namespace (filters) may miss the VM: never.
 *
 * File copies leave no count in a backup's status, only PodVolumeBackups.
 * Without that list (the role cannot read it, or it is not read yet) a
 * backup made for the VM that asked for file copy holds them:
 * spec.defaultVolumesToFsBackup, which Velero fills in from its server flag
 * when it starts the backup (backup_controller.go:450), so the server's
 * default is in it too. One rule for the VM list and the details section.
 */
export function vmDisksHeld(cover: VmCover, vm: Obj, b: Backup | null, sources: VolumeSources = NO_LISTS): boolean {
  if (cover === 'part') return false;
  if (cover === 'all' || !vmClaims(vm).length) return true;
  if (!b) return false;
  const c = volumeCounts(b, sources);
  if (c.copied + c.files + c.snapshots + c.native > 0) return true;
  return !sources.podVolumeBackups && b.spec?.defaultVolumesToFsBackup === true;
}

/** The backups labelled for this VM (made by Back up this VM, or by a schedule for it), newest first. */
export function vmMadeBackups(vm: Obj, backups: Backup[]): Backup[] {
  return backups.filter(b => vmCoverage(b.spec, b.metadata.labels, vm, null) === 'vm').sort((a, b) => backupTime(b) - backupTime(a));
}

export interface VmRow {
  vm: Obj;
  key: string;
  vmi: Obj | null;
  freeze: Freeze;
  claims: string[];
  /** Schedules that cover it (template), with how. */
  schedules: { schedule: Schedule; cover: VmCover }[];
  /** Backups that may hold it, newest first; `disks`: it holds the VM's disks (vmDisksHeld). */
  backups: { backup: Backup; cover: VmCover; disks: boolean }[];
  /** The newest recovery point (Completed or PartiallyFailed) made for it or of its whole namespace, holding its disks. */
  last?: Backup;
  /** The newest backup made for it that holds the VirtualMachine object only (no disk), when newer than `last`. */
  objectOnly?: Backup;
  /**
   * Velero leaves it out of every new backup (velero.io/exclude-from-backup=true on it or its
   * namespace): no schedule counts as protecting it, and no next run is drawn. Its older backups
   * stay, with its last recovery point and Restore.
   */
  excluded: 'object' | 'namespace' | null;
  /**
   * The label is on the VM itself (`excluded` 'object'): a backup made while it is set leaves the
   * VM out and records nothing of it, so Cellar cannot tell which backups hold it. They stay
   * listed (and `last`, and Restore, to pick an older one), but none counts as protecting it or as
   * recent, and each is shown with that caveat (vmHeldForSure).
   */
  unsure: boolean;
  /** Its namespace is labelled now and the server may not record that in its backups: the dating used (approximate). */
  dated: LabelDating | null;
}

/** Whether a row's recovery points surely hold the VM: not when the VM itself carries Velero's exclude label. */
export const vmHeldForSure = (r: Pick<VmRow, 'excluded'>): boolean => r.excluded !== 'object';

/** The VMs with a recovery point from the last 24 hours (the band's sentence): a VM labelled itself never counts. */
export function vmsRecent(rows: VmRow[], now: number): number {
  return rows.filter(r => vmHeldForSure(r) && r.last && now - backupTime(r.last) <= 86_400_000).length;
}

/**
 * `sourcesOf`: the DataUpload and PodVolumeBackup lists for a backup's volumes (NO_LISTS when not read).
 * `datingOf`: for a namespace labelled now, whether the server records the label in its backups and
 * when it was set (LabelDating); without it, the backups' specs decide.
 */
export function vmRows(input: {
  vms: Obj[];
  vmis: Obj[];
  backups: Backup[];
  schedules: Schedule[];
  namespaces: Obj[];
  kubevirtCr?: Obj | null;
  sourcesOf?: (b: Backup) => VolumeSources;
  datingOf?: (ns: string) => LabelDating | null;
}): VmRow[] {
  const sourcesOf = input.sourcesOf ?? (() => NO_LISTS);
  return [...input.vms]
    .sort((a, b) => `${a.metadata.namespace}/${a.metadata.name}`.localeCompare(`${b.metadata.namespace}/${b.metadata.name}`))
    .map(vm => {
      const ns = vm.metadata.namespace ?? '';
      const nsObj = input.namespaces.find(n => n.metadata.name === ns);
      const vmi = input.vmis.find(i => i.metadata.namespace === ns && i.metadata.name === vm.metadata.name) ?? null;
      const excluded = excludedBy(vm, nsObj);
      // Its namespace labelled now, and a server that may not write that into its backups: dated conservatively.
      const dating = nsObj?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true' ? input.datingOf?.(ns) ?? null : null;
      const dated = dating && dating.recorded !== true ? dating : null;
      // An excluded VM gets no credit for schedules: their next backups leave it out.
      const schedules = excluded
        ? []
        : input.schedules
            .map(s => ({ schedule: s, cover: vmCoverage(s.spec?.template, s.spec?.template?.metadata?.labels ?? s.metadata.labels, vm, nsObj) }))
            .filter((x): x is { schedule: Schedule; cover: VmCover } => !!x.cover);
      // A backup is judged by its own spec, not by the namespace's label as it is now: Velero writes
      // each namespace labelled velero.io/exclude-from-backup=true into spec.excludedNamespaces when
      // it starts a backup (backup_controller.go:539), so a backup made while the label was set
      // excludes the namespace itself (Velero 1.10.0 and newer; before, `dated`). A label on the VM leaves no trace in the backup.
      const backups = input.backups
        .filter(b => !madeBefore(b, vm) && countsDespiteLabel(b, dated))
        .map(b => ({ backup: b, cover: vmCoverage(b.spec, b.metadata.labels, vm, null) }))
        .filter((x): x is { backup: Backup; cover: VmCover } => !!x.cover)
        .map(x => ({ ...x, disks: vmDisksHeld(x.cover, vm, x.backup, sourcesOf(x.backup)) }))
        .sort((a, b) => backupTime(b.backup) - backupTime(a.backup));
      const last = backups.find(x => x.disks && isRestorable(x.backup))?.backup;
      const objectOnly = backups.find(x => x.cover === 'vm' && !x.disks && isRestorable(x.backup) && (!last || backupTime(x.backup) > backupTime(last)))?.backup;
      return { vm, key: `${ns}/${vm.metadata.name}`, vmi, freeze: freezeOf(vm, vmi, input.kubevirtCr), claims: vmClaims(vm), schedules, backups, last, objectOnly, excluded, unsure: excluded === 'object', dated };
    });
}

/**
 * A rack row per VM: its recovery points, and the next runs of the schedules that cover it. A VM
 * labelled itself (`unsure`): its marks in the warning state with the caveat, and a row that never
 * reads as protected.
 */
export function vmRackRows(rows: VmRow[], opts: { from: number; to: number; now: number; allBackups: Backup[]; defaultTtlMs: number }): RackRow[] {
  return rows.map(r => {
    const marks: RackMark[] = [];
    for (const { backup, disks } of r.backups) {
      const t = backupTime(backup);
      if (t < opts.from || t > opts.to) continue;
      // Part of the namespace, or the VM object without its disks: not a whole recovery point.
      const mark: RackMark = { ...backupMark(backup, opts.now), key: `b:${backup.metadata.name}:${r.key}`, partial: !disks };
      marks.push(r.unsure ? { ...mark, partial: true, tone: mark.tone === 'ok' ? 'warn' : mark.tone, caveat: 'may not hold the VM (the label on it)' } : mark);
    }
    for (const { schedule } of r.schedules) {
      if (schedule.spec?.paused || schedule.status?.phase === 'FailedValidation') continue;
      const runs = scheduleRuns(schedule, opts.allBackups, { from: opts.from, now: opts.now, until: opts.to, ttlMs: scheduleTtl(schedule, opts.defaultTtlMs) });
      for (const t of runs.next) if (t > opts.now && t <= opts.to) marks.push({ key: `n:${schedule.metadata.name}:${r.key}:${t}`, t, kind: 'next', tone: 'idle' });
    }
    marks.sort((a, b) => a.t - b.t);
    const lastT = r.last ? backupTime(r.last) : null;
    return {
      key: `vm:${r.key}`,
      label: r.vm.metadata.name,
      detail: `${r.vm.metadata.namespace}${
        r.excluded ? ', left out of new backups' : r.schedules.length ? `, in ${r.schedules.map(s => s.schedule.metadata.name).join(', ')}` : ', in no schedule'
      }`,
      kind: 'namespace' as const,
      marks,
      // Left out: its recovery points only age from here.
      tone: lastT === null ? 'idle' : r.excluded ? 'warn' : opts.now - lastT <= 86_400_000 ? 'ok' : 'warn',
      state: lastT === null ? 'no recovery point' : r.unsure ? 'recovery points that may not hold it' : 'recovery point kept',
      missed: 0,
    };
  });
}

/* ------------------------------------------------------- back up this VM */

/**
 * The name of a VM's policy ConfigMap (in Velero's namespace): dots between
 * the parts, so two VMs never share one (a namespace name has no dot).
 */
export function vmPolicyName(ns: string, vm: string): string {
  return `cellar-vm.${ns}.${vm}`.slice(0, 253);
}

/** The resource policy that picks one VM of its namespace (Velero 1.19 namespacedFilterPolicies). */
export function vmPolicyConfigMap(vm: Obj, veleroNs: string): Obj {
  const ns = vm.metadata.namespace ?? '';
  const doc = {
    version: POLICY_VERSION,
    namespacedFilterPolicies: [{ namespaces: [ns], resourceFilters: [{ kinds: ['virtualmachines.kubevirt.io'], names: [vm.metadata.name] }] }],
  };
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: vmPolicyName(ns, vm.metadata.name),
      namespace: veleroNs,
      labels: { [VM_LABEL]: labelValue(vm.metadata.name), [VM_NS_LABEL]: labelValue(ns), 'app.kubernetes.io/managed-by': 'cellar' },
    },
    data: { 'policies.yaml': `# Made by Cellar: backups of the virtual machine ${ns}/${vm.metadata.name} only.\n${toYaml(doc)}` },
  };
}

function toYaml(doc: { version: string; namespacedFilterPolicies: { namespaces: string[]; resourceFilters: { kinds: string[]; names: string[] }[] }[] }): string {
  const p = doc.namespacedFilterPolicies[0];
  const f = p.resourceFilters[0];
  return [
    `version: ${doc.version}`,
    'namespacedFilterPolicies:',
    '  - namespaces:',
    ...p.namespaces.map(n => `      - ${n}`),
    '    resourceFilters:',
    '      - kinds:',
    ...f.kinds.map(k => `          - ${k}`),
    '        names:',
    ...f.names.map(n => `          - ${n}`),
    '',
  ].join('\n');
}

/** The Backup of one VM: its namespace, the VM's policy, the volume fields given, labelled for the VM. */
export function vmBackup(vm: Obj, o: { name: string; veleroNs: string; volumes: Partial<BackupSpec>; storageLocation?: string; ttl?: string }): Backup {
  const ns = vm.metadata.namespace ?? '';
  return {
    apiVersion: 'velero.io/v1',
    kind: 'Backup',
    metadata: { name: o.name, namespace: o.veleroNs, labels: { [VM_LABEL]: labelValue(vm.metadata.name), [VM_NS_LABEL]: labelValue(ns) } },
    spec: {
      includedNamespaces: [ns],
      resourcePolicy: { kind: 'configmap', name: vmPolicyName(ns, vm.metadata.name) },
      ...o.volumes,
      ...(o.storageLocation ? { storageLocation: o.storageLocation } : {}),
      ...(o.ttl ? { ttl: o.ttl } : {}),
    },
  };
}

/**
 * How Back up this VM may save the disks: snapshot and copy (needs a node
 * agent and CSI snapshots), snapshot only (needs CSI snapshots), each with
 * why it cannot be used; and the one to start on, the first usable one.
 * File copy is not offered: VM disks are often block volumes.
 */
export function vmMethodChoices(o: { agents: boolean; csiEnabled: boolean }): { choices: { value: 'snapshot-and-copy' | 'snapshot'; reason: string | null }[]; start: 'snapshot-and-copy' | 'snapshot' } {
  const choices = (['snapshot-and-copy', 'snapshot'] as const).map(value => ({
    value,
    reason: value === 'snapshot-and-copy' && !o.agents ? 'No node agent runs: nothing can copy the snapshots out.' : !o.csiEnabled ? 'Velero runs without CSI snapshots (EnableCSI).' : null,
  }));
  return { choices, start: (choices.find(c => !c.reason) ?? choices[0]).value };
}

/** What a VM backup holds, in words (for the change preview). */
export const VM_BACKUP_HOLDS = [
  'The VirtualMachine, its DataVolumes and PVCs (with their PersistentVolumes), the running instance and its virt-launcher pod, instance types and preferences, access credentials and network attachment definitions: what the KubeVirt plugin of Velero adds.',
  'Not the rest of the namespace: other VMs, Services, ConfigMaps and Secrets the VM does not reference.',
];

/**
 * What a VM backup holds, with or without Velero's KubeVirt plugin. Without
 * it the policy's allowlist collects the VirtualMachine only (seen on
 * Velero 1.19.0: the VM, its CRD and the namespace object, 3 items).
 */
export function vmBackupHolds(plugin: boolean): string[] {
  if (plugin) return VM_BACKUP_HOLDS;
  return [
    'Velero runs without its KubeVirt plugin: the backup holds the VirtualMachine object only (with its CRD and the namespace object), not its disks, DataVolumes or running instance. A restore brings the VM back without its disks.',
    VM_BACKUP_HOLDS[1],
  ];
}

/** A Restore of a VM backup, into its namespace or another one. */
export function vmRestore(backup: Backup, vm: Obj, o: { name: string; veleroNs: string; targetNamespace?: string }): Obj {
  const ns = vm.metadata.namespace ?? '';
  return {
    apiVersion: 'velero.io/v1',
    kind: 'Restore',
    metadata: { name: o.name, namespace: o.veleroNs, labels: { [VM_LABEL]: labelValue(vm.metadata.name), [VM_NS_LABEL]: labelValue(ns) } },
    spec: {
      backupName: backup.metadata.name,
      includedNamespaces: [ns],
      restorePVs: true,
      ...(o.targetNamespace && o.targetNamespace !== ns ? { namespaceMapping: { [ns]: o.targetNamespace } } : {}),
    },
  };
}
