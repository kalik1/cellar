/*
 * The week clock (DESIGN.md §5, Schedules): seven days side by side, each
 * a column of 24 hours, the three days before today, today and the three
 * after; every schedule has a lane in each column. Its backups are marks
 * at the time they started (colour = result), the runs it missed are
 * marked where they were due, its next runs are hollow. Runs of different
 * schedules in the same 20 minutes overlap: they are listed and marked,
 * because they compete for the server and the node agents.
 *
 * Marks are gathered per 20-minute slot of a lane, so a schedule that runs
 * every minute draws 72 marks a day, not 1440. Days follow the browser's
 * zone (or the one given): the axis is real time; the schedules' own zone
 * (UTC unless CRON_TZ) is in their words.
 */

import { Cron, fromWall, nextAfter, toWall } from './cron';
import { ms } from './format';
import { schedulePhase, Tone, worst } from './phase';
import { backupMark } from './rack';
import { backupsOf, scheduleRuns, scheduleTtl } from './runs';
import { whenWords } from './scheduleSpec';
import { Backup, Schedule } from './types';

export const SLOT_MS = 20 * 60_000;
export const SLOTS = 72;
const DAY = 86_400_000;

export type ClockKind = 'backup' | 'missed' | 'next';

export interface ClockEvent {
  t: number;
  kind: ClockKind;
  tone: Tone;
  backup?: Backup;
  faded?: boolean;
}

export interface ClockCell {
  key: string;
  day: number;
  lane: number;
  slot: number;
  /** What the cell shows: a missed run wins, then backups (worst tone), then next runs. */
  kind: ClockKind;
  tone: Tone;
  faded: boolean;
  events: ClockEvent[];
}

/** Cells of a lane side by side in a day, of the same kind and result: one mark (a schedule every few minutes draws a bar). */
export interface ClockSegment extends ClockCell {
  /** The last slot it covers (slot is the first). */
  toSlot: number;
}

export interface ClockDay {
  /** Local midnight (in the clock's zone) as an instant. */
  start: number;
  end: number;
  today: boolean;
}

export interface ClockLane {
  name: string;
  schedule: Schedule;
  detail: string;
  /** "Enabled", "Paused", "2 missed runs". */
  state: string;
  tone: Tone;
  missed: number;
  paused: boolean;
}

export interface Overlap {
  day: number;
  slot: number;
  t: number;
  schedules: string[];
}

export interface WeekClock {
  zone: string;
  now: number;
  from: number;
  to: number;
  days: ClockDay[];
  lanes: ClockLane[];
  cells: ClockCell[];
  segments: ClockSegment[];
  overlaps: Overlap[];
  verdict: { tone: Tone; sentences: string[]; next: { name: string; t: number } | null };
}

