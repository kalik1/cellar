/*
 * Restores that wait for a volume nobody uses (Velero 1.19.0).
 *
 * A volume saved with snapshot and copy comes back through a DataDownload.
 * The node agent that accepts it first waits until a pod uses the claim
 * when its StorageClass binds at first use (WaitForFirstConsumer: TopoLVM
 * and other node-local storage), because only then the volume has a node
 * (pkg/exposer/generic_restore.go Expose, pkg/util/kube/pvc_pv.go
 * WaitPVCConsumed: the claim's annotation volume.kubernetes.io/selected-node).
 * The claims of a stopped VM, and those no pod uses, get no node: the
 * download fails after --data-mover-prepare-timeout (30 minutes) and the
 * restore ends PartiallyFailed. The backup is not touched.
 *
 * The wait is inside the controller's one worker (data_download_controller.go
 * Reconcile, no MaxConcurrentReconciles): that node agent starts no other
 * download until it ends, and two such volumes on one node wait one after
 * the other, each with its own 30 minutes. loadConcurrency counts the copies
 * that run, after this step, so a higher number does not help.
 *
 * Two questions, both answered only from what Cellar read:
 * - before a restore, which volumes would wait (restoreWaits): from the
 *   backup's volumes, its resource list or its contents, the classes of
 *   this cluster, and live objects older than the backup;
 * - while a restore runs, which volume it waits for, and what waits behind
 *   it (waitingVolumes).
 * What cannot be told is "unsure", never "waits" and never "fine".
 */

import { BackupObjects } from './backupContents';
import { count, listWords, parseGoDuration, upperFirst } from './format';
import { mappingRows } from './restoreSpec';
import { picksObjects } from './scope';
import { Flags } from './server';
import { Backup, Obj, Restore } from './types';
import { VM_LABEL, vmClaims } from './vms';

/** Set by the scheduler on a claim of a class that binds at first use, once a pod that uses it has a node. */
export const SELECTED_NODE = 'volume.kubernetes.io/selected-node';
/** On a Restore: the KubeVirt plugin gives every VM it brings back this run strategy. */
export const RESTORE_RUN_STRATEGY = 'velero.kubevirt.io/restore-run-strategy';

/** How long a node agent waits for a volume to be ready (--data-mover-prepare-timeout). */
export function prepareTimeoutMs(flags: Flags): number {
  const f = flags['data-mover-prepare-timeout'];
  const ms = typeof f === 'string' ? parseGoDuration(f) : null;
  return ms && ms > 0 ? ms : 30 * 60_000;
}

/* ----------------------------------------------------------------- facts */

export type Binding = 'first-use' | 'immediate' | 'missing' | 'unknown';

/** When a StorageClass of this cluster makes a volume (`classes` null: not read). */
export function bindingOf(name: string | undefined, classes: Obj[] | null): Binding {
  if (!name || !classes) return 'unknown';
  const sc = classes.find(c => c.metadata.name === name);
  if (!sc) return 'missing';
  return sc.volumeBindingMode === 'WaitForFirstConsumer' ? 'first-use' : 'immediate';
}

const STARTS = ['Always', 'RerunOnFailure', 'Once'];

/** Whether KubeVirt starts a VM on its own once it is created; null when its spec does not say. */
export function startsByItself(vm: Obj): boolean | null {
  if (vm.spec?.runStrategy) return STARTS.includes(vm.spec.runStrategy);
  return typeof vm.spec?.running === 'boolean' ? vm.spec.running : null;
}

/** The claims a pod spec mounts (an ephemeral volume's claim is named after the pod). */
export function podClaims(spec: any, podName = ''): string[] {
  return ((spec?.volumes ?? []) as any[]).flatMap(v => (v.persistentVolumeClaim?.claimName ? [v.persistentVolumeClaim.claimName] : v.ephemeral && podName ? [`${podName}-${v.name}`] : []));
}

const over = (p: Obj) => p.status?.phase === 'Succeeded' || p.status?.phase === 'Failed';

