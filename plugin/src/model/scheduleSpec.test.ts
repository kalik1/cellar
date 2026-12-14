import { resumed, scheduleProblems, skipsImmediately } from './scheduleSpec';
import { schedule } from './testing';

// Resume writes the choice: a null skipImmediately would leave it to the server's --schedule-skip-immediately (schedule_controller.go:115).

describe('resumed', () => {
  const s = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', paused: true });

  it('skipping or not, the choice is written', () => {
    expect(resumed(s, true).spec).toMatchObject({ paused: false, skipImmediately: true });
    expect(resumed(s, false).spec).toMatchObject({ paused: false, skipImmediately: false });
    expect(s.spec?.skipImmediately).toBeUndefined();
  });

  it('what Velero does without a choice: the field, else the server flag', () => {
    expect(skipsImmediately(s, true)).toBe(true);
    expect(skipsImmediately(s, false)).toBe(false);
    expect(skipsImmediately(resumed(s, false), true)).toBe(false);
  });
});

describe('schedule names', () => {
  const s = (name: string) => schedule(name, '0 2 * * *', { created: '2026-12-01T00:00:00Z' });

  it("at most 63 characters: Velero labels each backup with the name as it is (velero.io/schedule-name)", () => {
    expect(scheduleProblems(s('a'.repeat(63)))).toEqual([]);
    expect(scheduleProblems(s('a'.repeat(64)))[0]).toEqual({ field: 'metadata.name', text: "At most 63 characters: Velero labels each of its backups with the schedule's name, and Kubernetes refuses a longer label value." });
  });
});
