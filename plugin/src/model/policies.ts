/*
 * Velero's resource policies ConfigMap (volume policies), as Velero 1.19.0
 * reads it (internal/resourcepolicies at v1.19.0):
 *
 * - The ConfigMap holds exactly one data key, whose value is YAML:
 *   `version: v1`, `volumePolicies` (conditions + action), and the
 *   resource filters `includeExcludePolicy`, `clusterScopedFilterPolicy`
 *   and `namespacedFilterPolicies` (Cellar keeps those as they are).
 * - Decoding is strict (yaml.v3 KnownFields): an unknown key anywhere is
 *   an error, so is a wrong type (storageClass must be a list).
 * - Validation: version v1; action skip, snapshot, fs-backup or custom;
 *   parameters dataMover (velero, velero-fs, velero-block, or empty) and
 *   snapshotClass (not empty) only on snapshot; capacity "low,high"
 *   quantities with high >= low (or a low bound alone); a csi condition
 *   with volumeAttributes names its driver; pvcLabels a map, pvcVolumeMode
 *   a string, pvcAccessModes a list of strings.
 * - Matching: a volume (its PV and PVC) against each policy in order;
 *   every condition must hold; the first match wins. A backup's own
 *   policies (spec.resourcePolicy) come first, the global ones
 *   (--global-backup-volume-policies-configmap) after them; of the global
 *   ConfigMap only volumePolicies apply.
 *
 * A wrong global ConfigMap stops the server at start and fails every
 * backup until fixed; a wrong per-backup one fails that backup. Cellar
 * refuses to apply either.
 */

import yaml from 'js-yaml';
import { count, parseQuantity } from './format';
import { Obj } from './types';

export const POLICY_VERSION = 'v1';

export type ActionType = 'skip' | 'snapshot' | 'fs-backup' | 'custom';
export const ACTION_TYPES: ActionType[] = ['skip', 'snapshot', 'fs-backup', 'custom'];

/** Built-in data movers a snapshot action may name ('' and velero mean velero-fs). */
export const DATA_MOVERS = ['velero', 'velero-fs', 'velero-block'];

export interface Conditions {
  /** "low,high" quantities, either side may be empty: "0,10Gi", "100Gi,". */
  capacity?: string;
  storageClass?: string[];
  nfs?: { server?: string; path?: string };
  csi?: { driver?: string; volumeAttributes?: Record<string, string> };
  volumeTypes?: string[];
  pvcLabels?: Record<string, string>;
  pvcPhase?: string[];
  pvcVolumeMode?: string;
  pvcAccessModes?: string[];
}

export interface PolicyAction {
  type: ActionType | string;
  parameters?: Record<string, unknown>;
}

export interface VolumePolicy {
  conditions?: Conditions;
  action: PolicyAction;
}

export interface PolicyDoc {
  version?: string;
  volumePolicies?: VolumePolicy[];
  includeExcludePolicy?: Record<string, unknown>;
  clusterScopedFilterPolicy?: Record<string, unknown>;
  namespacedFilterPolicies?: Record<string, unknown>[];
}

/** Volume types a volumeTypes condition can name (volume_types_conditions.go). */
export const VOLUME_TYPES = [
  'awsAzureDisk', 'awsElasticBlockStore', 'azureDisk', 'azureFile', 'cinder', 'cephfs', 'configMap', 'csi', 'downwardAPI', 'emptyDir', 'ephemeral', 'fc',
  'flocker', 'flexVolume', 'gitRepo', 'glusterfs', 'gcePersistentDisk', 'hostPath', 'image', 'iscsi', 'local', 'nfs', 'photonPersistentDisk',
  'portworxVolume', 'projected', 'quobyte', 'rbd', 'scaleIO', 'secret', 'storageOS', 'vsphereVolume',
];