/** Whether the pods of a workload (as many as it asks for) use a claim. */
function workloadUses(w: Obj, claim: string): boolean {
  const n = w.kind === 'DaemonSet' ? 1 : w.spec?.replicas ?? 1;
  if (n < 1) return false;
  if (podClaims(w.spec?.template?.spec).includes(claim)) return true;
  const first = w.spec?.ordinals?.start ?? 0;
  return ((w.spec?.volumeClaimTemplates ?? []) as Obj[]).some(t => Array.from({ length: n }, (_, i) => `${t.metadata.name}-${w.metadata.name}-${first + i}`).includes(claim));
}

/* ------------------------------------------------------ before a restore */

/** A volume the backup copied out, with the StorageClass it had when Cellar can tell. */
export interface CopiedVolume {
  namespace: string;
  pvc: string;
  storageClass?: string;
}

export interface VolumeWait extends CopiedVolume {
  /** Where its claim goes. */
  target: string;
  /** The VM whose disk it is, one that does not start with the restore. */
  vm?: string;
  /** VMs of its namespace that do not start and whose disks Cellar does not know: it may be a disk of one of them. */
  perhapsOf?: string[];
  /** Why Cellar cannot tell: what the restore leaves out or changes, the StorageClass, or whether something uses it. */
  why?: 'choices' | 'class' | 'use';
}

export interface WaitCheck {
  /** Nothing uses them after the restore: it waits. */
  waits: VolumeWait[];
  /** Cellar cannot tell. */
  unsure: VolumeWait[];
  /** Which volumes the backup copied out is not known (nothing above is complete). */
  volumesUnknown: boolean;
}

export interface WaitInput {
  spec: Restore['spec'];
  /** The Restore's labels (the KubeVirt plugin's run strategy). */
  labels?: Record<string, string>;
  /** The volumes the backup copied out; null when Cellar could not read them. */
  volumes: CopiedVolume[] | null;
  /** The backup's resource list; null when not read. */
  list: Record<string, string[]> | null;
  /** The list names every pod and VM its namespaces had (listsEverything). */
  listComplete: boolean;
  /** When the backup was taken. */
  at: number;
  /** The objects of its contents, when the user had Cellar read them. */
  contents: BackupObjects | null;
  /** This cluster's; null when not read. */
  storageClasses: Obj[] | null;
  /** The storage class mapping of every restore (change-storage-class); null when Cellar cannot tell. */
  classMap: Record<string, string> | null;
  /** The server gives restores that name no resource modifier one (its ConfigMap exists: Velero restores without it when it does not). */
  defaultModifier?: boolean;
  live: { vms: Obj[] | null; pods: Obj[] | null; claims: Obj[] | null };
}

/**
 * Whether a backup's resource list names every pod and VM of its
 * namespaces: not with labels or resource filters, nor with a policy that
 * picks objects (`policy`: its ConfigMap, undefined when not found). A
 * backup Cellar made for one VM has them for that VM: the KubeVirt plugin
 * adds its running instance.
 */
export function listsEverything(b: Backup, policy: Obj | undefined): boolean {
  if (b.metadata.labels?.[VM_LABEL] !== undefined) return true;
  if (picksObjects(b.spec)) return false;
  if (!b.spec?.resourcePolicy) return true;
  return !!policy && !/namespacedFilterPolicies|includeExcludePolicy/.test(Object.values((policy.data ?? {}) as Record<string, string>).join('\n'));
}

type Use = { use: 'used' | 'unused' | 'unknown'; vm?: string; perhapsOf?: string[] };

/** From the backup's contents: its own VMs, pods and workloads. */
function usageInContents(v: CopiedVolume, c: BackupObjects, strategy: string | undefined): Use {
  const here = (o: Obj) => o.metadata.namespace === v.namespace;
  const vm = c.vms.find(x => here(x) && vmClaims(x).includes(v.pvc));
  if (vm) {
    const starts = strategy ? STARTS.includes(strategy) : startsByItself(vm);
    return starts === null ? { use: 'unknown' } : starts ? { use: 'used' } : { use: 'unused', vm: vm.metadata.name };
  }
  const used = c.pods.some(p => here(p) && !over(p) && podClaims(p.spec, p.metadata.name).includes(v.pvc)) || c.workloads.some(w => here(w) && workloadUses(w, v.pvc));
  return { use: used ? 'used' : 'unused' };
}

/**
 * From the backup's resource list: a VM without its running instance
 * (VirtualMachineInstance, same name) was stopped. The list has names only,
 * so which claims a VM or a pod uses comes from the live object of that
 * name, when it is older than the backup.
 */
