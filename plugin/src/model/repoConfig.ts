/*
 * The two repository ConfigMaps Velero 1.19.0 reads.
 *
 * Repository maintenance (--repo-maintenance-job-configmap,
 * pkg/repository/maintenance/maintenance.go getJobConfig): keys "global"
 * and "<volume namespace>-<storage location>-<repository type>" (the
 * BackupRepository's spec), each a JSON JobConfigs: loadAffinity,
 * podResources, keepLatestMaintenanceJobs, priorityClassName,
 * podAnnotations, podLabels, tolerations. A repository's own key wins for
 * podResources, loadAffinity and keepLatestMaintenanceJobs; priorityClassName,
 * podLabels, podAnnotations and tolerations are read from "global" only.
 * Only the first loadAffinity is used. Kept jobs default to 3.
 *
 * Backup repository settings (--backup-repository-configmap,
 * pkg/controller/backup_repository_controller.go): a key per repository
 * type ("kopia"), each a JSON object; Velero keeps cacheLimitMB (MB,
 * default 5000) and fullMaintenanceInterval (normalGC 24 h, fastGC 12 h,
 * eagerGC 6 h) and drops the rest. They are copied into a
 * BackupRepository's spec.repositoryConfig when Velero creates it, and the
 * interval is written into the Kopia repository when it is first
 * initialised: existing repositories keep what they got.
 *
 * The server checks both at start (kube.VerifyJSONConfigs): missing, no
 * data, or a key that is not valid JSON of the right types, and Velero
 * does not start. Cellar refuses to apply such a ConfigMap.
 */

import { NodeAgentConfig, PodResources, shapeProblems, Toleration } from './nodeAgentConfig';
import { Obj } from './types';

export const GLOBAL_KEY = 'global';
export const DEFAULT_KEEP_JOBS = 3;
export const DEFAULT_CACHE_LIMIT_MB = 5000;

export interface JobConfigs {
  loadAffinity?: NodeAgentConfig['loadAffinity'];
  podResources?: PodResources;
  keepLatestMaintenanceJobs?: number;
  priorityClassName?: string;
  podAnnotations?: Record<string, string>;
  podLabels?: Record<string, string>;
  tolerations?: Toleration[];
}

const JOB_SHAPE = {
  obj: {
    loadAffinity: { list: { obj: { nodeSelector: 'selector', storageClass: 'string' } } },
    podResources: {
      obj: { cpuRequest: 'string', cpuLimit: 'string', memoryRequest: 'string', memoryLimit: 'string', ephemeralStorageRequest: 'string', ephemeralStorageLimit: 'string' },
    },
    keepLatestMaintenanceJobs: 'int',
    priorityClassName: 'string',
    podAnnotations: 'strmap',
    podLabels: 'strmap',
    tolerations: { list: { obj: { key: 'string', operator: 'string', value: 'string', effect: 'string', tolerationSeconds: 'int' } } },
  },
} as const;

/** Read from the global key only (a repository's own value is ignored). */
export const GLOBAL_ONLY: (keyof JobConfigs)[] = ['priorityClassName', 'podLabels', 'podAnnotations', 'tolerations'];

export const MAINTENANCE_KEYS: (keyof JobConfigs)[] = ['keepLatestMaintenanceJobs', 'podResources', 'loadAffinity', 'priorityClassName', 'podLabels', 'podAnnotations', 'tolerations'];

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The key of a repository in the maintenance ConfigMap. */
export function repoKey(repo: Obj): string {
  return `${repo.spec?.volumeNamespace ?? ''}-${repo.spec?.backupStorageLocation ?? ''}-${repo.spec?.repositoryType ?? 'kopia'}`;
}

export interface ParsedEntries<T> {
  entries: Record<string, T>;
  /** Per data key: what stops the server. */
  problems: string[];
  notes: string[];
}

function parseEach<T>(cm: Obj | null | undefined, check: (key: string, v: unknown) => { problems: string[]; notes: string[] }): ParsedEntries<T> {
  const data: Record<string, string> | undefined = cm?.data;
  if (!data || !Object.keys(data).length) return { entries: {}, problems: ['The ConfigMap has no data: Velero does not start with it'], notes: [] };
  const entries: Record<string, T> = {};
  const problems: string[] = [];
  const notes: string[] = [];
  for (const [k, text] of Object.entries(data)) {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch (e) {
      problems.push(`${k}: not valid JSON (${(e as Error).message})`);
      continue;
    }
    const r = check(k, v);
    problems.push(...r.problems);
    notes.push(...r.notes);
    if (isMap(v)) entries[k] = v as T;
  }
  return { entries, problems, notes };
}