const TOP_KEYS = ['version', 'volumePolicies', 'includeExcludePolicy', 'clusterScopedFilterPolicy', 'namespacedFilterPolicies'];
const COND_KEYS = ['capacity', 'storageClass', 'nfs', 'csi', 'volumeTypes', 'pvcLabels', 'pvcPhase', 'pvcVolumeMode', 'pvcAccessModes'];
const IEP_KEYS = [
  'includedClusterScopedResources',
  'excludedClusterScopedResources',
  'includedNamespaceScopedResources',
  'excludedNamespaceScopedResources',
  'includedNamespacesByLabel',
  'excludedNamespacesByLabel',
  'labelSelectorLogic',
];

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStrList = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
const isStrMap = (v: unknown) => isMap(v) && Object.values(v).every(x => typeof x === 'string');

function unknownKeys(o: Record<string, unknown>, known: string[], where: string): string[] {
  return Object.keys(o)
    .filter(k => !known.includes(k))
    .map(k => `${where}: Velero does not know the key "${k}"`);
}

/** Velero's capacity range; null when it does not parse. Bytes, 0 = no bound. */
export function parseCapacity(cap: string | undefined): { low: number; high: number } | null {
  const txt = cap === undefined || cap === '' ? ',' : cap;
  const parts = txt.split(',');
  if (parts.length !== 2) return null;
  const q = parts.map(p => (p.trim() === '' ? 0 : parseQuantity(p.trim())));
  if (q.some(x => x === null || !isFinite(x as number))) return null;
  return { low: q[0] as number, high: q[1] as number };
}

/** Whether a size (bytes) is in Velero's range (capacity.isInRange). */
export function inCapacity(range: { low: number; high: number }, size: number): boolean {
  if (range.low === 0 && range.high >= size) return true;
  if (range.high === 0 && range.low <= size) return true;
  if (range.low !== 0 && range.high !== 0) return range.low <= size && range.high >= size;
  return false;
}

/** Problems Velero would find in one volume policy (index i), in words. */
export function policyProblems(p: unknown, i: number): string[] {
  const at = `Policy ${i + 1}`;
  if (!isMap(p)) return [`${at}: not a map`];
  const out = unknownKeys(p, ['conditions', 'action'], at);
  const c = p.conditions;
  if (c !== undefined && c !== null) {
    if (!isMap(c)) out.push(`${at}: conditions must be a map`);
    else {
      out.push(...unknownKeys(c, COND_KEYS, `${at}, conditions`));
      if (c.capacity !== undefined) {
        if (typeof c.capacity !== 'string') out.push(`${at}: capacity must be text such as "0,10Gi"`);
        else {
          const r = parseCapacity(c.capacity);
          if (!r) out.push(`${at}: capacity "${c.capacity}" is not "low,high" with sizes such as 10Gi`);
          else if (!(r.high >= r.low || (r.low !== 0 && r.high === 0))) out.push(`${at}: capacity "${c.capacity}": the high bound is below the low one`);
        }
      }
      if (c.storageClass !== undefined && !isStrList(c.storageClass)) out.push(`${at}: storageClass must be a list of names`);
      if (c.volumeTypes !== undefined && !isStrList(c.volumeTypes)) out.push(`${at}: volumeTypes must be a list`);
      if (c.pvcPhase !== undefined && !isStrList(c.pvcPhase)) out.push(`${at}: pvcPhase must be a list`);
      if (c.pvcLabels !== undefined && !isStrMap(c.pvcLabels)) out.push(`${at}: pvcLabels must be a map of text to text`);
      if (c.pvcVolumeMode !== undefined && typeof c.pvcVolumeMode !== 'string') out.push(`${at}: pvcVolumeMode must be text (Filesystem or Block)`);
      if (c.pvcAccessModes !== undefined && !isStrList(c.pvcAccessModes)) out.push(`${at}: pvcAccessModes must be a list of text`);
      if (c.nfs !== undefined && c.nfs !== null) {
        if (!isMap(c.nfs)) out.push(`${at}: nfs must be a map (server, path)`);
        else out.push(...unknownKeys(c.nfs, ['server', 'path'], `${at}, nfs`));
      }
      if (c.csi !== undefined && c.csi !== null) {
        if (!isMap(c.csi)) out.push(`${at}: csi must be a map (driver, volumeAttributes)`);
        else {
          out.push(...unknownKeys(c.csi, ['driver', 'volumeAttributes'], `${at}, csi`));
          if (c.csi.volumeAttributes !== undefined && !isStrMap(c.csi.volumeAttributes)) out.push(`${at}: csi volumeAttributes must be a map of text`);
          if (!c.csi.driver && c.csi.volumeAttributes !== undefined && c.csi.volumeAttributes !== null) out.push(`${at}: csi volumeAttributes need the driver`);
        }
      }
    }
  }
  const a = p.action;
  if (!isMap(a)) {
    out.push(`${at}: an action is required`);
    return out;
  }
  out.push(...unknownKeys(a, ['type', 'parameters'], `${at}, action`));
  if (!ACTION_TYPES.includes(a.type as ActionType)) out.push(`${at}: the action "${String(a.type ?? '')}" is not skip, snapshot, fs-backup or custom`);
  const params = a.parameters;
  if (params !== undefined && params !== null && !isMap(params)) out.push(`${at}: parameters must be a map`);
  if (isMap(params)) {
    if ('dataMover' in params) {
      if (a.type !== 'snapshot') out.push(`${at}: dataMover is only for the snapshot action`);
      else if (typeof params.dataMover !== 'string') out.push(`${at}: dataMover must be text`);
      else if (params.dataMover !== '' && !DATA_MOVERS.includes(params.dataMover)) out.push(`${at}: the data mover "${params.dataMover}" is not velero, velero-fs or velero-block`);
    }
    if ('snapshotClass' in params) {
      if (a.type !== 'snapshot') out.push(`${at}: snapshotClass is only for the snapshot action`);
      else if (typeof params.snapshotClass !== 'string') out.push(`${at}: snapshotClass must be text`);
      else if (params.snapshotClass === '') out.push(`${at}: snapshotClass must not be empty`);
    }
  }
  return out;
}

