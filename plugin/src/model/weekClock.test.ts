import { backup, schedule, T } from './testing';
import { buildWeekClock, dayStartIn, SLOTS } from './weekClock';

const NOW = T('2026-12-14T12:00:00Z');
const DAY = 86_400_000;

describe('the week clock', () => {
  const nightly = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-14T02:00:10Z' });
  const hourly = schedule('hourly', '0 * * * *', { created: '2026-12-14T00:30:00Z', lastBackup: '2026-12-14T11:00:05Z', ttl: '24h0m0s' });
  const paused = schedule('weekly', '0 3 * * 0', { created: '2026-12-01T00:00:00Z', paused: true });
  const backups = [
    backup('nightly-1', { at: '2026-12-11T02:00:10Z', schedule: 'nightly' }),
    backup('nightly-2', { at: '2026-12-12T02:00:10Z', schedule: 'nightly', phase: 'PartiallyFailed' }),
    // 13 Dec missed
    backup('nightly-3', { at: '2026-12-14T02:00:10Z', schedule: 'nightly' }),
    ...Array.from({ length: 11 }, (_, i) => backup(`hourly-${i + 1}`, { at: new Date(T('2026-12-14T01:00:05Z') + i * 3_600_000).toISOString(), schedule: 'hourly', ttl: '24h0m0s' })),
  ];
  const c = buildWeekClock({ schedules: [nightly, hourly, paused], backups, now: NOW, zone: 'UTC', defaultTtlMs: 30 * DAY });

  it('spans three days before today to three after, by midnights of the zone', () => {
    expect(c.days.length).toBe(7);
    expect(new Date(c.from).toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(new Date(c.to).toISOString()).toBe('2026-12-18T00:00:00.000Z');
    expect(c.days.findIndex(d => d.today)).toBe(3);
    expect(dayStartIn(T('2026-12-14T23:30:00Z'), 'Europe/Rome')).toBe(T('2026-12-14T23:00:00Z'));
  });

  it('a lane per schedule, by name', () => {
    expect(c.lanes.map(l => [l.name, l.state])).toEqual([
      ['hourly', 'Enabled'],
      ['nightly', '1 missed run'],
      ['weekly', 'Paused'],
    ]);
  });

  it('marks kept backups by result, the missed run where it was due, the next runs hollow', () => {
    const lane = (name: string) => c.lanes.findIndex(l => l.name === name);
    const cell = (name: string, day: number, slot: number) => c.cells.find(x => x.lane === lane(name) && x.day === day && x.slot === slot);
    expect(cell('nightly', 0, 6)?.tone).toBe('ok');
    expect(cell('nightly', 1, 6)?.tone).toBe('warn');
    expect(cell('nightly', 2, 6)).toMatchObject({ kind: 'missed', tone: 'err' });
    expect(cell('nightly', 4, 6)).toMatchObject({ kind: 'next', tone: 'idle' });
    expect(c.cells.filter(x => x.lane === lane('weekly'))).toEqual([]);
    expect(c.cells.filter(x => x.lane === lane('hourly') && x.kind === 'backup').length).toBe(11);
    expect(Math.max(...c.cells.map(x => x.slot))).toBeLessThan(SLOTS);
  });

  it('runs of two schedules in the same 20 minutes overlap', () => {
    const at2 = c.overlaps.filter(o => new Date(o.t).getUTCHours() === 2 && o.t > NOW);
    expect(at2.length).toBe(3);
    expect(at2[0].schedules).toEqual(['hourly', 'nightly']);
  });

  it('the verdict names the missed runs, the paused, the overlaps, and the next run', () => {
    expect(c.verdict.tone).toBe('err');
    expect(c.verdict.sentences[0]).toBe('nightly missed 1 run.');
    expect(c.verdict.sentences).toContain('1 paused.');
    expect(c.verdict.sentences.join(' ')).toMatch(/Runs coincide in the next days: hourly and nightly 3 times\./);
    expect(c.verdict.next).toEqual({ name: 'hourly', t: T('2026-12-14T13:00:00Z') });
  });

  it('a schedule every minute fills at most 72 slots a day, drawn as one bar', () => {
    const busy = schedule('busy', '* * * * *', { created: '2026-12-14T11:00:00Z', lastBackup: '2026-12-14T11:59:00Z' });
    const k = buildWeekClock({ schedules: [busy], backups: [], now: NOW, zone: 'UTC', defaultTtlMs: DAY });
    expect(k.cells.filter(x => x.day === 4).length).toBe(SLOTS);
    expect(k.segments.filter(x => x.day === 4).map(x => [x.slot, x.toSlot, x.kind])).toEqual([[0, SLOTS - 1, 'next']]);
  });

  it('kept hourly backups stay apart: one slot in three', () => {
    const lane = c.lanes.findIndex(l => l.name === 'hourly');
    expect(c.segments.filter(x => x.lane === lane && x.kind === 'backup').length).toBe(11);
  });
});
