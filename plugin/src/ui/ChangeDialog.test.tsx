// The change preview's words for each step: a Secret that exists is not
// "created", its typed key is replaced (the other keys stay).

vi.mock('../api/client', () => ({ DRY_RUN: { dryRun: 'All' }, errorText: (e: Error) => e.message, objPath: () => '/x' }));
vi.mock('../api/resources', () => ({ KINDS: {} }));
vi.mock('../api/tasks', () => ({ runTask: async (_o: unknown, fn: () => Promise<unknown>) => fn() }));

import { stepWords } from './ChangeDialog';

const secret = { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'velero', namespace: 'velero' }, stringData: { cloud: 'x' } };

describe('stepWords', () => {
  it('a Secret that exists: replace its key, the others stay', () => {
    expect(stepWords({ op: 'create', after: secret }, true)).toBe('replace key cloud of Secret velero (its other keys stay)');
  });

  it('a Secret that does not exist: create', () => {
    expect(stepWords({ op: 'create', after: secret }, false)).toBe('create Secret velero');
  });

  it('while asking, or when the API server does not say: both', () => {
    expect(stepWords({ op: 'create', after: secret })).toBe('create Secret velero, or replace key cloud if it exists (checking whether it exists…)');
    expect(stepWords({ op: 'create', after: secret }, null)).toBe('create Secret velero, or replace key cloud if it exists');
  });

  it('other objects: the operation and the object', () => {
    const bsl = { apiVersion: 'velero.io/v1', kind: 'BackupStorageLocation', metadata: { name: 'b', namespace: 'velero' } };
    expect(stepWords({ op: 'update', before: bsl, after: bsl })).toBe('change BackupStorageLocation b');
    expect(stepWords({ op: 'delete', before: secret })).toBe('delete Secret velero');
  });
});
