// What a restore finds in place: namespaced objects where the mapping puts them, and the backup's
// cluster-wide objects, which keep their names whatever the mapping (review B7).

const api = vi.hoisted(() => ({
  paths: [] as string[],
  lists: {} as Record<string, string[]>,
  slow: false,
  inFlight: 0,
  maxInFlight: 0,
  // A request that does not answer: 'abortable' until its signal aborts (then 408, as Headlamp answers), 'stuck' never settles.
  hang: (() => null) as (path: string) => 'abortable' | 'stuck' | null,
  aborted: 0,
}));
// Two made-up groups with many kinds, for the list budgets: 80 namespaced kinds, 35 cluster-wide ones.
const many = (prefix: string, n: number, namespaced: boolean) => Array.from({ length: n }, (_, i) => ({ name: `${prefix.toLowerCase()}${i}s`, kind: `${prefix}${i}`, namespaced }));
vi.mock('../../api/client', () => ({
  kget: async (path: string, _query?: unknown, opts: { signal?: AbortSignal } = {}) => {
    api.paths.push(path);
    // Requests in flight: each one held open for a few milliseconds when `slow`.
    api.inFlight++;
    api.maxInFlight = Math.max(api.maxInFlight, api.inFlight);
    try {
      const hang = api.hang(path);
      if (hang === 'stuck') await new Promise(() => undefined);
      if (hang === 'abortable')
        await new Promise((_, reject) =>
          opts.signal?.addEventListener('abort', () => {
            api.aborted++;
            reject(Object.assign(new Error('Request timed-out'), { status: 408 }));
          })
        );
      if (api.slow) await new Promise(resolve => setTimeout(resolve, 3));
      return answer(path);
    } finally {
      api.inFlight--;
    }
  },
}));

function answer(path: string) {
  if (path === '/apis/example.com/v1') return { resources: many('Widget', 80, true) };
  if (path === '/apis/cluster.example.com/v1') return { resources: many('Gadget', 35, false) };
  if (path.startsWith('/apis/example.com/v1/namespaces/') || path.startsWith('/apis/cluster.example.com/v1/')) return { items: [] };
  if (path === '/apis/broken.example.com/v1') throw Object.assign(new Error('Service Unavailable'), { status: 503 });
  if (path === '/apis/apiextensions.k8s.io/v1') return { resources: [{ name: 'customresourcedefinitions', kind: 'CustomResourceDefinition', namespaced: false }] };
  if (path === '/apis/rbac.authorization.k8s.io/v1')
    return { resources: [{ name: 'clusterroles', kind: 'ClusterRole', namespaced: false }, { name: 'roles', kind: 'Role', namespaced: true }] };
  if (path === '/api/v1') return { resources: [{ name: 'configmaps', kind: 'ConfigMap', namespaced: true }, { name: 'namespaces', kind: 'Namespace', namespaced: false }, { name: 'persistentvolumes', kind: 'PersistentVolume', namespaced: false }] };
  if (path in api.lists) return { items: api.lists[path].map(name => ({ metadata: { name } })) };
  throw Object.assign(new Error('Forbidden'), { status: 403 });
}

import { clusterWideWords, findObjectConflicts, foundIn, MAX_IN_FLIGHT, MAX_LISTS, REQUEST_TIMEOUT_MS } from './conflicts';
import { targetNote } from './MappingBand';

const row = (gvk: string, name: string, namespace = '') => ({ gvk, kind: gvk.split('/').pop() as string, namespace, name });
const rows = [
  row('v1/Namespace', 'shop'),
  row('v1/PersistentVolume', 'pvc-1'),
  row('apiextensions.k8s.io/v1/CustomResourceDefinition', 'widgets.example.com'),
  row('rbac.authorization.k8s.io/v1/ClusterRole', 'shop-reader'),
  row('v1/ConfigMap', 'settings', 'shop'),
];

beforeEach(() => {
  api.paths = [];
  api.slow = false;
  api.maxInFlight = 0;
  api.hang = () => null;
  api.aborted = 0;
  api.lists = {
    '/apis/apiextensions.k8s.io/v1/customresourcedefinitions': ['widgets.example.com', 'other'],
    '/apis/rbac.authorization.k8s.io/v1/clusterroles': ['admin'],
    '/api/v1/namespaces/shop-restored/configmaps': [],
  };
});