/** One maintenance entry's problems (types) and notes (ignored keys). */
export function jobConfigProblems(key: string, v: unknown): { problems: string[]; notes: string[] } {
  if (!isMap(v)) return { problems: [`${key}: must be a JSON object`], notes: [] };
  const unknown: string[] = [];
  const problems = shapeProblems(v, JOB_SHAPE as any, key, unknown);
  const notes = unknown.map(u => `${u}: not a key Velero 1.19 reads, ignored`);
  if (key !== GLOBAL_KEY) for (const g of GLOBAL_ONLY) if (v[g] !== undefined) notes.push(`${key}.${g}: read from "global" only, ignored here`);
  const n = v.keepLatestMaintenanceJobs;
  if (typeof n === 'number' && n < 0) problems.push(`${key}.keepLatestMaintenanceJobs: must not be negative`);
  if (Array.isArray(v.loadAffinity) && v.loadAffinity.length > 1) notes.push(`${key}.loadAffinity: only the first entry is used`);
  return { problems, notes };
}

/** The repository maintenance ConfigMap as the server reads it. */
export function parseMaintenance(cm: Obj | null | undefined): ParsedEntries<JobConfigs> {
  return parseEach<JobConfigs>(cm, jobConfigProblems);
}

/** What a repository's maintenance Jobs get (getJobConfig's merge). */
export function effectiveJobConfig(entries: Record<string, JobConfigs>, repo: Obj): JobConfigs & { keepLatestMaintenanceJobs: number; from: Partial<Record<keyof JobConfigs, 'repository' | 'global' | 'default'>> } {
  const own = entries[repoKey(repo)];
  const g = entries[GLOBAL_KEY];
  const out: JobConfigs = {};
  const from: Partial<Record<keyof JobConfigs, 'repository' | 'global' | 'default'>> = {};
  const take = (k: keyof JobConfigs, ownOk: boolean) => {
    const o = ownOk ? own?.[k] : undefined;
    const has = (x: unknown) => x !== undefined && x !== null && !(Array.isArray(x) && !x.length) && !(isMap(x) && !Object.keys(x).length) && x !== '';
    if (has(o)) {
      (out as any)[k] = o;
      from[k] = 'repository';
    } else if (has(g?.[k])) {
      (out as any)[k] = g?.[k];
      from[k] = 'global';
    }
  };
  take('podResources', true);
  take('loadAffinity', true);
  take('keepLatestMaintenanceJobs', true);
  for (const k of GLOBAL_ONLY) take(k, false);
  const keep = out.keepLatestMaintenanceJobs ?? DEFAULT_KEEP_JOBS;
  if (out.keepLatestMaintenanceJobs === undefined) from.keepLatestMaintenanceJobs = 'default';
  return { ...out, keepLatestMaintenanceJobs: keep, from };
}

/* ------------------------------------------------- backup repository */

export type FullMaintenanceInterval = 'normalGC' | 'fastGC' | 'eagerGC';
export const FULL_INTERVALS: { value: FullMaintenanceInterval; hours: number; words: string }[] = [
  { value: 'normalGC', hours: 24, words: 'Every 24 hours (normal)' },
  { value: 'fastGC', hours: 12, words: 'Every 12 hours (fast)' },
  { value: 'eagerGC', hours: 6, words: 'Every 6 hours (eager)' },
];

export interface RepoSettings {
  cacheLimitMB?: number;
  fullMaintenanceInterval?: FullMaintenanceInterval | string;
  [k: string]: unknown;
}

/** Repository types Velero 1.19 creates (Restic is gone). */
export const REPO_TYPES = ['kopia'];

export function repoSettingsProblems(key: string, v: unknown): { problems: string[]; notes: string[] } {
  if (!isMap(v)) return { problems: [`${key}: must be a JSON object`], notes: [] };
  const problems: string[] = [];
  const notes: string[] = [];
  if (!REPO_TYPES.includes(key)) notes.push(`${key}: Velero 1.19 creates only kopia repositories, this key is never read`);
  for (const k of Object.keys(v)) if (!['cacheLimitMB', 'fullMaintenanceInterval'].includes(k)) notes.push(`${key}.${k}: Velero keeps only cacheLimitMB and fullMaintenanceInterval, ignored`);
  const c = v.cacheLimitMB;
  if (c !== undefined && !(typeof c === 'number' && Number.isInteger(c) && c >= 0)) notes.push(`${key}.cacheLimitMB: not a whole number of MB, Velero uses ${DEFAULT_CACHE_LIMIT_MB}`);
  const f = v.fullMaintenanceInterval;
  if (f !== undefined && f !== '' && !FULL_INTERVALS.some(x => x.value === f))
    problems.push(`${key}.fullMaintenanceInterval: "${String(f)}" is not normalGC, fastGC or eagerGC: a new repository would fail to initialise`);
  return { problems, notes };
}

/** The backup repository ConfigMap as the server reads it. */
export function parseRepoSettings(cm: Obj | null | undefined): ParsedEntries<RepoSettings> {
  return parseEach<RepoSettings>(cm, repoSettingsProblems);
}

/** A ConfigMap's data from entries, as JSON per key (two-space indent). Empty entries are dropped. */
export function entriesData(entries: Record<string, object>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && !x.length)));
    out[k] = JSON.stringify(clean, null, 2);
  }
  return out;
}
