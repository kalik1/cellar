import { lastRuns, summarize } from './badge';
import { backup, location, T } from './testing';

const NOW = T('2026-12-14T12:00:00Z');

describe('badge', () => {
  it("takes each schedule's newest backup and the last day's backups by hand", () => {
    const runs = lastRuns(
      [
        backup('n-1', { at: '2026-12-13T02:00:00Z', schedule: 'n', phase: 'Failed' }),
        backup('n-2', { at: '2026-12-14T02:00:00Z', schedule: 'n' }),
        backup('hand-old', { at: '2026-12-10T02:00:00Z' }),
        backup('hand', { at: '2026-12-14T08:00:00Z' }),
      ],
      NOW
    );
    expect(runs.map(b => b.metadata.name).sort()).toEqual(['hand', 'n-2']);
  });

  it('summarises in one tone and a few words', () => {
    expect(summarize([backup('a', { at: '2026-12-14T02:00:00Z' })], [location('l')], NOW)).toMatchObject({ tone: 'ok', text: 'Last backups completed' });
    expect(summarize([backup('a', { at: '2026-12-14T02:00:00Z', schedule: 'n', phase: 'Failed' })], [location('l')], NOW)).toMatchObject({ tone: 'err', text: 'n: failed' });
    expect(summarize([], [location('l', { phase: 'Unavailable' })], NOW)).toMatchObject({ tone: 'err', text: 'Storage location l is unavailable' });
    expect(summarize([backup('a', { at: '2026-12-14T11:00:00Z', phase: 'InProgress' })], [location('l')], NOW)).toMatchObject({ tone: 'move', text: 'A backup is running' });
    expect(summarize([], [], NOW).empty).toBe(true);
  });
});
