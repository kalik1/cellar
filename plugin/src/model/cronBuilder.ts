/*
 * The "when" of a schedule for people: a few shapes in plain words (every
 * N minutes, every N hours, every day or chosen weekdays at a time, a day
 * of the month, an interval counted from the last backup) that write a
 * Velero schedule, and read one back when it has that shape. Anything else
 * stays a raw cron expression (src/model/cron.ts parses and words it as
 * Velero 1.19 does).
 *
 * Time zone: Velero reads the schedule in the server's zone, UTC in
 * Velero's image, unless the text starts with "CRON_TZ=<zone> " (robfig
 * cron also takes "TZ=").
 */

import { parseCron } from './cron';
import { parseGoDuration } from './format';

export type Repeat =
  | { kind: 'minutes'; every: number }
  | { kind: 'hours'; every: number; minute: number }
  /** Days of the week (0 = Sunday); empty or all seven: every day. */
  | { kind: 'days'; days: number[]; hour: number; minute: number }
  | { kind: 'month'; day: number; hour: number; minute: number }
  /** "@every <duration>": counted from the last backup, so the runs drift. */
  | { kind: 'interval'; duration: string }
  | { kind: 'cron'; text: string };

export interface When {
  repeat: Repeat;
  /** "UTC" (Velero's clock) or an IANA zone written as CRON_TZ. */
  tz: string;
}

export const MINUTE_STEPS = [5, 10, 15, 20, 30];
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');
const isAll = (days: number[]) => !days.length || [0, 1, 2, 3, 4, 5, 6].every(d => days.includes(d));

/** The days field of a cron: "*", "1-5", "0,6". */
function daysField(days: number[]): string {
  if (isAll(days)) return '*';
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1)) return `${d[0]}-${d[d.length - 1]}`;
  return d.join(',');
}

/** The schedule text Velero reads. */
export function cronOf(w: When): string {
  const r = w.repeat;
  let body: string;
  switch (r.kind) {
    case 'minutes':
      body = `*/${r.every} * * * *`;
      break;
    case 'hours':
      body = r.every === 1 ? `${r.minute} * * * *` : `${r.minute} */${r.every} * * *`;
      break;
    case 'days':
      body = `${r.minute} ${r.hour} * * ${daysField(r.days)}`;
      break;
    case 'month':
      body = `${r.minute} ${r.hour} ${r.day} * *`;
      break;
    case 'interval':
      body = `@every ${r.duration}`;
      break;
    case 'cron':
      // A raw text keeps its own zone prefix, if it has one.
      return r.text.trim();
  }
  return w.tz && w.tz !== 'UTC' ? `CRON_TZ=${w.tz} ${body}` : body;
}

function expandDays(field: string): number[] | null {
  if (field === '*' || field === '?') return [];
  const out: number[] = [];
  for (const part of field.split(',')) {
    const m = /^(\d)(?:-(\d))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a > 6 || b > 6 || a > b) return null;
    for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

const num = (s: string, max: number) => (/^\d+$/.test(s) && Number(s) <= max ? Number(s) : null);

/** Reads a schedule back into a shape the builder shows; anything else is a raw cron. */
export function whenOf(text: string | undefined | null): When {
  const raw = (text ?? '').trim();
  let tz = 'UTC';
  let body = raw;
  const m = /^(?:CRON_TZ|TZ)=(\S+)\s+(.*)$/.exec(raw);
  if (m) {
    tz = m[1];
    body = m[2].trim();
  }
  const keep: When = { repeat: { kind: 'cron', text: raw }, tz };
  if (!raw || !parseCron(raw).ok) return keep;
  const every = /^@every\s+(\S+)$/.exec(body);
  if (every) return { repeat: { kind: 'interval', duration: every[1] }, tz };
  const f = body.split(/\s+/);
  if (f.length !== 5) return keep;
  const [mi, h, dom, mon, dow] = f;
  if (mon !== '*') return keep;
  const step = /^\*\/(\d+)$/.exec(mi);
  if (step && h === '*' && dom === '*' && dow === '*') return { repeat: { kind: 'minutes', every: Number(step[1]) }, tz };
  const minute = num(mi, 59);
  if (minute === null) return keep;
  if (h === '*' && dom === '*' && dow === '*') return { repeat: { kind: 'hours', every: 1, minute }, tz };
  const hstep = /^\*\/(\d+)$/.exec(h);
  if (hstep && dom === '*' && dow === '*') return { repeat: { kind: 'hours', every: Number(hstep[1]), minute }, tz };
  const hour = num(h, 23);
  if (hour === null) return keep;
  if (dom === '*') {
    const days = expandDays(dow);
    if (days) return { repeat: { kind: 'days', days, hour, minute }, tz };
    return keep;
  }
  const day = num(dom, 31);
  if (day !== null && day >= 1 && dow === '*') return { repeat: { kind: 'month', day, hour, minute }, tz };
  return keep;
}

export interface CronPreset {
  words: string;
  when: When;
}

/** The quick choices of the form, in plain words (UTC unless the zone is given). */
export function cronPresets(tz = 'UTC'): CronPreset[] {
  return [
    { words: 'Every hour', when: { repeat: { kind: 'hours', every: 1, minute: 0 }, tz } },
    { words: 'Every 6 hours', when: { repeat: { kind: 'hours', every: 6, minute: 0 }, tz } },
    { words: 'Every day at 02:00', when: { repeat: { kind: 'days', days: [], hour: 2, minute: 0 }, tz } },
    { words: 'Every weekday at 02:00', when: { repeat: { kind: 'days', days: [1, 2, 3, 4, 5], hour: 2, minute: 0 }, tz } },
    { words: 'Every Sunday at 03:00', when: { repeat: { kind: 'days', days: [0], hour: 3, minute: 0 }, tz } },
    { words: 'On the 1st of every month at 04:00', when: { repeat: { kind: 'month', day: 1, hour: 4, minute: 0 }, tz } },
  ];
}

/** Why the builder's values cannot make a schedule, or null. */
export function repeatProblem(r: Repeat): string | null {
  switch (r.kind) {
    case 'minutes':
      return r.every >= 1 && r.every <= 59 ? null : 'Every 1 to 59 minutes.';
    case 'hours':
      return r.every >= 1 && r.every <= 23 && r.minute >= 0 && r.minute <= 59 ? null : 'Every 1 to 23 hours, at a minute from 0 to 59.';
    case 'days':
    case 'month':
      if (r.hour < 0 || r.hour > 23 || r.minute < 0 || r.minute > 59) return 'A time from 00:00 to 23:59.';
      if (r.kind === 'month' && (r.day < 1 || r.day > 31)) return 'A day of the month from 1 to 31.';
      return null;
    case 'interval': {
      const ms = parseGoDuration(r.duration);
      if (ms === null) return 'Not a duration: write it as 6h, 90m or 1h30m.';
      return ms < 60_000 ? 'At least a minute: Velero looks at schedules once a minute.' : null;
    }
    case 'cron':
      return null;
  }
}

export const timeWords = (hour: number, minute: number) => `${pad(hour)}:${pad(minute)}`;

/** The zone of this browser (IANA), for the "my time zone" choice. */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
