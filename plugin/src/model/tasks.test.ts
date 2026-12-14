import { checkUntil, Lookup, phaseWords, resolveTasks, statusReason, Task, TaskStore } from './tasks';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

const objects = new Map<string, any>();
const get: Lookup = (kind, ns, name) => (objects.has(`${kind}/${name}`) ? objects.get(`${kind}/${name}`) : null);

describe('until', () => {
  beforeEach(() => objects.clear());

  it('waits for a phase, reports Velero\'s validation errors', () => {
    const u = { type: 'phase' as const, kind: 'Backup', namespace: 'velero', name: 'b', done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'] };
    objects.set('Backup/b', { metadata: { name: 'b' }, status: { phase: 'InProgress', progress: { itemsBackedUp: 5, totalItems: 10 } } });
    expect(checkUntil(u, get, 1000)).toEqual({ status: 'running', message: 'In progress', progress: 50 });
    objects.set('Backup/b', { metadata: { name: 'b' }, status: { phase: 'FailedValidation', validationErrors: ['backup storage location x is read-only'] } });
    expect(checkUntil(u, get, 1000)).toEqual({ status: 'failed', message: 'backup storage location x is read-only' });
    objects.set('Backup/b', { metadata: { name: 'b' }, status: { phase: 'Completed' } });
    expect(checkUntil(u, get, 1000)?.status).toBe('done');
  });

  it('is patient while a list loads, fails when the object stays missing', () => {
    const u = { type: 'phase' as const, kind: 'Backup', namespace: 'velero', name: 'b', done: ['Completed'], failed: [] };
    expect(checkUntil(u, () => undefined, 99_000)).toBeNull();
    expect(checkUntil(u, get, 1000)).toBeNull();
    expect(checkUntil(u, get, 60_000)?.status).toBe('failed');
  });

  it('a deletion is done when the object is gone, failed on its request\'s errors', () => {
    const u = { type: 'gone' as const, kind: 'Backup', namespace: 'velero', name: 'b', request: { kind: 'DeleteBackupRequest', namespace: 'velero', name: 'b-x' } };
    objects.set('Backup/b', { metadata: { name: 'b' }, status: { phase: 'Deleting' } });
    objects.set('DeleteBackupRequest/b-x', { metadata: { name: 'b-x' }, status: { phase: 'Processed', errors: ['location is read-only'] } });
    expect(checkUntil(u, get, 1000)).toEqual({ status: 'failed', message: 'location is read-only' });
    objects.delete('Backup/b');
    expect(checkUntil(u, get, 1000)?.status).toBe('done');
  });

  it('reasons from a status', () => {
    expect(statusReason({ metadata: { name: 'x' }, status: { failureReason: 'boom', validationErrors: ['a'] } })).toBe('a. boom');
  });
});

describe('TaskStore and resolveTasks', () => {
  it('keeps tasks per cluster and marks interrupted ones', () => {
    const storage = memory();
    const s = new TaskStore(storage);
    s.useCluster('one');
    s.add({ title: 'Back up shop' });
    const s2 = new TaskStore(storage);
    s2.useCluster('one');
    expect(s2.getSnapshot()[0]).toMatchObject({ status: 'warning', message: expect.stringMatching(/Interrupted/) });
    s2.useCluster('two');
    expect(s2.getSnapshot()).toEqual([]);
  });

  it('times out into "check it"', () => {
    const t: Task = { id: '1', title: 'x', status: 'running', started: 0, timeoutMs: 1000, until: { type: 'exists', kind: 'Backup', namespace: 'velero', name: 'nope' } };
    expect(resolveTasks([t], get, 5000)).toEqual([{ id: '1', patch: { status: 'warning', message: 'Not confirmed yet: check the target' } }]);
  });

  it('says phases in words, as the screens do', () => {
    expect(phaseWords('PartiallyFailed')).toBe('Partially failed');
    expect(phaseWords('WaitingForPluginOperations')).toBe('Waiting for plugin operations');
    expect(phaseWords('FailedValidation')).toBe('Refused by Velero');
    expect(phaseWords('Completed')).toBe('Completed');
  });
});