function includeExcludeProblems(p: unknown): string[] {
  if (p === undefined || p === null) return [];
  if (!isMap(p)) return ['includeExcludePolicy must be a map'];
  const out = unknownKeys(p, IEP_KEYS, 'includeExcludePolicy');
  for (const [inc, exc] of [
    ['includedClusterScopedResources', 'excludedClusterScopedResources'],
    ['includedNamespaceScopedResources', 'excludedNamespaceScopedResources'],
  ]) {
    const i = (p[inc] ?? []) as unknown;
    const e = (p[exc] ?? []) as unknown;
    if (!isStrList(i) || !isStrList(e)) {
      out.push(`includeExcludePolicy: ${inc} and ${exc} must be lists`);
      continue;
    }
    if ((i as string[]).includes('*') || (e as string[]).includes('*')) out.push(`includeExcludePolicy: "*" is not allowed in ${inc} or ${exc}`);
    for (const x of e as string[]) if ((i as string[]).includes(x)) out.push(`includeExcludePolicy: ${x} is both included and excluded`);
  }
  const logic = p.labelSelectorLogic;
  if (logic !== undefined && !['', 'OR', 'AND'].includes(String(logic).toUpperCase())) out.push('includeExcludePolicy: labelSelectorLogic must be OR or AND');
  return out;
}

export interface ParsedPolicies {
  /** The data key that holds the YAML. */
  key: string | null;
  doc: PolicyDoc | null;
  /** What Velero would refuse; empty = valid. */
  problems: string[];
  /** What Velero accepts but ignores or warns about. */
  notes: string[];
}

