import { backupsOf, GRACE_MS, scheduleRuns, scheduleTtl } from './runs';
import { backup, schedule, T } from './testing';

const iso = (n: number) => new Date(n).toISOString();
const NOW = T('2026-12-14T12:00:00Z');
const DAY = 86_400_000;

describe('scheduleRuns: cron fields keep their grid', () => {
  const s = schedule('nightly', '0 2 * * *', { created: '2026-12-01T10:00:00Z', lastBackup: '2026-12-14T02:00:31Z' });
  const backups = [
    backup('nightly-20261211020031', { at: '2026-12-11T02:00:31Z', schedule: 'nightly' }),
    backup('nightly-20261212020015', { at: '2026-12-12T02:00:15Z', schedule: 'nightly', phase: 'Failed' }),
    // 13 Dec: missed (the server was down).
    backup('nightly-20261214020031', { at: '2026-12-14T02:00:31Z', schedule: 'nightly' }),
    backup('by-hand', { at: '2026-12-13T09:00:00Z' }),
  ];
  const r = scheduleRuns(s, backups, { from: NOW - 4 * DAY, now: NOW, until: NOW + DAY, ttlMs: 30 * DAY });

  it('matches each run to its backup and finds the missed one', () => {
    expect(r.expected.map(e => [iso(e.t), e.backup?.metadata.name ?? null])).toEqual([
      ['2026-12-11T02:00:00.000Z', 'nightly-20261211020031'],
      ['2026-12-12T02:00:00.000Z', 'nightly-20261212020015'],
      ['2026-12-13T02:00:00.000Z', null],
      ['2026-12-14T02:00:00.000Z', 'nightly-20261214020031'],
    ]);
    expect(r.missed.map(iso)).toEqual(['2026-12-13T02:00:00.000Z']);
  });

  it('a failed run is not missed: it ran', () => {
    expect(r.expected[1].backup?.status?.phase).toBe('Failed');
  });

  it('the next run is Next(last backup)', () => {
    expect(iso(r.due!)).toBe('2026-12-15T02:00:00.000Z');
    expect(r.next.map(iso)).toEqual(['2026-12-15T02:00:00.000Z']);
  });

  it('counts only the backups labelled with the schedule', () => {
    expect(backupsOf(s, backups).map(b => b.metadata.name)).not.toContain('by-hand');
  });
});

describe('scheduleRuns: what is not judged', () => {
  it('nothing before the schedule existed', () => {
    const s = schedule('new', '0 * * * *', { created: '2026-12-14T09:30:00Z' });
    const r = scheduleRuns(s, [], { from: NOW - DAY, now: NOW, until: NOW, ttlMs: 30 * DAY });
    expect(r.missed.map(iso)).toEqual(['2026-12-14T10:00:00.000Z', '2026-12-14T11:00:00.000Z']);
  });

  it('nothing older than what the schedule keeps (expired backups are deleted)', () => {
    const s = schedule('hourly', '0 * * * *', { created: '2026-11-01T00:00:00Z' });
    const r = scheduleRuns(s, [], { from: NOW - 7 * DAY, now: NOW, until: NOW, ttlMs: 2 * 3_600_000 });
    // TTL 2h: a backup made before 10:00 may be gone; the 11:00 run is judged (12:00 is now).
    expect(r.judgedFrom).toBe(NOW - 2 * 3_600_000);
    expect(r.missed.length).toBe(1);
  });

  it('a paused schedule is judged up to its last backup, and has no next runs', () => {
    const s = schedule('p', '0 * * * *', { created: '2026-12-14T00:00:00Z', lastBackup: '2026-12-14T03:00:20Z', paused: true });
    const r = scheduleRuns(s, [backup('p-1', { at: '2026-12-14T03:00:20Z', schedule: 'p' })], { from: NOW - DAY, now: NOW, until: NOW + DAY, ttlMs: 30 * DAY });
    expect(r.missed.map(iso)).toEqual(['2026-12-14T01:00:00.000Z', '2026-12-14T02:00:00.000Z']);
    expect(r.next).toEqual([]);
  });

  it('an invalid schedule has no runs to judge', () => {
    const s = schedule('bad', '0 * * * *', { created: '2026-12-01T00:00:00Z', phase: 'FailedValidation' });
    expect(scheduleRuns(s, [], { from: NOW - DAY, now: NOW, until: NOW, ttlMs: 30 * DAY }).missed).toEqual([]);
  });

  it('an unparsable schedule says why', () => {
    const s = schedule('bad', '61 * * * *', { created: '2026-12-01T00:00:00Z' });
    expect(scheduleRuns(s, [], { from: NOW - DAY, now: NOW, until: NOW, ttlMs: DAY }).error).toMatch(/above maximum/);
  });

  it('runs before the last skip are not missed', () => {
    const s = schedule('s', '0 * * * *', { created: '2026-12-01T00:00:00Z', lastSkipped: '2026-12-14T10:30:00Z' });
    const r = scheduleRuns(s, [], { from: NOW - DAY, now: NOW, until: NOW, ttlMs: 30 * DAY });
    expect(r.missed.map(iso)).toEqual(['2026-12-14T11:00:00.000Z']);
  });

  it('a run due within the grace is not missed yet, nor one waiting for a running backup', () => {
    const s = schedule('q', '*/15 * * * *', { created: '2026-12-14T11:00:00Z', lastBackup: '2026-12-14T11:30:10Z' });
    const now = T('2026-12-14T12:00:00Z') + GRACE_MS - 1000;
    const running = backup('q-run', { at: '2026-12-14T11:30:10Z', schedule: 'q', phase: 'InProgress' });
    const done = backup('q-1', { at: '2026-12-14T11:15:05Z', schedule: 'q' });
    const r = scheduleRuns(s, [done, running], { from: now - 3_600_000, now, until: now, ttlMs: DAY });
    expect(r.missed.map(iso)).toEqual([]);
  });
});

describe('scheduleRuns: @every chains from the last backup', () => {
  it('runs one delay after each backup; a gap is missed runs', () => {
    const s = schedule('e', '@every 6h', { created: '2026-12-13T00:00:00Z', lastBackup: '2026-12-14T06:01:00Z' });
    const backups = [backup('e-1', { at: '2026-12-13T00:01:00Z', schedule: 'e' }), backup('e-2', { at: '2026-12-14T06:01:00Z', schedule: 'e' })];
    const r = scheduleRuns(s, backups, { from: T('2026-12-13T00:00:00Z'), now: NOW, until: NOW + DAY, ttlMs: 30 * DAY });
    expect(r.missed.map(iso)).toEqual(['2026-12-13T06:01:00.000Z', '2026-12-13T12:01:00.000Z', '2026-12-13T18:01:00.000Z', '2026-12-14T00:01:00.000Z']);
    expect(iso(r.due!)).toBe('2026-12-14T12:01:00.000Z');
  });
});

describe('scheduleTtl', () => {
  it("is the template's, else the server's", () => {
    expect(scheduleTtl(schedule('a', '@daily', { created: '2026-12-01T00:00:00Z', ttl: '2h' }), 5)).toBe(7_200_000);
    expect(scheduleTtl(schedule('a', '@daily', { created: '2026-12-01T00:00:00Z', ttl: '' }), 5)).toBe(5);
  });
});