/** Local midnight of the day holding `t`, in `zone`. */
export function dayStartIn(t: number, zone: string): number {
  const wall = toWall(t, zone);
  return fromWall(wall - (wall % DAY), zone);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The runs from `first` until `to`, at most one per slot (a schedule every minute gives 72 a day). */
export function futureRuns(cron: Cron, first: number, to: number, zone: string): number[] {
  const out: number[] = [];
  let t: number | null = first;
  while (t !== null && t < to && out.length < 2000) {
    out.push(t);
    const slotEnd = fromWall(Math.floor(toWall(t, zone) / SLOT_MS) * SLOT_MS + SLOT_MS, zone);
    t = nextAfter(cron, Math.max(t, slotEnd - 1000));
  }
  return out;
}

const RANK: Record<Tone, number> = { err: 4, warn: 3, move: 2, ok: 1, idle: 0 };

export function buildWeekClock(input: { schedules: Schedule[]; backups: Backup[]; now: number; zone: string; defaultTtlMs: number; daysBefore?: number; daysAfter?: number }): WeekClock {
  const { now, zone } = input;
  const before = input.daysBefore ?? 3;
  const after = input.daysAfter ?? 3;
  const today = dayStartIn(now, zone);
  const days: ClockDay[] = [];
  for (let i = -before; i <= after; i++) {
    // Days are not always 24 h long (DST): find each midnight from the wall clock.
    const start = fromWall(toWall(today, zone) + i * DAY, zone);
    const end = fromWall(toWall(today, zone) + (i + 1) * DAY, zone);
    days.push({ start, end, today: i === 0 });
  }
  const from = days[0].start;
  const to = days[days.length - 1].end;
  const dayOf = (t: number) => days.findIndex(d => t >= d.start && t < d.end);

  const lanes: ClockLane[] = [];
  const cellMap = new Map<string, ClockCell>();
  const schedules = [...input.schedules].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  schedules.forEach((s, lane) => {
    const runs = scheduleRuns(s, input.backups, { from, now, until: to, ttlMs: scheduleTtl(s, input.defaultTtlMs) });
    const events: ClockEvent[] = [];
    for (const b of backupsOf(s, input.backups)) {
      const m = backupMark(b, now);
      if (m.t >= from && m.t < to) events.push({ t: m.t, kind: 'backup', tone: m.tone, backup: b, faded: m.faded });
    }
    for (const t of runs.missed) events.push({ t, kind: 'missed', tone: 'err' });
    if (runs.cron && runs.next.length) for (const t of futureRuns(runs.cron, runs.next[0], to, zone)) if (t > now) events.push({ t, kind: 'next', tone: 'idle' });
    for (const e of events) {
      const d = dayOf(e.t);
      if (d < 0) continue;
      const slot = Math.min(SLOTS - 1, Math.floor((toWall(e.t, zone) - toWall(days[d].start, zone)) / SLOT_MS));
      const key = `${lane}:${d}:${slot}`;
      const c = cellMap.get(key) ?? { key, day: d, lane, slot, kind: e.kind, tone: e.tone, faded: true, events: [] };
      c.events.push(e);
      cellMap.set(key, c);
    }
    const phase = schedulePhase(s);
    const missed = runs.missed.length;
    const last = backupsOf(s, input.backups).filter(b => !b.metadata.deletionTimestamp).pop();
    const lastTone = last ? backupMark(last, now).tone : 'idle';
    lanes.push({
      name: s.metadata.name,
      schedule: s,
      detail: whenWords(s),
      state: missed ? plural(missed, 'missed run') : phase.word,
      tone: phase.tone === 'err' ? 'err' : s.spec?.paused ? 'idle' : worst([missed ? 'err' : 'ok', lastTone === 'idle' ? 'ok' : lastTone], 'ok'),
      missed,
      paused: !!s.spec?.paused,
    });
  });

  const cells = [...cellMap.values()].map(c => {
    const ev = c.events.sort((a, b) => a.t - b.t);
    const missed = ev.some(e => e.kind === 'missed');
    const kept = ev.filter(e => e.kind === 'backup');
    const kind: ClockKind = missed ? 'missed' : kept.length ? 'backup' : 'next';
    const tone: Tone = missed ? 'err' : kept.length ? kept.reduce<Tone>((t, e) => (RANK[e.tone] > RANK[t] ? e.tone : t), 'idle') : 'idle';
    return { ...c, kind, tone, faded: kept.length > 0 && kept.every(e => e.faded) };
  });

  // Overlaps: two or more lanes with a run (kept, running or next) in the same slot.
  const bySlot = new Map<string, Set<number>>();
  for (const c of cells) {
    if (c.kind === 'missed' && c.events.every(e => e.kind === 'missed')) continue;
    const k = `${c.day}:${c.slot}`;
    bySlot.set(k, (bySlot.get(k) ?? new Set()).add(c.lane));
  }
  const overlaps: Overlap[] = [];
  for (const [k, set] of bySlot) {
    if (set.size < 2) continue;
    const [d, slot] = k.split(':').map(Number);
    overlaps.push({ day: d, slot, t: fromWall(toWall(days[d].start, zone) + slot * SLOT_MS, zone), schedules: [...set].sort((a, b) => a - b).map(l => lanes[l].name) });
  }
  overlaps.sort((a, b) => a.t - b.t);

  return { zone, now, from, to, days, lanes, cells, segments: segmentsOf(cells), overlaps, verdict: clockVerdict(lanes, overlaps, now, cells) };
}

/** Adjacent cells of a lane in a day with the same kind, result and fading merge into one segment; missed runs stay apart. */
export function segmentsOf(cells: ClockCell[]): ClockSegment[] {
  const sorted = [...cells].sort((a, b) => a.lane - b.lane || a.day - b.day || a.slot - b.slot);
  const out: ClockSegment[] = [];
  for (const c of sorted) {
    const last = out[out.length - 1];
    if (last && c.kind !== 'missed' && last.lane === c.lane && last.day === c.day && last.toSlot + 1 === c.slot && last.kind === c.kind && last.tone === c.tone && last.faded === c.faded) {
      last.toSlot = c.slot;
      last.events = [...last.events, ...c.events];
    } else out.push({ ...c, events: [...c.events], toSlot: c.slot });
  }
  return out;
}

function clockVerdict(lanes: ClockLane[], overlaps: Overlap[], now: number, cells: ClockCell[]): WeekClock['verdict'] {
  if (!lanes.length) return { tone: 'idle', sentences: ['No schedule yet: nothing is backed up on its own.'], next: null };
  const active = lanes.filter(l => !l.paused && l.schedule.status?.phase !== 'FailedValidation');
  const sentences: string[] = [];
  const missing = lanes.filter(l => l.missed > 0);
  const failed = lanes.filter(l => l.schedule.status?.phase === 'FailedValidation');
  const pausedN = lanes.filter(l => l.paused).length;
  if (!missing.length && !failed.length) sentences.push(active.length ? `${plural(active.length, 'schedule')} ran as planned${pausedN ? `, ${pausedN} paused` : ''}.` : `Every schedule is paused: nothing is backed up on its own.`);
  else {
    for (const l of missing.slice(0, 2)) sentences.push(`${l.name} missed ${plural(l.missed, 'run')}.`);
    if (missing.length > 2) sentences.push(`${missing.length - 2} more schedules missed runs.`);
    for (const l of failed.slice(0, 2)) sentences.push(`${l.name} is invalid: Velero does not run it.`);
    if (pausedN) sentences.push(`${pausedN} paused.`);
  }
  // Coinciding runs ahead, by pair of schedules: the pairs that meet least often first (a schedule every few minutes meets everything).
  const pairs = new Map<string, number>();
  for (const o of overlaps.filter(x => x.t >= now - SLOT_MS))
    for (let i = 0; i < o.schedules.length; i++) for (let j = i + 1; j < o.schedules.length; j++) {
      const k = `${o.schedules[i]} and ${o.schedules[j]}`;
      pairs.set(k, (pairs.get(k) ?? 0) + 1);
    }
  if (pairs.size) {
    const list = [...pairs.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    const words = list.slice(0, 2).map(([k, n]) => `${k} ${n === 1 ? 'once' : `${n} times`}`);
    sentences.push(`Runs coincide in the next days: ${words.join(', ')}${list.length > 2 ? `, and ${list.length - 2} more ${list.length - 2 === 1 ? 'pair' : 'pairs'}` : ''}.`);
  }
  const next = cells
    .flatMap(c => c.events.filter(e => e.kind === 'next').map(e => ({ t: e.t, lane: c.lane })))
    .sort((a, b) => a.t - b.t)[0];
  const tone: Tone = failed.length || missing.length ? 'err' : active.length ? 'ok' : 'idle';
  return { tone, sentences, next: next ? { name: lanes[next.lane].name, t: next.t } : null };
}

/** When the last backup of a schedule started (status.lastBackup), for the list. */
export const lastBackupAt = (s: Schedule) => ms(s.status?.lastBackup);