describe('findObjectConflicts', () => {
  it('into a new namespace: the cluster-wide objects that exist are found, Namespaces and PersistentVolumes are left out', async () => {
    const r = await findObjectConflicts(rows, ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop', 'shop-restored']), { clusterScoped: true });
    expect(r.conflicts).toEqual([{ gvk: 'apiextensions.k8s.io/v1/CustomResourceDefinition', kind: 'CustomResourceDefinition', namespace: '', names: ['widgets.example.com'] }]);
    expect(api.paths).not.toContain('/api/v1/namespaces');
    expect(api.paths).not.toContain('/api/v1/persistentvolumes');
    expect(r.checked).toBe(3);
  });

  it('a kind the role cannot list is said, cluster-wide, and nothing is claimed absent there', async () => {
    delete api.lists['/apis/rbac.authorization.k8s.io/v1/clusterroles'];
    const r = await findObjectConflicts(rows, () => null, new Set(), { clusterScoped: true });
    expect(r.unknown).toEqual(['ClusterRole (cluster-wide): your role cannot list them']);
    expect(r.unchecked).toEqual(['']);
    expect(clusterWideWords(r)).toBe('Here: CustomResourceDefinition widgets.example.com. Cellar could not check all of them (Not checked, below).');
  });

  it('every kind checked and none found: "None of them exists now", and none in the namespace', async () => {
    api.lists['/apis/apiextensions.k8s.io/v1/customresourcedefinitions'] = ['other'];
    const r = await findObjectConflicts(rows, ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop-restored']), { clusterScoped: true });
    expect(r.unchecked).toEqual([]);
    expect(clusterWideWords(r)).toBe('None of them exists now.');
    expect(foundIn(r, 'shop-restored')).toBe(0);
  });

  // 45 widget kinds in four target namespaces: 180 lists, past the 150.
  const nss = ['shop', 'n2', 'n3', 'n4'];
  const widgets = Array.from({ length: 45 }, (_, i) => nss.map(n => row(`example.com/v1/Widget${i}`, `w${i}`, n))).flat();
  const toTargets = (ns: string) => (ns === 'shop' ? 'shop-restored' : ns);
  const targets = new Set(['shop-restored', 'n2', 'n3', 'n4']);

  it('kinds past the 150 lists of the target namespaces are not checked, said with their number; the cluster-wide kinds keep their own budget', async () => {
    expect(MAX_LISTS).toBe(150);
    const r = await findObjectConflicts([...rows, ...widgets], toTargets, targets, { clusterScoped: true });
    // 181 namespaced lists (shop's ConfigMap, then 45 widget kinds in 4 namespaces): 150 listed, 31 left out
    // (Widget37 in 3 namespaces, Widget38 to Widget44 in 4). The 2 cluster-wide kinds are all listed.
    expect(r.cut).toEqual({ namespaced: 31, clusterWide: 0 });
    expect(r.checked).toBe(152);
    expect(api.paths.filter(p => p.includes('/namespaces/'))).toHaveLength(150);
    expect(api.paths).toContain('/apis/apiextensions.k8s.io/v1/customresourcedefinitions');
    expect(api.paths).toContain('/apis/rbac.authorization.k8s.io/v1/clusterroles');
    expect(r.unknown).toEqual(['8 kinds in n2, n3, n4, shop-restored (31 lists): past the 150 lists Cellar makes in the target namespaces']);
    expect(r.unchecked).toEqual(['n2', 'n3', 'n4', 'shop-restored']);
    // None found among the checked ones: the namespace is not called free of them.
    expect(foundIn(r, 'shop-restored')).toBeUndefined();
    expect(clusterWideWords(r)).toBe('Here: CustomResourceDefinition widgets.example.com.');
  });

  it('a whole-cluster restore of the devlab size (107 lists) is checked in full', async () => {
    const r = await findObjectConflicts(widgets.slice(0, 107), toTargets, targets);
    expect(r.cut.namespaced).toBe(0);
    expect(r.checked).toBe(107);
    expect(r.unknown).toEqual([]);
    expect(foundIn(r, 'shop-restored')).toBe(0);
  });

  it('a kind cut in several namespaces is one kind, and the lists are counted', async () => {
    const two = Array.from({ length: 76 }, (_, i) => ['shop', 'wiki'].map(n => row(`example.com/v1/Widget${i}`, `w${i}`, n))).flat();
    const r = await findObjectConflicts(two, ns => ns, new Set(['shop', 'wiki']));
    // 152 lists (76 kinds in 2 namespaces): 150 listed, the last 2 left out, one kind in each namespace.
    expect(r.cut.namespaced).toBe(2);
    expect(r.unknown).toEqual(['1 kind in shop, wiki (2 lists): past the 150 lists Cellar makes in the target namespaces']);
  });

  it(`at most ${MAX_IN_FLIGHT} requests in flight, and that many used`, async () => {
    api.slow = true;
    const r = await findObjectConflicts([...rows, ...widgets], toTargets, targets, { clusterScoped: true });
    expect(r.checked).toBe(152);
    expect(MAX_IN_FLIGHT).toBe(6);
    expect(api.maxInFlight).toBe(MAX_IN_FLIGHT);
  });

  it('two checks at once (the mapping changed while one ran) share the same slots', async () => {
    api.slow = true;
    const [a, b] = await Promise.all([findObjectConflicts(widgets, toTargets, targets), findObjectConflicts(widgets, ns => ns, new Set(nss))]);
    expect([a.checked, b.checked]).toEqual([150, 150]);
    expect(api.maxInFlight).toBe(MAX_IN_FLIGHT);
  });

  // Lets the queue move: each slot handover and each answer is a few microtasks.
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };

  it('a replaced check drops its queued lists before they take a slot, and its lists in flight are aborted', async () => {
    // Check A, of the old mapping: 150 lists into n2, n3, n4 and shop-restored, none answering until aborted.
    api.hang = p => (p.includes('/namespaces/') ? 'abortable' : null);
    const stop = new AbortController();
    const a = findObjectConflicts(widgets, toTargets, targets, { signal: stop.signal });
    await settle();
    const listsOf = () => api.paths.filter(p => p.includes('/namespaces/'));
    expect(listsOf()).toHaveLength(MAX_IN_FLIGHT);
    // The mapping changes: A is aborted, B starts on the same slots and answers.
    stop.abort();
    api.hang = () => null;
    const b = await findObjectConflicts([row('example.com/v1/Widget0', 'w0', 'shop')], () => 'b1', new Set(['b1']));
    expect(b.checked).toBe(1);
    expect(foundIn(b, 'b1')).toBe(0);
    await a;
    // A's 144 queued lists were never asked for; its 6 in flight were aborted.
    expect(listsOf().filter(p => !p.includes('/namespaces/b1/'))).toHaveLength(MAX_IN_FLIGHT);
    expect(api.aborted).toBe(MAX_IN_FLIGHT);
  });

  it(`a request that never answers frees its slot after ${REQUEST_TIMEOUT_MS / 1000} s, is "Not checked" with the reason, and a later check runs`, async () => {
    vi.useFakeTimers();
    try {
      expect(REQUEST_TIMEOUT_MS).toBe(30_000);
      // Check A: six lists in n2 that never settle, whatever their signal does: all six slots held.
      api.hang = p => (p.includes('/namespaces/n2/') ? 'stuck' : null);
      const six = Array.from({ length: MAX_IN_FLIGHT }, (_, i) => row(`example.com/v1/Widget${i}`, `w${i}`, 'n2'));
      const a = findObjectConflicts(six, ns => ns, new Set(['n2']));
      await settle();
      // Check B waits for a slot: its list is not asked for yet.
      const b = findObjectConflicts([row('v1/ConfigMap', 'settings', 'shop')], () => 'shop-restored', new Set(['shop-restored']));
      await settle();
      expect(api.paths).not.toContain('/api/v1/namespaces/shop-restored/configmaps');
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      const [ra, rb] = await Promise.all([a, b]);
      expect(rb.checked).toBe(1);
      expect(foundIn(rb, 'shop-restored')).toBe(0);
      expect(ra.checked).toBe(0);
      expect(ra.unknown).toHaveLength(MAX_IN_FLIGHT);
      expect(ra.unknown[0]).toMatch(/^Widget\d in n2: no answer in 30 s$/);
      expect(ra.unchecked).toEqual(['n2']);
      expect(foundIn(ra, 'n2')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cluster-wide kinds past their 30 lists: never "None of them exists now"', async () => {
    api.lists['/apis/apiextensions.k8s.io/v1/customresourcedefinitions'] = [];
    const big = [...rows, ...Array.from({ length: 35 }, (_, i) => row(`cluster.example.com/v1/Gadget${i}`, `g${i}`))];
    const r = await findObjectConflicts(big, ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop-restored']), { clusterScoped: true });
    // 37 cluster-wide kinds (CRD, ClusterRole, 35 gadgets): 30 listed, 7 left out; the namespace's ConfigMaps are still listed.
    expect(r.cut).toEqual({ namespaced: 0, clusterWide: 7 });
    expect(api.paths).toContain('/api/v1/namespaces/shop-restored/configmaps');
    expect(r.unknown).toEqual(['7 kinds cluster-wide: past the 30 lists Cellar makes for them']);
    expect(r.unchecked).toEqual(['']);
    expect(clusterWideWords(r)).toBe('Cellar could not check all of them (Not checked, below).');
    expect(foundIn(r, 'shop-restored')).toBe(0);
  });

  it('a group version discovery did not answer is not checked, not called absent', async () => {
    const r = await findObjectConflicts([row('broken.example.com/v1/Thing', 't', 'shop')], ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop-restored']));
    expect(r.unknown).toEqual(['Thing in shop-restored: the cluster did not say whether it serves broken.example.com/v1']);
    expect(foundIn(r, 'shop-restored')).toBeUndefined();
  });

  it('before the check: no claim', () => {
    expect(foundIn(null, 'shop')).toBeUndefined();
    expect(clusterWideWords(null)).toMatch(/could not check them/);
  });

  describe('a report answers only for the targets of the mapping it was made for (prod remapped to staging)', () => {
    // The backup holds prod's ConfigMap settings; prod and staging both exist; settings exists in prod only.
    const prodRows = [row('v1/Namespace', 'prod'), row('v1/ConfigMap', 'settings', 'prod')];
    const both = new Set(['prod', 'staging']);
    const restored = (target: string) => ({ source: 'prod', target, items: 2, restored: true, renamed: target !== 'prod', exists: true });
    beforeEach(() => {
      api.lists['/api/v1/namespaces/prod/configmaps'] = ['settings'];
      api.lists['/api/v1/namespaces/staging/configmaps'] = [];
    });

    it('the report of prod→prod says nothing about staging: while the next check runs, staging is not "none of these objects are there"', async () => {
      const old = await findObjectConflicts(prodRows, ns => (ns === 'prod' ? 'prod' : null), both);
      expect(old.targets).toEqual(['prod']);
      expect(foundIn(old, 'prod')).toBe(1);
      expect(foundIn(old, 'staging')).toBeUndefined();
      // The band's note for staging with "Update them" while the new check runs: no ok tone, no "none".
      const note = targetNote(restored('staging'), 'update', foundIn(old, 'staging'));
      expect(note.tone).not.toBe('ok');
      expect(note.text).not.toMatch(/none of these objects/);
    });

    it('the check of prod→staging answers for staging, and not for prod', async () => {
      const next = await findObjectConflicts(prodRows, ns => (ns === 'prod' ? 'staging' : null), both);
      expect(next.targets).toEqual(['staging']);
      expect(api.paths).toContain('/api/v1/namespaces/staging/configmaps');
      expect(foundIn(next, 'staging')).toBe(0);
      expect(targetNote(restored('staging'), 'update', foundIn(next, 'staging'))).toEqual({ tone: 'ok', text: 'exists, none of these objects are there' });
      expect(foundIn(next, 'prod')).toBeUndefined();
    });

    it('a target the backup holds no namespaced object for (only its Namespace object) is one the check answers for', async () => {
      const r = await findObjectConflicts([row('v1/Namespace', 'prod')], ns => (ns === 'prod' ? 'staging' : null), both);
      expect(r.targets).toEqual(['staging']);
      expect(foundIn(r, 'staging')).toBe(0);
    });

    it('a target that does not exist yet, or a namespace not restored, is no target', async () => {
      const r = await findObjectConflicts(prodRows, ns => (ns === 'prod' ? 'prod-copy' : null), both);
      expect(r.targets).toEqual([]);
      expect(foundIn(r, 'prod-copy')).toBeUndefined();
    });
  });

  it('a restore without cluster objects checks none of them', async () => {
    const r = await findObjectConflicts(rows, ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop-restored']));
    expect(r.conflicts).toEqual([]);
    expect(api.paths.filter(p => !p.endsWith('/v1'))).toEqual(['/api/v1/namespaces/shop-restored/configmaps']);
  });
});
