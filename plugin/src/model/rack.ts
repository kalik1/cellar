/*
 * The rack (DESIGN.md §3): recovery points as dated marks on a real time
 * axis, one row per schedule plus "by hand", or one row per namespace
 * ("what is protected"). A row shows each kept backup (its result), the
 * runs its schedule should have made and did not (missed), the next runs,
 * and the retention horizon (older backups are gone). Dense rows cluster
 * marks closer than a few pixels. The verdict sentence above it says, in
 * words, whether the cluster can be brought back.
 *
 * Pure: every input, `now` included, is given.
 */

import { cronWords } from './cron';
import { lowerFirst, ms } from './format';
import { backupPhase, isBackupRunning, isBackupWaiting, isRestorable, locationPhase, schedulePhase, Tone, worst } from './phase';
import { backupTime, scheduleRuns, scheduleTtl } from './runs';
import { backupCoverage, coverage } from './scope';
import { Backup, BackupStorageLocation, LABELS, Obj, Schedule } from './types';

export type RackWindow = '24h' | '7d' | '30d';
export type RackGroup = 'schedule' | 'namespace';

export const WINDOW_MS: Record<RackWindow, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 };
/** How far right of now the axis goes (next runs). */
export const FUTURE_MS: Record<RackWindow, number> = { '24h': 4 * 3_600_000, '7d': 86_400_000, '30d': 4 * 86_400_000 };
export const WINDOW_WORDS: Record<RackWindow, string> = { '24h': 'in the last 24 hours', '7d': 'in the last 7 days', '30d': 'in the last 30 days' };

export type MarkKind = 'backup' | 'missed' | 'next';

export interface RackMark {
  key: string;
  t: number;
  kind: MarkKind;
  tone: Tone;
  /** The backup (kind backup). */
  backup?: Backup;
  /** Past its expiration, or being deleted: drawn faded. */
  faded?: boolean;
  /** Part of the namespace only (namespace rows), or not surely holding the row's object. */
  partial?: boolean;
  /** Said in the readout instead of "part of the namespace" (a VM labelled itself). */
  caveat?: string;
  /** Clustered marks: how many, and the members. */
  count?: number;
  members?: RackMark[];
}

export interface RackRow {
  key: string;
  label: string;
  /** The schedule in words, or what the row is. */
  detail: string;
  kind: 'schedule' | 'hand' | 'namespace';
  schedule?: Schedule;
  marks: RackMark[];
  /** Backups older than this are gone (now - TTL), when inside the axis. */
  retentionAt?: number;
  tone: Tone;
  /** The row's state in a word ("Enabled", "Paused", "2 missed runs"). */
  state: string;
  missed: number;
}

export interface Verdict {
  tone: Tone;
  sentences: string[];
  protectedNamespaces: number;
  namespaces: number;
}

export interface Rack {
  from: number;
  to: number;
  now: number;
  window: RackWindow;
  rows: RackRow[];
  verdict: Verdict;
}

export interface RackInput {
  backups: Backup[];
  schedules: Schedule[];
  namespaces: Obj[];
  locations: BackupStorageLocation[];
  now: number;
  window: RackWindow;
  group: RackGroup;
  /** The server's default TTL (ms). */
  defaultTtlMs: number;
  /** Velero's namespace (not counted as a namespace to protect). */
  veleroNamespace: string;
  /** Where a location keeps backups: inside or outside this cluster (src/model/durability.ts). */
  whereOf?: (location: string) => 'inside' | 'outside' | 'unknown';
}

/** Namespaces that hold nothing worth protecting by themselves. */
const SKIP_NS = new Set(['kube-node-lease', 'kube-public']);

export function countedNamespaces(namespaces: Obj[], veleroNamespace: string): Obj[] {
  return namespaces.filter(n => n.metadata.name !== veleroNamespace && !SKIP_NS.has(n.metadata.name) && !n.metadata.deletionTimestamp);
}

