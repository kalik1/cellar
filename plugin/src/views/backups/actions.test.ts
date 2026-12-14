// "Delete backup" is offered only when Velero would act on the request (backup_deletion_controller.go, v1.19.0).

vi.mock('../../api/client', () => ({ DRY_RUN: { dryRun: 'All' }, errorText: (e: Error) => e.message, objPath: () => '/x', kget: async () => ({}) }));
vi.mock('../../api/resources', () => ({ KINDS: {} }));
vi.mock('../../api/velero', () => ({ readItems: (l: any) => (l.loaded && !l.error ? l.items : null) }));
vi.mock('../../api/tasks', () => ({ runTask: async (_o: unknown, fn: () => Promise<unknown>) => fn() }));
vi.mock('../../api/artifacts', () => ({}));

import { backup, location } from '../../model/testing';
import { deleteReason } from './actions';

const v = (o: { locations?: any; deleteBackup?: boolean | null; requests?: any[] | null } = {}) => ({
  permissions: { deleteBackup: o.deleteBackup ?? true },
  locations: o.locations ?? { items: [location('default')], loaded: true, error: null },
  deleteRequests: o.requests === null ? { items: [], loaded: false, error: null } : { items: o.requests ?? [], loaded: true, error: null },
}) as any;

describe('deleteReason', () => {
  it('a running backup: Velero refuses ("backup is still in progress")', () => {
    for (const phase of ['InProgress', 'WaitingForPluginOperations', 'WaitingForPluginOperationsPartiallyFailed', 'Finalizing', 'FinalizingPartiallyFailed'])
      expect(deleteReason(v(), backup('b', { at: '2026-12-14T00:00:00Z', phase })), phase).toMatch(/still running/);
  });

  it('a waiting backup is not refused: Velero deletes it before it runs', () => {
    for (const phase of ['New', 'Queued', 'ReadyToStart', '']) expect(deleteReason(v(), backup('b', { at: '2026-12-14T00:00:00Z', phase })), phase).toBeNull();
  });

  it('its location is gone: Velero refuses until one of that name is back', () => {
    const b = backup('b', { at: '2026-12-14T00:00:00Z', location: 'gone' });
    expect(deleteReason(v(), b)).toBe('Its location gone no longer exists: Velero cannot delete the backup until a location of that name is back');
  });

  it('not said before the locations answered, nor after a read error', () => {
    const b = backup('b', { at: '2026-12-14T00:00:00Z', location: 'gone' });
    expect(deleteReason(v({ locations: { items: [], loaded: false, error: null } }), b)).toBeNull();
    expect(deleteReason(v({ locations: { items: [], loaded: true, error: { status: 500 } } }), b)).toBeNull();
  });

  it('the role, and a completed backup on a reachable location', () => {
    expect(deleteReason(v({ deleteBackup: false }), backup('b', { at: '2026-12-14T00:00:00Z' }))).toMatch(/Your role/);
    expect(deleteReason(v(), backup('b', { at: '2026-12-14T00:00:00Z' }))).toBeNull();
  });

  it('Deleting: while a request for it is not processed; after a failed one Velero leaves the phase, and a new request tries again (seen on 1.19.0)', () => {
    const b = backup('b', { at: '2026-12-14T00:00:00Z', phase: 'Deleting' });
    const req = (phase: string) => ({ metadata: { name: `b-${phase}` }, spec: { backupName: 'b' }, status: { phase } });
    expect(deleteReason(v({ requests: [req('InProgress')] }), b)).toBe('Velero is deleting it already');
    expect(deleteReason(v({ requests: [req('Processed')] }), b)).toBeNull();
    expect(deleteReason(v({ requests: [] }), b)).toBeNull();
    expect(deleteReason(v({ requests: null }), b)).toBe('Velero is deleting it already');
  });
});