function usageInList(v: CopiedVolume, i: WaitInput, strategy: string | undefined): Use {
  if (!i.list) return { use: 'unknown' };
  const names = (kind: RegExp) =>
    Object.entries(i.list!)
      .filter(([gvk]) => kind.test(gvk))
      .flatMap(([, l]) => l)
      .filter(x => x.startsWith(`${v.namespace}/`))
      .map(x => x.slice(v.namespace.length + 1));
  const older = (l: Obj[] | null, name: string) => l?.find(o => o.metadata.namespace === v.namespace && o.metadata.name === name && Date.parse(o.metadata.creationTimestamp ?? '') <= i.at);
  const vms = names(/^kubevirt\.io\/[^/]+\/VirtualMachine$/);
  const running = new Set(names(/^kubevirt\.io\/[^/]+\/VirtualMachineInstance$/));
  const starts = (name: string): boolean | null => {
    if (strategy) return STARTS.includes(strategy);
    if (!running.has(name)) return i.listComplete ? false : null;
    // It ran: it starts again, unless someone has to start it each time (Manual).
    return older(i.live.vms, name)?.spec?.runStrategy !== 'Manual';
  };
  const known = new Map(vms.map(n => [n, older(i.live.vms, n)]));
  const owner = vms.find(n => known.get(n) && vmClaims(known.get(n)!).includes(v.pvc));
  if (owner) {
    const s = starts(owner);
    return s === null ? { use: 'unknown' } : s ? { use: 'used' } : { use: 'unused', vm: owner };
  }
  // VMs whose disks are not known: this may be one.
  const blind = vms.filter(n => !known.get(n));
  const stopped = blind.filter(n => starts(n) === false);
  const perhapsOf = stopped.length ? stopped : undefined;
  if (blind.length > stopped.length) return { use: 'unknown', perhapsOf };
  // The pods, but those of VMs: their claims are known above.
  const pods = names(/^v1\/Pod$/).filter(n => !(n.startsWith('virt-launcher-') && vms.some(vm => n.startsWith(`virt-launcher-${vm}-`))));
  const livePods = pods.map(n => older(i.live.pods, n));
  if (livePods.some(p => p && !over(p) && podClaims(p.spec, p.metadata.name).includes(v.pvc))) return { use: 'used' };
  if (!i.listComplete || livePods.some(p => !p || over(p))) return { use: 'unknown', perhapsOf };
  return { use: 'unused', perhapsOf };
}

/** The restore brings back part of the backup, or changes objects on the way: what will use a volume cannot be told. */
function choosesObjects(i: WaitInput): boolean {
  const s = i.spec ?? {};
  const some = (l?: string[]) => !!l?.length && !l.includes('*');
  const labels = (x?: { matchLabels?: object | null; matchExpressions?: unknown[] | null } | null) => !!x && (Object.keys(x.matchLabels ?? {}).length > 0 || !!x.matchExpressions?.length);
  return labels(s.labelSelector) || !!s.orLabelSelectors?.length || some(s.includedResources) || !!s.excludedResources?.length || !!s.resourceModifier || (!!i.defaultModifier && !s.skipDefaultResourceModifier);
}