/** The problems of a policy document as Velero validates it (global: only volumePolicies apply). */
export function docProblems(doc: unknown, global = false): { problems: string[]; notes: string[] } {
  if (!isMap(doc)) return { problems: ['The policies are not a YAML map'], notes: [] };
  const problems = unknownKeys(doc, TOP_KEYS, 'Policies');
  const notes: string[] = [];
  if (doc.version !== POLICY_VERSION) problems.push(`version must be ${POLICY_VERSION} (Velero 1.19 reads only v1)`);
  const vps = doc.volumePolicies;
  if (vps !== undefined && vps !== null && !Array.isArray(vps)) problems.push('volumePolicies must be a list');
  if (Array.isArray(vps)) vps.forEach((p, i) => problems.push(...policyProblems(p, i)));
  problems.push(...includeExcludeProblems(doc.includeExcludePolicy));
  if (doc.clusterScopedFilterPolicy !== undefined && !isMap(doc.clusterScopedFilterPolicy)) problems.push('clusterScopedFilterPolicy must be a map');
  if (doc.namespacedFilterPolicies !== undefined && !Array.isArray(doc.namespacedFilterPolicies)) problems.push('namespacedFilterPolicies must be a list');
  if (Array.isArray(vps))
    vps.forEach((p, i) => {
      const t = isMap(p) && isMap(p.conditions) ? p.conditions.volumeTypes : undefined;
      if (isStrList(t)) for (const x of t as string[]) if (!VOLUME_TYPES.includes(x)) notes.push(`Policy ${i + 1}: "${x}" is not a volume type Velero knows: the condition never matches`);
    });
  if (global && (doc.includeExcludePolicy || doc.clusterScopedFilterPolicy || doc.namespacedFilterPolicies))
    notes.push('In the global ConfigMap only volumePolicies apply: Velero ignores the resource filters (and logs a warning).');
  return { problems, notes };
}

/** Reads a resource policies ConfigMap as Velero does. */
export function parsePolicies(cm: Obj | null | undefined, global = false): ParsedPolicies {
  const data: Record<string, string> = cm?.data ?? {};
  const keys = Object.keys(data);
  if (keys.length !== 1)
    return { key: keys[0] ?? null, doc: null, problems: [`The ConfigMap must hold exactly one data key (it holds ${keys.length}): Velero refuses it`], notes: [] };
  const key = keys[0];
  let doc: unknown;
  try {
    doc = yaml.load(data[key]);
  } catch (e) {
    return { key, doc: null, problems: [`Not valid YAML: ${(e as Error).message.split('\n')[0]}`], notes: [] };
  }
  const { problems, notes } = docProblems(doc, global);
  return { key, doc: isMap(doc) ? (doc as PolicyDoc) : null, problems, notes };
}

/** The YAML Cellar writes: Velero's key order, nothing it does not read. */
export function policiesYaml(doc: PolicyDoc): string {
  const out: Record<string, unknown> = { version: doc.version ?? POLICY_VERSION };
  if (doc.volumePolicies?.length) out.volumePolicies = doc.volumePolicies.map(cleanPolicy);
  else out.volumePolicies = [];
  if (doc.includeExcludePolicy) out.includeExcludePolicy = doc.includeExcludePolicy;
  if (doc.clusterScopedFilterPolicy) out.clusterScopedFilterPolicy = doc.clusterScopedFilterPolicy;
  if (doc.namespacedFilterPolicies?.length) out.namespacedFilterPolicies = doc.namespacedFilterPolicies;
  return yaml.dump(out, { lineWidth: 120, noRefs: true });
}

/** A policy without empty conditions or parameters (Velero treats empty as absent). */
export function cleanPolicy(p: VolumePolicy): VolumePolicy {
  const c: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p.conditions ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && !v.length) continue;
    if (isMap(v) && !Object.keys(v).length && k !== 'nfs' && k !== 'csi') continue;
    c[k] = v;
  }
  const params = Object.fromEntries(Object.entries(p.action.parameters ?? {}).filter(([, v]) => v !== undefined && v !== ''));
  return {
    conditions: c as Conditions,
    action: { type: p.action.type, ...(Object.keys(params).length ? { parameters: params } : {}) },
  };
}

/** A new resource policies ConfigMap with one data key. */
export function policiesConfigMap(name: string, namespace: string, doc: PolicyDoc, key = 'policies.yaml', base?: Obj | null): Obj {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    ...(base ?? {}),
    metadata: { ...(base?.metadata ?? {}), name, namespace },
    data: { [key]: policiesYaml(doc) },
  };
}

/* ------------------------------------------------------------- matching */

