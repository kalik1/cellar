// Replace credentials and Delete location around Secrets that others use:
// another location (a shared Secret) or Velero's own pods (the server's
// credentials, the default of every location that names none).

vi.mock('../../api/client', () => ({ DRY_RUN: { dryRun: 'All' }, errorText: (e: Error) => e.message, objPath: () => '/x', kget: async () => ({}) }));
vi.mock('../../api/resources', () => ({ KINDS: {} }));
vi.mock('../../api/velero', () => ({}));
vi.mock('../../api/tasks', () => ({ runTask: async (_o: unknown, fn: () => Promise<unknown>) => fn() }));

import { location } from '../../model/testing';
import { BackupStorageLocation } from '../../model/types';
import { credentialsTarget, mayDeleteSecret } from './actions';
import { typedKeysTarget } from './save';

const withCred = (name: string, secret?: string, key = 'cloud'): BackupStorageLocation => ({ ...location(name), spec: { ...location(name).spec, ...(secret ? { credential: { name: secret, key } } : {}) } });
const v = (locations: BackupStorageLocation[], snapshotLocations: any[] = []) => ({ locations: { items: locations }, snapshotLocations: { items: snapshotLocations } }) as any;

describe('credentialsTarget (Replace credentials)', () => {
  it('its own Secret: replace its key there', () => {
    const l = withCred('a', 'a-creds', 'aws');
    expect(credentialsTarget(v([l]), l, [])).toEqual({ secretName: 'a-creds', key: 'aws', shared: [], pointAt: false, serverMounted: false });
  });

  it('no Secret named: a new one of its own, and the location points at it', () => {
    const l = withCred('a');
    expect(credentialsTarget(v([l]), l, ['cloud-credentials'])).toMatchObject({ secretName: 'a-credentials', key: 'cloud', pointAt: true, serverMounted: false });
  });

  it('a shared Secret already named <location>-credentials: a free name, never the shared one (B6)', () => {
    const a = withCred('a', 'a-credentials');
    const b = withCred('b', 'a-credentials');
    const t = credentialsTarget(v([a, b]), a, []);
    expect(t).toMatchObject({ secretName: 'a-credentials-2', key: 'cloud', shared: ['b'], pointAt: true });
  });

  it('the free name also avoids snapshot locations and the Secrets Velero mounts', () => {
    const a = withCred('a', 'shared');
    const b = withCred('b', 'shared');
    const vsl = { metadata: { name: 'v' }, spec: { credential: { name: 'a-credentials-2' } } };
    expect(credentialsTarget(v([a, b], [vsl]), a, ['a-credentials']).secretName).toBe('a-credentials-3');
  });

  it("a location naming the server's own Secret: replace its key, and say it is Velero's (B5)", () => {
    const a = withCred('a', 'velero');
    expect(credentialsTarget(v([a]), a, ['velero'])).toMatchObject({ secretName: 'velero', pointAt: false, serverMounted: true });
  });
});

describe('mayDeleteSecret (Delete location)', () => {
  it('only a Secret nobody else uses', () => {
    expect(mayDeleteSecret('a-credentials', [], ['cloud-credentials'])).toBe(true);
    expect(mayDeleteSecret('shared', ['b'], [])).toBe(false);
    expect(mayDeleteSecret('cloud-credentials', [], ['cloud-credentials'])).toBe(false);
    expect(mayDeleteSecret(undefined, [], [])).toBe(false);
  });
});

describe('typedKeysTarget (keys typed in Add or Edit location)', () => {
  it('a new location naming no Secret: one of its own, under a free name', () => {
    const l = withCred('a');
    expect(typedKeysTarget(v([withCred('b', 'a-credentials')]), l, false, [])).toMatchObject({ name: 'a-credentials-2', key: 'cloud' });
  });

  it('editing a location whose Secret is shared: one of its own, the others keep theirs (as Replace credentials)', () => {
    const a = withCred('a', 'shared');
    expect(typedKeysTarget(v([a, withCred('b', 'shared')]), a, true, [])).toMatchObject({ name: 'a-credentials', ownInstead: ['b'], shared: [] });
  });

  it('a new location naming a shared Secret or the server\'s own writes there, and says so', () => {
    const a = withCred('a', 'velero');
    expect(typedKeysTarget(v([withCred('b', 'velero')]), a, false, ['velero'])).toMatchObject({ name: 'velero', shared: ['b'], serverMounted: true });
  });
});
