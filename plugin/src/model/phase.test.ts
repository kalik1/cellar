import { backupPhase, deleteRequestPhase, isRestorable, locationPhase, restorePhase, schedulePhase, transferPhase, worst } from './phase';
import { backup, location, schedule } from './testing';

describe('phases in words', () => {
  it('every Backup phase of v1.19.0 has a tone and a word', () => {
    const phases = ['New', 'Queued', 'ReadyToStart', 'FailedValidation', 'InProgress', 'WaitingForPluginOperations', 'WaitingForPluginOperationsPartiallyFailed', 'Finalizing', 'FinalizingPartiallyFailed', 'Completed', 'PartiallyFailed', 'Failed', 'Deleting'];
    // A phase Cellar does not know comes back raw (camel case): every v1.19.0 phase has words.
    for (const p of phases) expect(backupPhase(backup('b', { at: '2026-12-14T00:00:00Z', phase: p })).word, p).not.toMatch(/[a-z][A-Z]/);
    expect(backupPhase(backup('b', { at: '2026-12-14T00:00:00Z', phase: 'PartiallyFailed' }))).toEqual({ tone: 'warn', word: 'Partially failed' });
    expect(backupPhase(backup('b', { at: '2026-12-14T00:00:00Z', phase: 'Brand new' }))).toEqual({ tone: 'idle', word: 'Brand new' });
  });

  it('restorable means completed, fully or partly', () => {
    expect(isRestorable(backup('b', { at: '2026-12-14T00:00:00Z', phase: 'PartiallyFailed' }))).toBe(true);
    expect(isRestorable(backup('b', { at: '2026-12-14T00:00:00Z', phase: 'Failed' }))).toBe(false);
  });

  it('other kinds', () => {
    expect(restorePhase({ metadata: { name: 'r' }, status: { phase: 'InProgress' } }).word).toBe('Restoring');
    expect(schedulePhase(schedule('s', '@daily', { created: '2026-12-01T00:00:00Z', paused: true }))).toEqual({ tone: 'idle', word: 'Paused' });
    expect(locationPhase(location('l', { phase: 'Unavailable' })).tone).toBe('err');
    expect(transferPhase({ metadata: { name: 'd' }, status: { phase: 'InProgress' } }).tone).toBe('move');
    expect(deleteRequestPhase({ metadata: { name: 'd' }, status: { phase: 'Processed', errors: ['x'] } })).toEqual({ tone: 'err', word: 'Failed' });
    expect(worst(['ok', 'move', 'warn'])).toBe('warn');
  });
});
