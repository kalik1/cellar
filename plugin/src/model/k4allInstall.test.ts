import { k4allParts } from './k4allInstall';

const on = { spec: { features: { velero: { enabled: true } } } };
const spec = (over: object = {}) => ({
  components: {
    cellar: { featureGate: 'velero', dependsOn: ['velero'] },
    velero: { featureGate: 'velero', dependsOn: ['cert-manager'], ...over },
    'rook-ceph': { featureGate: 'rook' },
    'cert-manager': {},
  },
});
const parts = (status: object, begun = false) => k4allParts('velero', on, { spec: spec(), status: { components: status } }, begun);
const done = { state: 'Installed', message: 'installed successfully' };

describe('k4allParts', () => {
  it.each([
    ['the feature is off', { spec: { features: { velero: { enabled: false } } } }, { spec: spec() }],
    ['the feature was never set', { spec: {} }, { spec: spec() }],
    ['a k4all that does not know the feature', on, { spec: { components: { 'rook-ceph': { featureGate: 'rook' } } } }],
    ['somebody else looks after a part', on, { spec: spec({ management: 'Unmanaged' }) }],
    ['everything is there', on, { spec: spec(), status: { components: { cellar: done, velero: done } } }],
  ])('none: %s', (_, config, release) => expect(k4allParts('velero', config, release, true)).toBeNull());

  it('in the order they are installed, before the operator wrote anything', () => {
    expect(parts({})).toEqual([
      { name: 'velero', state: 'waiting' },
      { name: 'cellar', state: 'waiting' },
    ]);
  });

  it.each([
    [{ state: 'Skipped', message: 'the feature is off' }, { state: 'waiting' }],
    [{ state: 'Pending', message: 'waiting for cert-manager' }, { state: 'waiting', message: 'waiting for cert-manager' }],
    [{ state: 'Installing' }, { state: 'running' }],
    [done, { state: 'done' }],
    [{ state: 'Failed', message: 'no such host' }, { state: 'failed', message: 'no such host' }],
  ])('%j', (status, part) => expect(parts({ velero: status })![0]).toEqual({ name: 'velero', ...part }));

  it.each([
    ['the first that is not there', {}, ['running', 'waiting']],
    ['the next one', { velero: done }, ['done', 'running']],
    ['not past one that failed', { velero: { state: 'Failed', message: 'no such host' } }, ['failed', 'waiting']],
    ['not one that says what it waits for', { velero: { state: 'Pending', message: 'waiting for cert-manager' } }, ['waiting', 'waiting']],
  ])('once the work has begun, it is at %s', (_, status, states) => expect(parts(status, true)!.map(p => p.state)).toEqual(states));
});