/** The volumes of a restore that would wait for a pod, as far as Cellar can tell. */
export function restoreWaits(i: WaitInput): WaitCheck {
  const out: WaitCheck = { waits: [], unsure: [], volumesUnknown: false };
  const s = i.spec ?? {};
  if (s.restorePVs === false) return out;
  // Nothing here binds at first use: nothing can wait.
  if (i.storageClasses && !i.storageClasses.some(c => c.volumeBindingMode === 'WaitForFirstConsumer')) return out;
  if (!i.volumes) return { ...out, volumesUnknown: true };
  const strategy = i.labels?.[RESTORE_RUN_STRATEGY];
  const chooses = choosesObjects(i);
  for (const v of i.volumes) {
    const row = mappingRows([v.namespace], null, s, [])[0];
    if (!row?.restored) continue;
    // A claim that exists is left as it is: no copy, no wait.
    if (i.live.claims?.some(c => c.metadata.namespace === row.target && c.metadata.name === v.pvc)) continue;
    const from = i.contents?.claims.find(c => c.metadata.namespace === v.namespace && c.metadata.name === v.pvc)?.spec?.storageClassName ?? v.storageClass;
    const storageClass: string | undefined = i.classMap && from ? i.classMap[from] ?? from : from;
    const binding = i.classMap ? bindingOf(storageClass, i.storageClasses) : 'unknown';
    // "missing": the volume cannot be made at all, which the wizard says on its own.
    if (binding === 'immediate' || binding === 'missing') continue;
    const u = i.contents ? usageInContents(v, i.contents, strategy) : usageInList(v, i, strategy);
    const w: VolumeWait = { namespace: v.namespace, pvc: v.pvc, target: row.target, ...(storageClass ? { storageClass } : {}), ...(u.vm ? { vm: u.vm } : {}), ...(u.perhapsOf ? { perhapsOf: u.perhapsOf } : {}) };
    if (chooses) out.unsure.push({ ...w, why: 'choices' });
    else if (u.use === 'used') continue;
    else if (u.use === 'unknown') out.unsure.push({ ...w, why: 'use' });
    else if (binding === 'unknown') out.unsure.push({ ...w, why: 'class' });
    else out.waits.push(w);
  }
  return out;
}

/** With "ignore delayed binding" on: the VMs of a restore with more than one copied disk, which can land on different nodes. */
export function restoreSplits(i: WaitInput): { vms: string[]; unsure: boolean } {
  const none = { vms: [], unsure: false };
  const s = i.spec ?? {};
  if (s.restorePVs === false || !i.volumes) return none;
  const disks = i.volumes.filter(v => mappingRows([v.namespace], null, s, [])[0]?.restored && ['first-use', 'unknown'].includes(bindingOf(v.storageClass ? i.classMap?.[v.storageClass] ?? v.storageClass : undefined, i.storageClasses)));
  const of = (vm: Obj) => disks.filter(d => d.namespace === vm.metadata.namespace && vmClaims(vm).includes(d.pvc)).length;
  const id = (vm: Obj) => `${vm.metadata.namespace}/${vm.metadata.name}`;
  if (i.contents) return { vms: i.contents.vms.filter(vm => of(vm) > 1).map(id), unsure: false };
  const several = (ns: string) => disks.filter(d => d.namespace === ns).length > 1;
  if (!i.list) return { vms: [], unsure: disks.some(d => several(d.namespace)) };
  const names = Object.entries(i.list).flatMap(([gvk, l]) => (/^kubevirt\.io\/[^/]+\/VirtualMachine$/.test(gvk) ? l : []));
  const live = (i.live.vms ?? []).filter(vm => names.includes(id(vm)) && Date.parse(vm.metadata.creationTimestamp ?? '') <= i.at);
  return { vms: live.filter(vm => of(vm) > 1).map(id), unsure: names.some(n => !live.some(vm => id(vm) === n) && several(n.split('/')[0])) };
}

/* ------------------------------------------------------ while one waits */

export interface WaitingVolume {
  /** The DataDownload that waits. */
  name: string;
  /** Its restore (the label's value). */
  restore?: string;
  namespace: string;
  pvc: string;
  storageClass: string;
  /** The node agent that took it: it starts no other download until this one goes on. */
  node?: string;
  since: number;
  /** When Velero gives up on it. */
  until: number;
  /** The VM whose disk it is. `running`: KubeVirt has made its instance, whose pod has no node yet. */
  vm?: { name: string; running: boolean };
  /** A pod that uses it and has no node yet. */
  pod?: string;
  /** The app its claim is labelled for. */
  app?: string;
}

const phaseOf = (d: Obj): string => d.status?.phase || 'New';

/** What the cluster says of the downloads' claims. Null: not read. */
export interface ClaimLists {
  claims: Obj[] | null;
  storageClasses: Obj[] | null;
  vms: Obj[] | null;
  /** Not read: no pod is named then. */
  pods?: Obj[] | null;
}

/**
 * The claim of a download that has no volume and no node yet, on a class
 * that binds at first use, and whose it is. Null when it has one, and when
 * a list was not read or does not have the claim.
 */
