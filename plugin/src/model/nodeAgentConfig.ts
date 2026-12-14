/*
 * The node agent's ConfigMap (--node-agent-configmap), as Velero 1.19.0
 * reads it (pkg/nodeagent/node_agent.go GetConfigs, pkg/types/node_agent.go):
 * one data key holding JSON, read when a node agent starts. Data missing,
 * more than one key, or a value of the wrong JSON type: the node agent
 * does not start (newNodeAgentServer returns the error). Unknown keys are
 * ignored (Go's encoding/json). Cellar checks the types before Apply.
 *
 * Keys (and the version that added them, research.md §3, the code wins):
 * loadConcurrency {globalConfig, perNodeConfig[{nodeSelector, number}],
 * prepareQueueLength}, loadAffinity[{nodeSelector, storageClass}],
 * backupPVC.<source StorageClass> {storageClass, readOnly, spcNoRelabeling,
 * readWriteOncePod, annotations, secretNames, configMapNames}, restorePVC
 * {ignoreDelayBinding, secretNames, configMapNames}, podResources
 * {cpu,memory,ephemeralStorage}{Request,Limit}, priorityClassName,
 * privilegedFsBackup, cachePVC {storageClass, residentThresholdInMB} (the
 * docs say thresholdInGB: the code reads residentThresholdInMB),
 * podAnnotations, podLabels, csiSnapshotMetadataServiceConfigs {saName},
 * tolerations.
 */

import { parseQuantity } from './format';
import { Obj } from './types';

export interface LabelSelectorJson {
  matchLabels?: Record<string, string>;
  matchExpressions?: { key: string; operator: string; values?: string[] }[];
}

export interface PodResources {
  cpuRequest?: string;
  cpuLimit?: string;
  memoryRequest?: string;
  memoryLimit?: string;
  ephemeralStorageRequest?: string;
  ephemeralStorageLimit?: string;
}

export interface BackupPVC {
  storageClass?: string;
  readOnly?: boolean;
  spcNoRelabeling?: boolean;
  readWriteOncePod?: boolean;
  annotations?: Record<string, string>;
  secretNames?: string[];
  configMapNames?: string[];
}

export interface Toleration {
  key?: string;
  operator?: string;
  value?: string;
  effect?: string;
  tolerationSeconds?: number;
}

export interface NodeAgentConfig {
  loadConcurrency?: { globalConfig?: number; perNodeConfig?: { nodeSelector: LabelSelectorJson; number: number }[]; prepareQueueLength?: number };
  loadAffinity?: { nodeSelector: LabelSelectorJson; storageClass?: string }[];
  backupPVC?: Record<string, BackupPVC>;
  restorePVC?: { ignoreDelayBinding?: boolean; secretNames?: string[]; configMapNames?: string[] };
  podResources?: PodResources;
  priorityClassName?: string;
  privilegedFsBackup?: boolean;
  cachePVC?: { storageClass?: string; residentThresholdInMB?: number };
  podAnnotations?: Record<string, string>;
  podLabels?: Record<string, string>;
  csiSnapshotMetadataServiceConfigs?: { saName?: string };
  tolerations?: Toleration[];
}

/** Velero's defaults when a key is absent (pkg/cmd/cli/nodeagent/server.go at v1.19.0). */
export const NODE_AGENT_DEFAULTS = { concurrency: 1, prepareQueueLength: 5 } as const;

export const NODE_AGENT_KEYS = [
  'loadConcurrency',
  'loadAffinity',
  'podResources',
  'priorityClassName',
  'backupPVC',
  'restorePVC',
  'privilegedFsBackup',
  'cachePVC',
  'podLabels',
  'podAnnotations',
  'tolerations',
  'csiSnapshotMetadataServiceConfigs',
] as const;

/* ------------------------------------------------------------- JSON shape */

type Shape = 'string' | 'number' | 'int' | 'bool' | 'strmap' | 'strlist' | 'selector' | { obj: Record<string, Shape> } | { list: Shape } | { map: Shape };

const RES: Shape = {
  obj: { cpuRequest: 'string', cpuLimit: 'string', memoryRequest: 'string', memoryLimit: 'string', ephemeralStorageRequest: 'string', ephemeralStorageLimit: 'string' },
};
const TOLERATION: Shape = { obj: { key: 'string', operator: 'string', value: 'string', effect: 'string', tolerationSeconds: 'int' } };

export const NODE_AGENT_SHAPE: Record<string, Shape> = {
  loadConcurrency: { obj: { globalConfig: 'int', perNodeConfig: { list: { obj: { nodeSelector: 'selector', number: 'int' } } }, prepareQueueLength: 'int' } },
  loadAffinity: { list: { obj: { nodeSelector: 'selector', storageClass: 'string' } } },
  backupPVC: {
    map: {
      obj: {
        storageClass: 'string',
        readOnly: 'bool',
        spcNoRelabeling: 'bool',
        readWriteOncePod: 'bool',
        annotations: 'strmap',
        secretNames: 'strlist',
        configMapNames: 'strlist',
      },
    },
  },
  restorePVC: { obj: { ignoreDelayBinding: 'bool', secretNames: 'strlist', configMapNames: 'strlist' } },
  podResources: RES,
  priorityClassName: 'string',
  privilegedFsBackup: 'bool',
  cachePVC: { obj: { storageClass: 'string', residentThresholdInMB: 'int' } },
  podAnnotations: 'strmap',
  podLabels: 'strmap',
  csiSnapshotMetadataServiceConfigs: { obj: { saName: 'string' } },
  tolerations: { list: TOLERATION },
};

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Where a value does not fit Go's encoding/json into the shape: the error
 * that stops the node agent (or the server). Unknown keys are collected
 * apart: Go ignores them. null fits everything (Go leaves the zero value).
 */