/** A volume as Velero's policies see it (structuredVolume): from its PV and PVC. */
export interface StructuredVolume {
  /** Bytes (PV capacity). */
  capacity: number;
  storageClass: string;
  nfs?: { server?: string; path?: string };
  csi?: { driver?: string; volumeAttributes?: Record<string, string> };
  volumeType: string;
  pvcLabels?: Record<string, string>;
  pvcPhase: string;
  pvcVolumeMode: string;
  pvcAccessModes: string[];
}

const PV_TYPES: [string, string][] = [
  ['awsElasticBlockStore', 'awsElasticBlockStore'],
  ['azureDisk', 'azureDisk'],
  ['azureFile', 'azureFile'],
  ['cephfs', 'cephfs'],
  ['cinder', 'cinder'],
  ['csi', 'csi'],
  ['fc', 'fc'],
  ['flocker', 'flocker'],
  ['flexVolume', 'flexVolume'],
  ['gcePersistentDisk', 'gcePersistentDisk'],
  ['glusterfs', 'glusterfs'],
  ['hostPath', 'hostPath'],
  ['iscsi', 'iscsi'],
  ['local', 'local'],
  ['nfs', 'nfs'],
  ['photonPersistentDisk', 'photonPersistentDisk'],
  ['portworxVolume', 'portworxVolume'],
  ['quobyte', 'quobyte'],
  ['rbd', 'rbd'],
  ['scaleIO', 'scaleIO'],
  ['storageos', 'storageOS'],
  ['vsphereVolume', 'vsphereVolume'],
];

/** The volume of a PVC (and its PV, when bound), as Velero matches it. */
export function structuredVolume(pvc: Obj | null, pv: Obj | null): StructuredVolume {
  const ps = pv?.spec ?? {};
  return {
    capacity: parseQuantity(ps.capacity?.storage) ?? 0,
    storageClass: ps.storageClassName ?? '',
    nfs: ps.nfs ? { server: ps.nfs.server, path: ps.nfs.path } : undefined,
    csi: ps.csi ? { driver: ps.csi.driver, volumeAttributes: ps.csi.volumeAttributes } : undefined,
    volumeType: PV_TYPES.find(([k]) => ps[k])?.[1] ?? '',
    pvcLabels: pvc?.metadata?.labels && Object.keys(pvc.metadata.labels).length ? pvc.metadata.labels : undefined,
    pvcPhase: pvc?.status?.phase ?? '',
    pvcVolumeMode: pvc?.spec?.volumeMode ?? '',
    pvcAccessModes: pvc?.spec?.accessModes ?? [],
  };
}

/** Whether every condition of a policy holds for the volume (Velero's conditions, one by one). */
export function conditionsMatch(c: Conditions | undefined, v: StructuredVolume): boolean {
  const cond = c ?? {};
  const range = parseCapacity(cond.capacity);
  if (!range || !inCapacity(range, v.capacity)) return false;
  if (cond.storageClass?.length && !(v.storageClass && cond.storageClass.includes(v.storageClass))) return false;
  if (cond.nfs) {
    if (!v.nfs) return false;
    if (cond.nfs.path) {
      if (cond.nfs.path !== v.nfs.path) return false;
      if (cond.nfs.server && cond.nfs.server !== v.nfs.server) return false;
    } else if (cond.nfs.server && cond.nfs.server !== v.nfs.server) return false;
  }
  if (cond.csi) {
    if (!cond.csi.driver) {
      if (!v.csi) return false;
    } else {
      if (!v.csi || cond.csi.driver !== v.csi.driver) return false;
      const want = cond.csi.volumeAttributes ?? {};
      if (Object.keys(want).length) {
        const have = v.csi.volumeAttributes ?? {};
        if (!Object.keys(have).length) return false;
        for (const [k, val] of Object.entries(want)) if (have[k] !== val) return false;
      }
    }
  }
  if (cond.volumeTypes?.length && !cond.volumeTypes.includes(v.volumeType)) return false;
  if (cond.pvcLabels && Object.keys(cond.pvcLabels).length) {
    if (!v.pvcLabels) return false;
    for (const [k, val] of Object.entries(cond.pvcLabels)) if (v.pvcLabels[k] !== val) return false;
  }
  if (cond.pvcPhase?.length && !(v.pvcPhase && cond.pvcPhase.includes(v.pvcPhase))) return false;
  if (cond.pvcVolumeMode && v.pvcVolumeMode !== cond.pvcVolumeMode) return false;
  if (cond.pvcAccessModes?.length) {
    if (v.pvcAccessModes.length !== cond.pvcAccessModes.length) return false;
    const want = new Set(cond.pvcAccessModes);
    const have = new Set(v.pvcAccessModes);
    if (want.size !== have.size || [...want].some(x => !have.has(x))) return false;
  }
  return true;
}