function unboundTarget(d: Obj, i: ClaimLists): Omit<WaitingVolume, 'since' | 'until'> | null {
  if (d.spec?.cancel) return null;
  const { namespace, pvc } = d.spec?.targetVolume ?? {};
  const claim = i.claims?.find(c => c.metadata.namespace === namespace && c.metadata.name === pvc);
  if (!claim || claim.status?.phase === 'Bound' || claim.metadata.annotations?.[SELECTED_NODE]) return null;
  const storageClass: string = claim.spec?.storageClassName ?? '';
  if (bindingOf(storageClass, i.storageClasses) !== 'first-use') return null;
  const vm = i.vms?.find(x => x.metadata.namespace === namespace && vmClaims(x).includes(pvc));
  const pod = i.pods?.find(p => p.metadata.namespace === namespace && !over(p) && podClaims(p.spec, p.metadata.name).includes(pvc));
  const l = claim.metadata.labels ?? {};
  const app = l['app.kubernetes.io/instance'] ?? l['app.kubernetes.io/name'] ?? l.app;
  return {
    name: d.metadata.name,
    restore: d.metadata.labels?.['velero.io/restore-name'],
    namespace,
    pvc,
    storageClass,
    node: d.status?.acceptedByNode || undefined,
    ...(vm ? { vm: { name: vm.metadata.name, running: vm.status?.created === true } } : {}),
    ...(pod ? { pod: pod.metadata.name } : {}),
    ...(app ? { app } : {}),
  };
}

/**
 * The downloads that wait for a pod to use their claim: accepted by a node
 * agent, the claim without a node (unboundTarget), and no volume of
 * Velero's own made for it yet (named like the download, in Velero's
 * namespace).
 */
export function waitingVolumes(i: ClaimLists & { downloads: Obj[]; veleroNs: string; timeoutMs: number }): WaitingVolume[] {
  const out: WaitingVolume[] = [];
  for (const d of i.downloads) {
    const since = Date.parse(d.status?.acceptedTimestamp ?? '');
    if (phaseOf(d) !== 'Accepted' || Number.isNaN(since)) continue;
    const w = unboundTarget(d, i);
    if (!w || i.claims?.some(c => c.metadata.namespace === i.veleroNs && c.metadata.name === d.metadata.name)) continue;
    out.push({ ...w, since, until: since + i.timeoutMs });
  }
  return out.sort((a, b) => a.since - b.since);
}

/**
 * The downloads held up by those that wait: ready on a node whose agent
 * waits, or taken by none while every ready agent waits (`agents`: the nodes
 * with a ready node agent).
 */
export function heldBehind(waiting: WaitingVolume[], downloads: Obj[], agents: string[]): Obj[] {
  const busy = new Set(waiting.map(w => w.node).filter((n): n is string => !!n));
  if (!busy.size) return [];
  const all = agents.length > 0 && agents.every(n => busy.has(n));
  return downloads.filter(d => (phaseOf(d) === 'Prepared' && busy.has(d.status?.node)) || (phaseOf(d) === 'New' && all));
}

/** A volume whose turn comes after the one a node agent waits for. */
export type NextWait = Omit<WaitingVolume, 'since' | 'until'>;

/**
 * Of the downloads held up (heldBehind), those that will wait in their
 * turn, each with a time of its own: no node agent took them yet, and
 * nothing uses their claim either (the VM is stopped, or no pod mounts it;
 * without the lists of VMs and pods that is not said).
 */
export function waitNext(held: Obj[], i: ClaimLists): NextWait[] {
  return held.flatMap(d => {
    const w = phaseOf(d) === 'New' ? unboundTarget(d, i) : null;
    return w && (w.vm ? !w.vm.running : !w.pod && !!i.pods && !!i.vms) ? [w] : [];
  });
}

/** The downloads Velero gave up on because nothing used their claim in time. */
export function gaveUpWaiting(downloads: Obj[]): Obj[] {
  return downloads.filter(d => phaseOf(d) === 'Failed' && /wait target PVC consumed/.test(String(d.status?.message ?? '')));
}

/* ------------------------------------------------ ignore delayed binding */

/**
 * VMs with more than one disk on a class that binds at first use: with
 * restorePVC.ignoreDelayBinding Velero chooses a node for each disk on its
 * own, so they can land on different nodes. `unsure`: VMs with several
 * disks whose claims or classes Cellar did not find.
 */
