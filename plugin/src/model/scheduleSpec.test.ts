import { resumed, skipsImmediately } from './scheduleSpec';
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