/** A backup's mark: its result's tone, faded once expired or deleting. */
export function backupMark(b: Backup, now: number): RackMark {
  const p = backupPhase(b);
  const exp = ms(b.status?.expiration);
  return {
    key: `b:${b.metadata.name}`,
    t: backupTime(b),
    kind: 'backup',
    tone: isBackupWaiting(b) ? 'move' : p.tone,
    backup: b,
    faded: !!b.metadata.deletionTimestamp || b.status?.phase === 'Deleting' || (exp !== null && exp < now),
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function scheduleRows(input: RackInput, from: number, to: number): RackRow[] {
  const { backups, schedules, now } = input;
  const rows: RackRow[] = [];
  for (const s of [...schedules].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))) {
    const ttl = scheduleTtl(s, input.defaultTtlMs);
    const runs = scheduleRuns(s, backups, { from, now, until: to, ttlMs: ttl });
    const marks: RackMark[] = [];
    for (const b of backups) if (b.metadata.labels?.[LABELS.scheduleName] === s.metadata.name && backupTime(b) >= from && backupTime(b) <= to) marks.push(backupMark(b, now));
    for (const t of runs.missed) marks.push({ key: `m:${s.metadata.name}:${t}`, t, kind: 'missed', tone: 'err' });
    for (const t of runs.next) if (t > now && t <= to) marks.push({ key: `n:${s.metadata.name}:${t}`, t, kind: 'next', tone: 'idle' });
    marks.sort((a, b) => a.t - b.t);
    const phase = schedulePhase(s);
    const last = [...marks].reverse().find(m => m.kind === 'backup' && !m.faded);
    const tones: Tone[] = [phase.tone === 'ok' ? 'ok' : phase.tone];
    if (runs.missed.length) tones.push('err');
    if (last && last.tone !== 'ok') tones.push(last.tone);
    const retentionAt = now - ttl;
    rows.push({
      key: `s:${s.metadata.name}`,
      label: s.metadata.name,
      detail: runs.cron ? cronWords(runs.cron) : runs.error ?? '',
      kind: 'schedule',
      schedule: s,
      marks,
      retentionAt: retentionAt > from ? retentionAt : undefined,
      tone: phase.tone === 'idle' && !runs.missed.length ? 'idle' : worst(tones, 'ok'),
      state: runs.missed.length ? `${plural(runs.missed.length, 'missed run')}` : phase.word,
      missed: runs.missed.length,
    });
  }
  const hand = backups.filter(b => !b.metadata.labels?.[LABELS.scheduleName] && backupTime(b) >= from && backupTime(b) <= to).map(b => backupMark(b, now));
  hand.sort((a, b) => a.t - b.t);
  rows.push({
    key: 'hand',
    label: 'By hand',
    detail: 'backups started by people',
    kind: 'hand',
    marks: hand,
    tone: worst(hand.filter(m => !m.faded).map(m => m.tone), 'idle'),
    state: hand.length ? plural(hand.length, 'backup') : 'none in this window',
    missed: 0,
  });
  return rows;
}

