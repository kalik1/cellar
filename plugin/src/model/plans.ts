/*
 * Protection plans: for people who do not want to think in Schedules. A
 * plan is one or more Velero Schedules sharing the label
 * cellar.magesgate.com/plan: <name>, made from a preset that says honestly
 * what it protects against, where the copies live, for how long, how fast
 * a restore is and how much work can be lost. The schedules stay plain
 * Schedules (the Schedules list shows them, Velero runs them); the plan is
 * only their grouping, edited as a unit.
 *
 * Snapshot only keeps the volume data in the cluster's storage: fast to take
 * and to restore, lost with the storage or the cluster. Snapshot and copy
 * copies it to the storage location: slower, and it survives losing the
 * cluster only when the location is outside it (durability.ts). Velero
 * writes each backup's objects to the location either way.
 */

import { backupFromChoices, getAt, setAt, What } from './backupSpec';
import { parseCron, typicalGap } from './cron';
import { parseGoDuration, spanWords, toGoDuration } from './format';
import { PLAN_LABEL } from './scheduleSpec';
import { BackupSpec, Schedule } from './types';
import { Method, methodOf, methodSpec } from './volumes';

const H = 3_600_000;
const D = 24 * H;

export interface PlanTier {
  /** The schedule's name is <plan>-<suffix>. */
  suffix: string;
  title: string;
  schedule: string;
  method: Method;
  ttlMs: number;
}

export interface PlanPreset {
  id: string;
  title: string;
  summary: string;
  tiers: PlanTier[];
}

export const PLAN_PRESETS: PlanPreset[] = [
  {
    id: 'local-and-offsite',
    title: 'Fast local + nightly off-site',
    summary:
      'Hourly snapshots kept a day, for quick undo of mistakes, and a nightly snapshot copied to the storage location, kept 30 days, for losing the cluster.',
    tiers: [
      { suffix: 'hourly', title: 'Hourly snapshots', schedule: '0 * * * *', method: 'snapshot', ttlMs: D },
      { suffix: 'nightly', title: 'Nightly copies', schedule: '0 2 * * *', method: 'snapshot-and-copy', ttlMs: 30 * D },
    ],
  },
  {
    id: 'nightly',
    title: 'Nightly off-site only',
    summary: 'A nightly snapshot copied to the storage location, kept 30 days. Simple, and it survives losing the cluster when the location is outside it.',
    tiers: [{ suffix: 'nightly', title: 'Nightly copies', schedule: '0 2 * * *', method: 'snapshot-and-copy', ttlMs: 30 * D }],
  },
  {
    id: 'weekly',
    title: 'Weekly',
    summary: 'A copy every Sunday night, kept 12 weeks: for data that changes little. Up to a week of changes can be lost.',
    tiers: [{ suffix: 'weekly', title: 'Weekly copies', schedule: '0 3 * * 0', method: 'snapshot-and-copy', ttlMs: 84 * D }],
  },
];

export interface PlanDraft {
  name: string;
  what: What;
  location: string;
  tiers: PlanTier[];
}

/** The plan's schedules as Velero objects (new ones). */
export function planSchedules(d: PlanDraft, namespace: string): Schedule[] {
  return d.tiers.map(t => {
    const b = backupFromChoices({ what: d.what, method: t.method, location: d.location, ttlMs: t.ttlMs }, { name: 'x', namespace });
    return {
      apiVersion: 'velero.io/v1',
      kind: 'Schedule',
      metadata: { name: `${d.name}-${t.suffix}`, namespace, labels: { [PLAN_LABEL]: d.name } },
      spec: { schedule: t.schedule, useOwnerReferencesInBackup: false, template: b.spec },
    };
  });
}

/** What a template protects, as the simple flow's choice (null: something the plan form does not edit). */
export function whatOf(tpl: BackupSpec | undefined): What | null {
  const inc = tpl?.includedNamespaces ?? [];
  const labels = tpl?.labelSelector?.matchLabels;
  const plain = !tpl?.excludedNamespaces?.length && !tpl?.orLabelSelectors?.length && !tpl?.labelSelector?.matchExpressions?.length;
  if (!plain) return null;
  if (labels && Object.keys(labels).length) return { kind: 'labels', labels: { ...labels }, namespaces: inc.filter(n => n !== '*') };
  if (tpl?.labelSelector) return null;
  if (inc.length === 1 && inc[0] === '*') return { kind: 'cluster' };
  if (!inc.length) return null;
  return { kind: 'namespaces', namespaces: [...inc] };
}