export function shapeProblems(v: unknown, shape: Shape, at: string, unknown: string[] = []): string[] {
  if (v === null || v === undefined) return [];
  const bad = (what: string) => [`${at}: must be ${what}`];
  if (shape === 'string') return typeof v === 'string' ? [] : bad('text');
  if (shape === 'number') return typeof v === 'number' ? [] : bad('a number');
  if (shape === 'int') return typeof v === 'number' && Number.isInteger(v) ? [] : bad('a whole number');
  if (shape === 'bool') return typeof v === 'boolean' ? [] : bad('true or false');
  if (shape === 'strmap') return isMap(v) && Object.values(v).every(x => typeof x === 'string' || x === null) ? [] : bad('a map of text to text');
  if (shape === 'strlist') return Array.isArray(v) && v.every(x => typeof x === 'string') ? [] : bad('a list of text');
  if (shape === 'selector') {
    if (!isMap(v)) return bad('a label selector (matchLabels, matchExpressions)');
    const out = shapeProblems(v.matchLabels, 'strmap', `${at}.matchLabels`);
    if (v.matchExpressions !== undefined && v.matchExpressions !== null) {
      if (!Array.isArray(v.matchExpressions)) out.push(`${at}.matchExpressions: must be a list`);
      else
        v.matchExpressions.forEach((e, i) =>
          out.push(...shapeProblems(e, { obj: { key: 'string', operator: 'string', values: 'strlist' } }, `${at}.matchExpressions[${i}]`, unknown))
        );
    }
    for (const k of Object.keys(v)) if (!['matchLabels', 'matchExpressions'].includes(k)) unknown.push(`${at}.${k}`);
    return out;
  }
  if ('list' in shape) {
    if (!Array.isArray(v)) return bad('a list');
    return v.flatMap((x, i) => shapeProblems(x, shape.list, `${at}[${i}]`, unknown));
  }
  if ('map' in shape) {
    if (!isMap(v)) return bad('a map');
    return Object.entries(v).flatMap(([k, x]) => shapeProblems(x, shape.map, `${at}.${k}`, unknown));
  }
  if (!isMap(v)) return bad('a map');
  const out: string[] = [];
  for (const [k, x] of Object.entries(v)) {
    // Go's encoding/json matches keys case-insensitively: "PrivilegedFsBackup" is read too.
    const s = shape.obj[k] ?? shape.obj[Object.keys(shape.obj).find(name => name.toLowerCase() === k.toLowerCase()) ?? ''];
    if (!s) unknown.push(at ? `${at}.${k}` : k);
    else out.push(...shapeProblems(x, s, at ? `${at}.${k}` : k, unknown));
  }
  return out;
}

export interface ParsedJsonConfig<T> {
  key: string | null;
  value: T | null;
  /** What stops Velero; empty = it starts. */
  problems: string[];
  /** Accepted but worth saying (ignored keys, values Velero replaces). */
  notes: string[];
}

/** The node agent's ConfigMap as Velero reads it. */
export function parseNodeAgentConfig(cm: Obj | null | undefined): ParsedJsonConfig<NodeAgentConfig> {
  const data: Record<string, string> | undefined = cm?.data;
  const keys = Object.keys(data ?? {});
  if (!data || !keys.length) return { key: null, value: null, problems: ['The ConfigMap has no data: the node agent does not start with it'], notes: [] };
  if (keys.length > 1) return { key: keys[0], value: null, problems: [`More than one data key (${keys.join(', ')}): the node agent does not start with it`], notes: [] };
  const key = keys[0];
  let value: unknown;
  try {
    value = JSON.parse(data[key]);
  } catch (e) {
    return { key, value: null, problems: [`Not valid JSON: ${(e as Error).message}`], notes: [] };
  }
  const { problems, notes } = nodeAgentProblems(value);
  return { key, value: isMap(value) ? (value as NodeAgentConfig) : null, problems, notes };
}