export interface PolicySource {
  /** "backup" (spec.resourcePolicy) or "global" (the server flag). */
  scope: 'backup' | 'global';
  /** The ConfigMap's name. */
  name: string;
  policies: VolumePolicy[];
}

export interface PolicyMatch {
  source: PolicySource;
  /** 0-based index in its ConfigMap. */
  index: number;
  policy: VolumePolicy;
}

/** The first policy that matches, the backup's before the global ones. */
export function firstMatch(sources: PolicySource[], v: StructuredVolume): PolicyMatch | null {
  const ordered = [...sources.filter(s => s.scope === 'backup'), ...sources.filter(s => s.scope === 'global')];
  for (const s of ordered)
    for (let i = 0; i < s.policies.length; i++) if (conditionsMatch(s.policies[i].conditions, v)) return { source: s, index: i, policy: s.policies[i] };
  return null;
}

/** A policy's conditions in words ("every volume" when none). */
export function conditionWords(c: Conditions | undefined): string {
  const parts: string[] = [];
  const cond = c ?? {};
  const range = cond.capacity ? parseCapacity(cond.capacity) : null;
  if (cond.capacity && range) {
    const [lo, hi] = cond.capacity.split(',').map(s => s.trim());
    const l = range.low ? lo : '';
    const h = range.high ? hi : '';
    parts.push(l && h ? `between ${l} and ${h}` : l ? `at least ${l}` : h ? `at most ${h}` : '');
  }
  if (cond.storageClass?.length) parts.push(`StorageClass ${cond.storageClass.join(' or ')}`);
  if (cond.csi) parts.push(cond.csi.driver ? `CSI driver ${cond.csi.driver}${Object.keys(cond.csi.volumeAttributes ?? {}).length ? ' with attributes' : ''}` : 'any CSI volume');
  if (cond.nfs) parts.push(cond.nfs.server || cond.nfs.path ? `NFS ${cond.nfs.server ?? ''}${cond.nfs.path ?? ''}` : 'any NFS volume');
  if (cond.volumeTypes?.length) parts.push(`type ${cond.volumeTypes.join(' or ')}`);
  if (cond.pvcLabels && Object.keys(cond.pvcLabels).length) parts.push(`labels ${Object.entries(cond.pvcLabels).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  if (cond.pvcPhase?.length) parts.push(`claim ${cond.pvcPhase.join(' or ')}`);
  if (cond.pvcVolumeMode) parts.push(`${cond.pvcVolumeMode} mode`);
  if (cond.pvcAccessModes?.length) parts.push(`access ${cond.pvcAccessModes.join(' + ')}`);
  const txt = parts.filter(Boolean).join('; ');
  return txt || 'every volume';
}

export const ACTION_WORDS: Record<string, string> = {
  skip: 'Skip (save only the definition)',
  snapshot: 'Snapshot',
  'fs-backup': 'File copy',
  custom: 'Custom (a third-party plugin decides)',
};

/** What a policies ConfigMap holds, for the list: its volume policies in words, and its resource filters. */
export function policySummary(doc: PolicyDoc | null | undefined): string {
  const n = doc?.volumePolicies?.length ?? 0;
  const filters = !!(doc?.includeExcludePolicy || doc?.clusterScopedFilterPolicy || doc?.namespacedFilterPolicies?.length);
  if (n && filters) return `${count(n, 'volume policy', 'volume policies')} and resource filters`;
  if (n) return count(n, 'volume policy', 'volume policies');
  return filters ? 'Resource filters only' : 'No policy';
}
