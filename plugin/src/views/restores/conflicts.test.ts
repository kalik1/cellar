// What a restore finds in place: namespaced objects where the mapping puts them, and the backup's
// cluster-wide objects, which keep their names whatever the mapping (review B7).

const api = vi.hoisted(() => ({ paths: [] as string[], lists: {} as Record<string, string[]> }));
vi.mock('../../api/client', () => ({
  kget: async (path: string) => {
    api.paths.push(path);
    if (path === '/apis/apiextensions.k8s.io/v1') return { resources: [{ name: 'customresourcedefinitions', kind: 'CustomResourceDefinition', namespaced: false }] };
    if (path === '/apis/rbac.authorization.k8s.io/v1')
      return { resources: [{ name: 'clusterroles', kind: 'ClusterRole', namespaced: false }, { name: 'roles', kind: 'Role', namespaced: true }] };
    if (path === '/api/v1') return { resources: [{ name: 'configmaps', kind: 'ConfigMap', namespaced: true }, { name: 'namespaces', kind: 'Namespace', namespaced: false }, { name: 'persistentvolumes', kind: 'PersistentVolume', namespaced: false }] };
    if (path in api.lists) return { items: api.lists[path].map(name => ({ metadata: { name } })) };
    throw Object.assign(new Error('Forbidden'), { status: 403 });
  },
}));

import { findObjectConflicts } from './conflicts';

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

  it('a kind the role cannot list is said, cluster-wide', async () => {
    delete api.lists['/apis/rbac.authorization.k8s.io/v1/clusterroles'];
    const r = await findObjectConflicts(rows, () => null, new Set(), { clusterScoped: true });
    expect(r.unknown).toEqual(['ClusterRole (cluster-wide): your role cannot list them']);
  });

  it('a restore without cluster objects checks none of them', async () => {
    const r = await findObjectConflicts(rows, ns => (ns === 'shop' ? 'shop-restored' : null), new Set(['shop-restored']));
    expect(r.conflicts).toEqual([]);
    expect(api.paths.filter(p => !p.endsWith('/v1'))).toEqual(['/api/v1/namespaces/shop-restored/configmaps']);
  });
});