/** A plan read back from its schedules, for editing. */
export function draftOf(plan: string, schedules: Schedule[], defaults: { snapshotMoveData: boolean; volumesToFsBackup: boolean; backupTTLms: number }): PlanDraft & { custom: boolean } {
  const first = schedules[0]?.spec?.template;
  const what = whatOf(first);
  return {
    name: plan,
    what: what ?? { kind: 'namespaces', namespaces: [] },
    custom: !what,
    location: first?.storageLocation ?? '',
    tiers: schedules.map(s => ({
      suffix: s.metadata.name.startsWith(`${plan}-`) ? s.metadata.name.slice(plan.length + 1) : s.metadata.name,
      title: s.metadata.name,
      schedule: s.spec?.schedule ?? '',
      method: methodOf(s.spec?.template, defaults),
      ttlMs: parseGoDuration(s.spec?.template?.ttl) ?? defaults.backupTTLms,
    })),
  };
}

/**
 * The plan applied to its existing schedules: each tier's schedule changes
 * only in the fields the plan edits (time, method, location, how long, and
 * what to protect unless `keepWhat`); the rest of its template stays.
 */
export function updatedSchedule(s: Schedule, d: PlanDraft, t: PlanTier, keepWhat: boolean): Schedule {
  let o: Schedule = setAt(s, 'spec.schedule', t.schedule);
  const base = 'spec.template';
  for (const [k, v] of Object.entries(methodSpec(t.method))) o = setAt(o, `${base}.${k}`, v);
  if (t.method === 'file-copy') o = setAt(o, `${base}.snapshotVolumes`, undefined);
  o = setAt(o, `${base}.ttl`, toGoDuration(t.ttlMs));
  o = setAt(o, `${base}.storageLocation`, d.location || undefined);
  if (!keepWhat) {
    const tpl = backupFromChoices({ what: d.what, method: t.method, location: d.location, ttlMs: t.ttlMs }, { name: 'x', namespace: '' }).spec ?? {};
    o = setAt(o, `${base}.includedNamespaces`, tpl.includedNamespaces);
    o = setAt(o, `${base}.labelSelector`, tpl.labelSelector);
  }
  if (getAt(o, 'metadata.labels')?.[PLAN_LABEL] !== d.name) o = setAt(o, 'metadata.labels', { ...(o.metadata.labels ?? {}), [PLAN_LABEL]: d.name });
  return o;
}

/* ------------------------------------------------------------- in words */

export interface TierFacts {
  /** "Up to 1 hour of changes" */
  loss: string;
  /** Where the volume data lives. */
  where: string;
  /** How fast a restore is, and why. */
  restore: string;
  /** How long each backup is kept, and how many are kept at once. */
  kept: string;
  survives: boolean | null;
}

/** What a tier means, honestly. `outside`: the location is outside this cluster (null: cannot tell). */
export function tierFacts(t: PlanTier, location: string, outside: boolean | null, now = Date.now()): TierFacts {
  const p = parseCron(t.schedule);
  const gap = p.ok ? typicalGap(p.cron, now) : null;
  const count = gap ? Math.max(1, Math.floor(t.ttlMs / gap)) : null;
  const loss = gap ? `Up to ${spanWords(gap)} of changes lost` : 'Cannot tell: the time is not valid';
  const kept = `Each backup kept ${spanWords(t.ttlMs)}${count ? `: about ${count} recovery ${count === 1 ? 'point' : 'points'} at a time` : ''}`;
  switch (t.method) {
    case 'snapshot':
      return {
        loss,
        kept,
        survives: false,
        where: `Volume data as snapshots in this cluster's storage; the objects go to ${location || 'the default location'}`,
        restore: 'Fast: each volume is recreated from its snapshot inside the cluster, in seconds to minutes. Lost with the cluster or its storage.',
      };
    case 'snapshot-and-copy':
    case 'file-copy':
      return {
        loss,
        kept,
        survives: outside,
        where: `Volume data copied to ${location || 'the default location'}${outside === true ? ', outside this cluster' : outside === false ? ', inside this cluster' : ''}`,
        restore: `Slower: the data is copied back from the location, about as long as the copy out took.${outside === false ? ' The location is inside this cluster: it does not survive losing it.' : outside === null ? ' Whether it survives losing the cluster depends on where the location is.' : ' Survives losing the cluster.'}`,
      };
    default:
      return { loss, kept, survives: null, where: 'Only the objects: volumes are not saved', restore: 'Brings back empty volumes.' };
  }
}