export function splitDiskVms(vms: Obj[], claims: Obj[] | null, classes: Obj[] | null): { vms: string[]; unsure: string[] } {
  const out = { vms: [] as string[], unsure: [] as string[] };
  for (const vm of vms) {
    const disks = vmClaims(vm).map(n => bindingOf(claims?.find(c => c.metadata.namespace === vm.metadata.namespace && c.metadata.name === n)?.spec?.storageClassName, classes));
    const first = disks.filter(x => x === 'first-use').length;
    const blind = disks.filter(x => x === 'unknown').length;
    if (first > 1) out.vms.push(`${vm.metadata.namespace}/${vm.metadata.name}`);
    else if (first + blind > 1) out.unsure.push(`${vm.metadata.namespace}/${vm.metadata.name}`);
  }
  return out;
}

/** What "ignore delayed binding" does to VMs with more than one disk, and which ones here. Lists that were not read are null. */
export function ignoreBindingWords(vms: Obj[] | null, claims: Obj[] | null, classes: Obj[] | null, nodes: number | null): { tone: 'warn' | 'idle'; text: string } {
  const s = vms ? splitDiskVms(vms, claims, classes) : null;
  const safe = !!s && !s.vms.length && !s.unsure.length;
  const here = !s
    ? 'Cellar cannot list the virtual machines here.'
    : safe
    ? 'No VM here has more than one such disk now.'
    : [s.vms.length ? `Here: ${listWords(s.vms)}.` : '', s.unsure.length ? `Cellar cannot tell for ${listWords(s.unsure)}.` : ''].filter(Boolean).join(' ');
  return {
    tone: safe || nodes === 1 ? 'idle' : 'warn',
    text: `With this on, Velero chooses a node for each disk on its own. A VM with more than one disk on node-local storage can get them on different nodes: the restore then says Completed, and the VM stays Pending. ${here}${
      nodes === 1 ? ' This cluster has one node, so it cannot happen until another one joins.' : ''
    }`,
  };
}

/* ----------------------------------------------------------------- words */

const claimId = (v: { target?: string; namespace: string; pvc: string }) => `${v.target ?? v.namespace}/${v.pvc}`;
const theVms = (names: string[]) => `the ${names.length === 1 ? 'VM' : 'VMs'} ${listWords(names)}`;
const uniq = (l: string[]) => [...new Set(l)];

export interface WaitWords {
  title: string;
  /** Which volumes, and why nothing uses them. */
  items: string[];
  happens: string;
  todo: string;
}

/** The warning before a restore, from the volumes that would wait. `timeout`: "30 minutes". */
export function waitWords(waits: VolumeWait[], timeout: string): WaitWords {
  const vms = uniq(waits.filter(w => w.vm).map(w => `${w.target}/${w.vm}`));
  const loose = waits.filter(w => !w.vm);
  const classes = uniq(waits.map(w => w.storageClass ?? '').filter(Boolean));
  const one = waits.length === 1;
  const gives = one
    ? `After ${timeout} Velero gives up: the restore ends Partially failed, without the data of this volume.`
    : `Velero gives up on each of them after ${timeout}, and those that the same node takes wait one after the other: only then the restore ends, Partially failed and without the data of these volumes.`;
  const steps = [
    vms.length ? `start ${theVms(vms)} while the restore runs, and stop ${vms.length === 1 ? 'it' : 'them'} again when the restore has ended` : '',
    loose.length ? `give ${listWords(loose.map(claimId))} a pod that mounts ${loose.length === 1 ? 'it' : 'them'} while the restore runs${loose.some(w => w.perhapsOf) ? ', or start the stopped VM it belongs to' : ''}` : '',
  ].filter(Boolean);
  return {
    title: `This restore will wait: nothing uses ${count(waits.length, 'volume')} it brings back`,
    items: [
      ...vms.map(id => {
        const mine = waits.filter(w => w.vm && `${w.target}/${w.vm}` === id);
        return `The VM ${id} stays stopped after the restore: its ${mine.length === 1 ? 'disk' : 'disks'} ${listWords(mine.map(w => w.pvc))}.`;
      }),
      ...loose.map(w => `${claimId(w)}: no pod in the backup uses it${w.perhapsOf ? `. It may be a disk of ${theVms(w.perhapsOf)}, stopped when the backup was taken` : ''}.`),
    ],
    happens: `The storage class ${listWords(classes)} makes a volume only when a pod first uses it, and Velero writes the data back only then. The restore waits for that, and other volumes can be held up behind ${one ? 'this one' : 'these'}. ${gives} The backup stays good.`,
    todo: upperFirst(`${steps.join('; ')}.`),
  };
}

