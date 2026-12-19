import { act, renderHook } from '@testing-library/react';
import { useApiGroupServed } from './discovery';
import { useInstall } from './install';

// The API server: what it answers by path; anything else is a 404. Discovery keeps a yes for the session: each test has a cluster of its own.
const api = vi.hoisted(() => ({ cluster: 'lab', answers: new Map<string, () => unknown>(), asked: [] as string[] }));
vi.mock('./client', () => {
  const get = async (path: string) => {
    api.asked.push(path);
    const a = api.answers.get(path);
    if (!a) throw Object.assign(new Error('not found'), { status: 404 });
    return a();
  };
  return { currentCluster: () => api.cluster, kreq: get, kget: get };
});

const GROUP = '/apis/velero.io';
const DEPLOYMENTS = '/apis/apps/v1/deployments';
const K4ALL = '/apis/k4all.magesgate.com/v1alpha1';
const answer = (path: string, body: unknown) => void api.answers.set(path, () => body);
const refuse = (path: string, status: number) =>
  void api.answers.set(path, () => {
    throw Object.assign(new Error('refused'), { status });
  });
const server = { metadata: { name: 'velero', namespace: 'velero' }, spec: { template: { spec: { containers: [{ name: 'velero', image: 'docker.io/velero/velero:v1.19.0' }] } } } };
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const install = () => {
  const seen: string[] = [];
  const hook = renderHook(
    ({ gen }) => {
      const st = useInstall(api.cluster, '', gen);
      if (seen[seen.length - 1] !== st.status) seen.push(st.status);
      return st;
    },
    { initialProps: { gen: 0 } }
  );
  return { ...hook, seen };
};

let lab = 0;
beforeEach(() => {
  vi.useFakeTimers();
  api.cluster = `lab-${++lab}`;
  api.answers.clear();
  api.asked.length = 0;
});
afterEach(() => void vi.useRealTimers());

describe('Velero', () => {
  it('that comes while the page is open is found without a click, its server after its resources', async () => {
    const { result, seen } = install();
    await pass(0);
    expect(result.current).toEqual({ status: 'notInstalled' });
    answer(GROUP, {});
    await pass(5_000);
    expect(result.current.status).toBe('noServer');
    answer(DEPLOYMENTS, { items: [server] });
    await pass(5_000);
    expect(result.current).toMatchObject({ status: 'ready', namespace: 'velero' });
    // The spinner does not come back at every look.
    expect(seen).toEqual(['checking', 'notInstalled', 'noServer', 'ready']);
  });

  it('is found at once by a refresh', async () => {
    const { result, rerender } = install();
    await pass(0);
    answer(GROUP, {});
    answer(DEPLOYMENTS, { items: [server] });
    rerender({ gen: 1 });
    await pass(0);
    expect(result.current.status).toBe('ready');
  });

  it('is not looked for any more once it is there', async () => {
    answer(GROUP, {});
    answer(DEPLOYMENTS, { items: [server] });
    install();
    await pass(0);
    const before = api.asked.length;
    await pass(60_000);
    expect(api.asked.length).toBe(before);
  });

  it('brings along what asked discovery when nothing was there (the app-bar badge, data movement)', async () => {
    const badge = renderHook(() => useApiGroupServed('velero.io'));
    const mover = renderHook(() => useApiGroupServed('velero.io/v2alpha1'));
    await pass(0);
    expect([badge.result.current, mover.result.current]).toEqual([false, false]);
    answer(GROUP, {});
    install();
    await pass(0);
    expect([badge.result.current, mover.result.current]).toEqual([true, false]);
    answer('/apis/velero.io/v2alpha1', {});
    await pass(5_000);
    expect(mover.result.current).toBe(true);
  });
});

describe('while k4all installs it', () => {
  const CONFIG = `${K4ALL}/clusterconfigs/k4all-cluster-config`;
  const RELEASE = `${K4ALL}/releasemanifests/k4all`;
  const config = (reason?: string) => ({ spec: { features: { velero: { enabled: true } } }, status: { conditions: reason ? [{ type: 'VeleroReady', status: 'False', reason }] : [] } });
  const release = (velero: object, spec: object = {}) => ({
    spec: { components: { velero: { featureGate: 'velero', ...spec }, cellar: { featureGate: 'velero', dependsOn: ['velero'] } } },
    status: { components: { velero, cellar: { state: 'Installed' } } },
  });
  const off = { state: 'Skipped', message: 'feature gate "velero" is off' };

  // The operator writes the states at the end; before it starts, only the VeleroReady condition.
  it('says how far it is, also while only its resources are there', async () => {
    answer(CONFIG, config());
    answer(RELEASE, release(off));
    const { result } = install();
    await pass(0);
    expect(result.current).toMatchObject({ status: 'notInstalled', k4all: [{ name: 'velero', state: 'waiting' }, { name: 'cellar' }] });
    answer(CONFIG, config('VeleroInstalling'));
    answer(GROUP, {});
    await pass(5_000);
    expect(result.current).toMatchObject({ status: 'noServer', k4all: [{ name: 'velero', state: 'running' }, { name: 'cellar' }] });
  });

  it('a server that is not there once k4all is done is missing', async () => {
    answer(CONFIG, config());
    answer(RELEASE, release({ state: 'Installed' }));
    answer(GROUP, {});
    const { result } = install();
    await pass(0);
    expect(result.current.status).toBe('noServer');
    expect(result.current).not.toHaveProperty('k4all');
  });

  it('a Velero somebody else looks after is not k4all\'s to install', async () => {
    answer(CONFIG, config('NotManaged'));
    answer(RELEASE, release({ state: 'Unmanaged' }, { management: 'Unmanaged' }));
    const { result } = install();
    await pass(0);
    expect(result.current).toEqual({ status: 'notInstalled' });
  });

  it('a role that may not read k4all is told what it was told before', async () => {
    refuse(CONFIG, 403);
    const { result } = install();
    await pass(0);
    expect(result.current).toEqual({ status: 'notInstalled' });
  });

  it('an answer that did not come is not "not installed"', async () => {
    refuse(CONFIG, 503);
    const { result } = install();
    await pass(0);
    expect(result.current.status).toBe('unknown');
  });
});
