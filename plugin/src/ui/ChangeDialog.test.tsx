// The change preview's words for each step: a Secret that exists is not
// "created", its typed key is replaced (the other keys stay).

// errorText is mocked as the message itself.
vi.mock('../api/client', () => ({ DRY_RUN: { dryRun: 'All' }, errorText: (e: Error) => e.message, objPath: () => '/x' }));
vi.mock('../api/resources', () => ({ KINDS: {} }));
vi.mock('../api/velero', () => ({}));
vi.mock('../api/tasks', () => ({ runTask: async (_o: unknown, fn: () => Promise<unknown>) => fn() }));

import { StepsRefused } from '../model/steps';
import { unsetDefault } from '../views/locations/save';
import { rebuildStep, refusedWords, stepWords } from './ChangeDialog';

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

describe('a change of several objects that stops at a refused step', () => {
  const bsl = (name: string, def: boolean, rv = '1') => ({ apiVersion: 'velero.io/v1', kind: 'BackupStorageLocation', metadata: { name, namespace: 'velero', resourceVersion: rv }, spec: { default: def, provider: 'aws' } });

  it('says which step was refused, what was applied, what was undone, and what Apply again does', () => {
    const steps = [{ op: 'create' as const, after: secret }, { op: 'update' as const, before: bsl('old', true), after: bsl('old', false) }, { op: 'create' as const, after: bsl('new', true) }];
    const f = new StepsRefused(2, Object.assign(new Error('Conflict - backupstoragelocations "new" already exists'), { status: 409 }), new Map([[0, null]]), [{ index: 1, words: 'put default: true back on old' }]);
    expect(refusedWords(f, steps, i => stepWords(steps[i], false))).toBe(
      'Step 3 of 3 (create BackupStorageLocation new) was refused: Conflict - backupstoragelocations "new" already exists. Applied before it: 1 of 3 (create Secret velero). Step 2 was undone: Cellar put default: true back on old. Apply again sends the 2 remaining steps, rebuilt from the objects as they are now; the applied ones are not sent again.'
    );
  });

  it('a retry rebuilds an update from the live object; a delete of what is gone is done; creates stay', async () => {
    const live = { ...bsl('old', true, '9'), spec: { default: true, provider: 'aws', validationFrequency: '2m' } };
    const st = await rebuildStep({ op: 'update', before: bsl('old', true), after: bsl('old', false) }, async () => live);
    expect(st?.before).toBe(live);
    expect(st?.after?.spec).toEqual({ default: false, provider: 'aws', validationFrequency: '2m' });
    const gone = await rebuildStep({ op: 'delete', before: bsl('x', false) }, async () => {
      throw Object.assign(new Error('not found'), { status: 404 });
    });
    expect(gone).toBeNull();
    const create = { op: 'create' as const, after: bsl('new', true) };
    expect(await rebuildStep(create, async () => live)).toBe(create);
  });

  it('the old default location: its undo puts default: true back, from the answer to the unset', () => {
    const step = unsetDefault(bsl('old', true) as any);
    expect(step.after?.spec?.default).toBe(false);
    const u = step.undo?.(bsl('old', false, '5') as any);
    expect(u?.words).toBe('put default: true back on old');
    expect(u?.step.before?.metadata.resourceVersion).toBe('5');
    expect(u?.step.after?.spec?.default).toBe(true);
  });
});