/** Type problems (the node agent stops) and notes (what Velero ignores or replaces). */
export function nodeAgentProblems(value: unknown): { problems: string[]; notes: string[] } {
  if (!isMap(value)) return { problems: ['The settings must be a JSON object'], notes: [] };
  const unknown: string[] = [];
  const problems = shapeProblems(value, { obj: NODE_AGENT_SHAPE }, '', unknown);
  const notes = unknown.map(k => `${k}: not a key Velero 1.19 reads, ignored`);
  const c = value as NodeAgentConfig;
  const lc = c.loadConcurrency;
  if (lc && typeof lc.globalConfig === 'number' && lc.globalConfig <= 0) notes.push(`loadConcurrency.globalConfig ${lc.globalConfig} is not positive: the node agent uses ${NODE_AGENT_DEFAULTS.concurrency}`);
  if (lc && lc.globalConfig === undefined && lc.perNodeConfig?.length) notes.push(`loadConcurrency.globalConfig is not set: nodes no rule matches run ${NODE_AGENT_DEFAULTS.concurrency} at a time`);
  (lc?.perNodeConfig ?? []).forEach((r, i) => {
    if (typeof r?.number === 'number' && r.number <= 0) notes.push(`loadConcurrency.perNodeConfig[${i}]: number ${r.number} is not positive, the rule is skipped`);
  });
  for (const [k, q] of Object.entries(c.podResources ?? {}))
    if (typeof q === 'string' && q && parseQuantity(q.replace(/m$/, '')) === null) problems.push(`podResources.${k}: "${q}" is not a quantity such as 500m or 1Gi`);
  for (const [sc, b] of Object.entries(c.backupPVC ?? {})) {
    if (!b || typeof b !== 'object') continue;
    if (b.spcNoRelabeling && !b.readOnly) notes.push(`backupPVC.${sc}: spcNoRelabeling applies only with readOnly, ignored`);
    if (b.readWriteOncePod && b.readOnly) notes.push(`backupPVC.${sc}: readWriteOncePod is ignored with readOnly`);
  }
  if (c.cachePVC && !c.cachePVC.storageClass) notes.push('cachePVC needs a storageClass (with reclaim policy Delete): without one the node agent does not use a cache volume');
  return { problems, notes };
}

/** The JSON Cellar writes: two-space indent, keys in Velero's order, empty values dropped. */
export function nodeAgentJson(c: NodeAgentConfig): string {
  const out: Record<string, unknown> = {};
  const order = [...NODE_AGENT_KEYS, ...Object.keys(c).filter(k => !(NODE_AGENT_KEYS as readonly string[]).includes(k))];
  for (const k of order) {
    const v = (c as Record<string, unknown>)[k];
    // Dropped only when nothing is set: a map with an entry (backupPVC of a class, even {}) stays.
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (isMap(v) && !Object.values(v).some(x => x !== undefined))) continue;
    out[k] = v;
  }
  return JSON.stringify(out, null, 2);
}

export function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (isMap(v)) return Object.values(v).every(isEmpty);
  return false;
}

/** The concurrency a node gets: the smallest matching per-node rule, else the global value, else 1. */
export function concurrencyFor(c: NodeAgentConfig | null, nodeLabels: Record<string, string>): number {
  const lc = c?.loadConcurrency;
  if (!lc) return NODE_AGENT_DEFAULTS.concurrency;
  const global = typeof lc.globalConfig === 'number' && lc.globalConfig > 0 ? lc.globalConfig : NODE_AGENT_DEFAULTS.concurrency;
  let n = Infinity;
  for (const r of lc.perNodeConfig ?? []) if (r && r.number > 0 && selectorMatches(r.nodeSelector, nodeLabels)) n = Math.min(n, r.number);
  return n === Infinity ? global : n;
}

/** The prepare queue length (how many transfers may be exposed at once): the setting, else 5. */
export function prepareQueueOf(c: NodeAgentConfig | null): number {
  const v = c?.loadConcurrency?.prepareQueueLength;
  return typeof v === 'number' && v > 0 ? v : NODE_AGENT_DEFAULTS.prepareQueueLength;
}

/** A Kubernetes label selector against labels (matchLabels and matchExpressions). */
export function selectorMatches(sel: LabelSelectorJson | undefined, labels: Record<string, string>): boolean {
  if (!sel) return true;
  for (const [k, v] of Object.entries(sel.matchLabels ?? {})) if (labels[k] !== v) return false;
  for (const e of sel.matchExpressions ?? []) {
    const has = Object.prototype.hasOwnProperty.call(labels, e.key);
    const val = labels[e.key];
    switch (e.operator) {
      case 'In':
        if (!has || !(e.values ?? []).includes(val)) return false;
        break;
      case 'NotIn':
        if (has && (e.values ?? []).includes(val)) return false;
        break;
      case 'Exists':
        if (!has) return false;
        break;
      case 'DoesNotExist':
        if (has) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

/** A label selector in words: "kubernetes.io/hostname=node1, disk in (ssd)". */
export function selectorWords(sel: LabelSelectorJson | undefined): string {
  if (!sel) return 'every node';
  const parts = [
    ...Object.entries(sel.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`),
    ...(sel.matchExpressions ?? []).map(e =>
      e.operator === 'Exists' ? `${e.key} set` : e.operator === 'DoesNotExist' ? `no ${e.key}` : `${e.key} ${e.operator === 'NotIn' ? 'not in' : 'in'} (${(e.values ?? []).join(', ')})`
    ),
  ];
  return parts.length ? parts.join(', ') : 'every node';
}