function namespaceRows(input: RackInput, from: number, to: number): RackRow[] {
  const { backups, schedules, now } = input;
  const nsObjs = countedNamespaces(input.namespaces, input.veleroNamespace).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  return nsObjs.map(ns => {
    const name = ns.metadata.name;
    const marks: RackMark[] = [];
    for (const b of backups) {
      const t = backupTime(b);
      if (t < from || t > to) continue;
      const c = backupCoverage(b, name, ns);
      if (c !== 'none') marks.push({ ...backupMark(b, now), key: `b:${b.metadata.name}:${name}`, partial: c === 'part' });
    }
    const covering = schedules.filter(s => !s.spec?.paused && s.status?.phase !== 'FailedValidation' && coverage(s.spec?.template, name, ns) !== 'none');
    for (const s of covering) {
      const runs = scheduleRuns(s, backups, { from, now, until: to, ttlMs: scheduleTtl(s, input.defaultTtlMs) });
      for (const t of runs.next) if (t > now && t <= to) marks.push({ key: `n:${s.metadata.name}:${name}:${t}`, t, kind: 'next', tone: 'idle' });
    }
    marks.sort((a, b) => a.t - b.t);
    const kept = marks.filter(m => m.kind === 'backup' && !m.faded && m.backup && isRestorable(m.backup));
    const lastKept = kept[kept.length - 1];
    return {
      key: `ns:${name}`,
      label: name,
      detail: covering.length ? `in ${covering.map(s => s.metadata.name).join(', ')}` : 'in no schedule',
      kind: 'namespace' as const,
      marks,
      tone: lastKept ? (now - lastKept.t <= 86_400_000 ? 'ok' : 'warn') : 'idle',
      state: lastKept ? 'recovery point kept' : 'no recovery point',
      missed: 0,
    };
  });
}

/** Marks closer than `minGapMs` merge into one (count, worst tone); next runs stay apart from kept ones. */
export function clusterMarks(marks: RackMark[], minGapMs: number): RackMark[] {
  if (minGapMs <= 0) return marks;
  const out: RackMark[] = [];
  let group: RackMark[] = [];
  const flush = () => {
    if (!group.length) return;
    if (group.length === 1) out.push(group[0]);
    else {
      const tones = group.filter(m => !m.faded).map(m => m.tone);
      out.push({
        key: `c:${group[0].key}`,
        t: (group[0].t + group[group.length - 1].t) / 2,
        kind: group.some(m => m.kind === 'missed') && group.every(m => m.kind !== 'backup') ? 'missed' : group[0].kind,
        tone: worst(tones.length ? tones : group.map(m => m.tone), 'idle'),
        faded: group.every(m => m.faded),
        count: group.length,
        members: group,
      });
    }
    group = [];
  };
  for (const m of [...marks].sort((a, b) => a.t - b.t)) {
    const prev = group[group.length - 1];
    if (prev && (m.t - prev.t >= minGapMs || (m.kind === 'next') !== (prev.kind === 'next'))) flush();
    group.push(m);
  }
  flush();
  return out;
}

/** Axis ticks: every 3 hours (24 h), every day (7 d), every 5 days (30 d), at local hours and midnights. */
export function axisTicks(from: number, to: number, window: RackWindow): { t: number; unit: 'hour' | 'day' }[] {
  const out: { t: number; unit: 'hour' | 'day' }[] = [];
  const d = new Date(from);
  if (window === '24h') {
    d.setMinutes(0, 0, 0);
    while (d.getHours() % 3) d.setHours(d.getHours() + 1);
    for (; d.getTime() <= to; d.setHours(d.getHours() + 3)) if (d.getTime() >= from) out.push({ t: d.getTime(), unit: 'hour' });
    return out;
  }
  const step = window === '7d' ? 1 : 5;
  d.setHours(0, 0, 0, 0);
  for (; d.getTime() <= to; d.setDate(d.getDate() + step)) if (d.getTime() >= from) out.push({ t: d.getTime(), unit: 'day' });
  return out;
}