/** What Cellar cannot tell before a restore, one sentence for each reason. */
export function unsureWords(unsure: VolumeWait[], timeout: string): string[] {
  const of = (why: VolumeWait['why']) => unsure.filter(w => w.why === why);
  const out: string[] = [];
  const names = (l: VolumeWait[]) => listWords(l.map(claimId));
  const use = of('use');
  const stopped = uniq(use.flatMap(w => (w.perhapsOf ?? []).map(n => `${w.namespace}/${n}`)));
  if (use.length)
    out.push(
      `Cellar cannot tell from the backup's lists whether something uses ${names(use)} after this restore.${
        stopped.length ? ` ${upperFirst(theVms(stopped))} ${stopped.length === 1 ? 'was' : 'were'} stopped when the backup was taken: ${use.length === 1 ? 'this may be a disk of' : 'these may be disks of'} ${stopped.length === 1 ? 'it' : 'them'}.` : ''
      }`
    );
  const choices = of('choices');
  if (choices.length) out.push(`This restore brings back part of the backup or changes objects on the way (labels, resources, a resource modifier, also the server's default one), so Cellar cannot tell whether something will use ${names(choices)}.`);
  const cls = of('class');
  if (cls.length) out.push(`No pod in the backup uses ${names(cls)}, and Cellar cannot tell whether ${cls.length === 1 ? 'its storage class makes' : 'their storage classes make'} a volume only when a pod first uses it.`);
  if (out.length) out.push(`A volume that nothing uses, on such a storage class, holds the restore up until a pod mounts it or its VM starts. After ${timeout} for each such volume Velero gives up, and the restore ends Partially failed without its data; the backup stays good.`);
  return out;
}

/** What a restore (or a download) waits for: "shop/web-root, a disk of the VM web". */
export function waitingFor(w: NextWait): string {
  return `${w.namespace}/${w.pvc}${w.vm ? `, a disk of the VM ${w.vm.name}` : w.app ? `, a volume of ${w.app}` : ''}`;
}

/** The way out of a wait. `read`: whether Cellar listed the VMs and the pods (it says nothing of those it did not). */
export function wayOut(w: WaitingVolume, read: { vms: boolean; pods: boolean }): string {
  if (w.vm && !w.vm.running) return `The VM ${w.vm.name} is stopped, so nothing uses its disk. Start it: the restore then goes on by itself, and you can stop the VM again when the restore has ended.`;
  if (w.vm) return `The VM ${w.vm.name} is started, but its pod has no node yet. The restore goes on when it has one.`;
  if (w.pod) return `The pod ${w.namespace}/${w.pod} uses it, but has no node yet. The restore goes on when it has one: its events say what it waits for.`;
  const vm = read.vms ? '' : ' If it is the disk of a VM, start that VM.';
  return `${read.pods ? 'No pod uses it. Give it one' : 'Give it a pod'} that mounts the claim, for example by scaling up the app it belongs to: the restore then goes on by itself.${vm}`;
}

/** The volumes that wait after this one, and what to do for them now. `timeout`: "30 minutes". Empty when there are none. */
export function nextWords(next: NextWait[], timeout: string): string {
  if (!next.length) return '';
  const one = next.length === 1;
  const vms = uniq(next.filter(w => w.vm).map(w => `${w.namespace}/${w.vm!.name}`));
  const loose = next.filter(w => !w.vm);
  const steps = [vms.length ? `start ${theVms(vms)}` : '', loose.length ? `give ${listWords(loose.map(claimId))} a pod that mounts ${loose.length === 1 ? 'it' : 'them'}` : ''].filter(Boolean);
  const names = next.map(w => `${w.namespace}/${w.pvc}${w.vm ? ` (a disk of the VM ${w.vm.name})` : w.app ? ` (a volume of ${w.app})` : ''}`);
  return `Nothing uses ${listWords(names)} either: Velero waits for ${one ? 'it' : 'them'} next, ${one ? `another ${timeout}` : `${timeout} for each`}. ${upperFirst(steps.join(' and '))} now too.`;
}