/** The verdict above the rack, in sentences. */
export function verdict(input: RackInput, rows: RackRow[]): Verdict {
  const { backups, locations, now } = input;
  const nsObjs = countedNamespaces(input.namespaces, input.veleroNamespace);
  const recent = backups.filter(b => isRestorable(b) && now - backupTime(b) <= 86_400_000);
  const protectedNs = nsObjs.filter(ns => recent.some(b => backupCoverage(b, ns.metadata.name, ns) !== 'none')).length;
  const n = nsObjs.length;
  const sentences: string[] = [];
  const tones: Tone[] = [];
  if (!backups.length) {
    sentences.push(locations.length ? 'Nothing is backed up yet.' : 'Nothing is backed up yet, and there is no place to keep backups.');
    return { tone: 'idle', sentences, protectedNamespaces: 0, namespaces: n };
  }
  if (n) {
    if (protectedNs === n) sentences.push(n === 1 ? 'The only namespace has a recovery point from the last 24 hours.' : `All ${n} namespaces have a recovery point from the last 24 hours.`);
    else if (protectedNs === 0) sentences.push('No namespace has a recovery point from the last 24 hours.');
    else sentences.push(`${protectedNs} of ${n} namespaces have a recovery point from the last 24 hours.`);
    tones.push(protectedNs === n ? 'ok' : protectedNs === 0 ? 'err' : 'warn');
  }
  const problems: string[] = [];
  for (const l of locations)
    if (locationPhase(l).tone === 'err') {
      problems.push(`Storage location ${l.metadata.name} is unavailable.`);
      tones.push('err');
    }
  for (const r of rows.filter(x => x.kind === 'schedule')) {
    if (r.schedule?.status?.phase === 'FailedValidation') {
      problems.push(`${r.label} is invalid and makes no backups.`);
      tones.push('err');
      continue;
    }
    if (r.missed) {
      problems.push(`${r.label} missed ${plural(r.missed, 'run')} ${WINDOW_WORDS[input.window]}.`);
      tones.push('err');
    }
    const last = [...r.marks].reverse().find(m => m.kind === 'backup' && m.backup && !isBackupRunning(m.backup) && !isBackupWaiting(m.backup));
    if (last && (last.tone === 'err' || last.tone === 'warn')) {
      problems.push(`The last run of ${r.label} ${last.tone === 'err' ? 'failed' : 'partially failed'}.`);
      tones.push(last.tone);
    }
  }
  const handFailed = backups.filter(b => !b.metadata.labels?.[LABELS.scheduleName] && now - backupTime(b) <= 86_400_000 && ['err', 'warn'].includes(backupPhase(b).tone));
  if (handFailed.length) {
    problems.push(handFailed.length === 1 ? `Backup ${handFailed[0].metadata.name}: ${lowerFirst(backupPhase(handFailed[0]).word)}.` : `${handFailed.length} backups made by hand did not complete.`);
    tones.push(worst(handFailed.map(b => backupPhase(b).tone)));
  }
  if (input.whereOf && recent.length) {
    const places = new Set(recent.map(b => input.whereOf!(b.spec?.storageLocation ?? '')));
    if (places.size === 1 && places.has('inside')) {
      problems.push('Every recent recovery point is inside this cluster: it protects from mistakes, not from losing the cluster.');
      tones.push('warn');
    }
  }
  sentences.push(...problems.slice(0, 2));
  if (problems.length > 2) sentences.push(`${problems.length - 2} more ${problems.length - 2 === 1 ? 'problem is' : 'problems are'} listed below.`);
  return { tone: worst(tones, 'ok'), sentences, protectedNamespaces: protectedNs, namespaces: n };
}

export function buildRack(input: RackInput): Rack {
  const from = input.now - WINDOW_MS[input.window];
  const to = input.now + FUTURE_MS[input.window];
  const scheduleView = scheduleRows(input, from, to);
  const rows = input.group === 'namespace' ? namespaceRows(input, from, to) : scheduleView;
  return { from, to, now: input.now, window: input.window, rows, verdict: verdict(input, scheduleView) };
}

/**
 * The window when the user has not chosen one: 24 hours when every
 * backup is younger than a day or a schedule runs hourly or more often,
 * else 7 days.
 */
export function autoWindow(backups: Backup[], schedules: Schedule[], now: number, gapOf: (s: Schedule) => number): RackWindow {
  const oldest = Math.min(...backups.map(backupTime), now);
  if (now - oldest <= WINDOW_MS['24h']) return '24h';
  if (schedules.some(s => !s.spec?.paused && gapOf(s) <= 3_600_000)) return '24h';
  return '7d';
}
