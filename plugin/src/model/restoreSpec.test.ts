import { outcomesByNamespace, restoredItems, restoredVolumes, restoreOperations } from './restoreFiles';
import { mappingRows, mappingWords, namespacesInList, restoreFromChoices, restoreName, restoreProblems, restoresClusterObjects, restoreSource, sourceNamespaces } from './restoreSpec';
import { backup, location, T } from './testing';

const NOW = T('2026-12-14T12:00:00Z');

describe('the restore wizard builds what velero restore create would', () => {
  it('names it <backup>-<timestamp>', () => {
    expect(restoreName('wiki-snapshot-1', NOW)).toBe('wiki-snapshot-1-20261214120000');
  });

  it('writes the simple path out', () => {
    const r = restoreFromChoices({ backup: 'wiki-1', what: { kind: 'namespaces', namespaces: ['wiki'] }, mapping: { wiki: 'cellar-b-wiki', other: 'other' }, existing: 'none', volumes: true }, { name: 'r', namespace: 'velero' });
    expect(r.spec).toEqual({ backupName: 'wiki-1', includedNamespaces: ['wiki'], namespaceMapping: { wiki: 'cellar-b-wiki' }, existingResourcePolicy: 'none', restorePVs: true });
    const s = restoreFromChoices({ backup: '', schedule: 'nightly', what: { kind: 'labels', labels: { app: 'x' }, namespaces: [] }, mapping: {}, existing: 'update', volumes: false }, { name: 'r', namespace: 'velero' });
    expect(s.spec).toEqual({ scheduleName: 'nightly', labelSelector: { matchLabels: { app: 'x' } }, existingResourcePolicy: 'update', restorePVs: false });
  });
});

describe('what Velero refuses before it starts', () => {
  const backups = [backup('ok', { at: '2026-12-14T01:00:00Z', schedule: 'nightly', location: 'loc' }), backup('running', { at: '2026-12-14T11:00:00Z', phase: 'InProgress' }), backup('broken-loc', { at: '2026-12-14T01:00:00Z', location: 'gone' })];
  const ctx = { backups, locations: [location('loc'), location('gone', { phase: 'Unavailable' })] };
  const fields = (spec: object) => restoreProblems(spec, ctx).map(p => p.field);

  it('one source', () => {
    expect(fields({})).toEqual(['backupName']);
    expect(fields({ backupName: 'ok', scheduleName: 'nightly' })).toContain('backupName');
    expect(fields({ backupName: 'ok' })).toEqual([]);
    expect(fields({ scheduleName: 'nightly' })).toEqual([]);
    expect(fields({ scheduleName: 'weekly' })).toEqual(['scheduleName']);
  });

  it('a backup that is not finished, or whose location is unavailable', () => {
    expect(restoreProblems({ backupName: 'running' }, ctx)[0].text).toMatch(/InProgress/);
    expect(restoreProblems({ backupName: 'broken-loc' }, ctx)[0].text).toMatch(/unavailable/);
  });

  it('filters, selectors, policies, mapping', () => {
    expect(fields({ backupName: 'ok', includedResources: ['nodes'] })).toEqual(['includedResources']);
    expect(fields({ backupName: 'ok', includedNamespaces: ['a'], excludedNamespaces: ['a'] })).toEqual(['excludedNamespaces']);
    expect(fields({ backupName: 'ok', labelSelector: {}, orLabelSelectors: [{}] })).toEqual(['orLabelSelectors']);
    expect(fields({ backupName: 'ok', existingResourcePolicy: 'replace' })).toEqual(['existingResourcePolicy']);
    expect(fields({ backupName: 'ok', namespaceMapping: { a: 'x', b: 'x' } })).toEqual(['namespaceMapping']);
    expect(fields({ backupName: 'ok', namespaceMapping: { a: 'Not_OK' } })).toEqual(['namespaceMapping']);
  });

  it('a schedule restores its newest completed backup', () => {
    expect(restoreSource({ scheduleName: 'nightly' }, backups)?.metadata.name).toBe('ok');
  });
});

describe('the mapping', () => {
  const list = { 'apps/v1/Deployment': ['wiki/wiki', 'shop/db'], 'v1/ConfigMap': ['wiki/a', 'wiki/b'], 'v1/PersistentVolume': ['pv-1'] };
  const counts = namespacesInList(list);

  it('reads the source namespaces from the resource list, else from the spec', () => {
    expect(sourceNamespaces(null, counts)).toEqual({ names: ['wiki', 'shop'], known: true });
    expect(sourceNamespaces(backup('b', { at: '2026-12-14T01:00:00Z', ns: ['a', 'app-*'] }), null)).toEqual({ names: ['a'], known: false });
  });

  it('marks renamed, left out and existing targets', () => {
    const rows = mappingRows(['wiki', 'shop'], counts, { includedNamespaces: ['wiki'], namespaceMapping: { wiki: 'cellar-b-wiki' } }, ['shop', 'cellar-b-wiki']);
    expect(rows).toEqual([
      { source: 'shop', target: 'shop', items: 1, restored: false, renamed: false, exists: true },
      { source: 'wiki', target: 'cellar-b-wiki', items: 3, restored: true, renamed: true, exists: true },
    ]);
  });

  it('in words', () => {
    expect(mappingWords({ includedNamespaces: ['wiki'], namespaceMapping: { wiki: 'w2' } })).toBe('wiki into w2');
    expect(mappingWords({})).toBe('every namespace, in place');
    expect(mappingWords({ namespaceMapping: { wiki: 'w2' } })).toBe('wiki into w2; the rest in place');
    expect(mappingWords({ namespaceMapping: { wiki: 'w2' } }, ['wiki'])).toBe('wiki into w2');
    expect(mappingWords({}, ['wiki', 'shop'])).toBe('wiki, shop, in place');
  });
});

describe("a restore's files, either way", () => {
  // Shapes read on the dev cluster (Velero 1.19.0).
  const file = { 'apps/v1/Deployment': ['wiki/wiki(skipped)'], 'v1/PersistentVolume': ['pvc-136e(skipped)'], 'snapshot.storage.k8s.io/v1/VolumeSnapshot': ['wiki/2b55(created)'] };

  it('reads each item with its outcome', () => {
    expect(restoredItems(file)).toEqual([
      { gvk: 'apps/v1/Deployment', kind: 'Deployment', namespace: 'wiki', name: 'wiki', outcome: 'skipped' },
      { gvk: 'v1/PersistentVolume', kind: 'PersistentVolume', namespace: '', name: 'pvc-136e', outcome: 'skipped' },
      { gvk: 'snapshot.storage.k8s.io/v1/VolumeSnapshot', kind: 'VolumeSnapshot', namespace: 'wiki', name: '2b55', outcome: 'created' },
    ]);
    expect(restoredItems({ resourceList: file }).length).toBe(3);
    expect(outcomesByNamespace(restoredItems(file)).get('wiki')).toEqual({ created: 1, updated: 0, skipped: 1, failed: 0, unknown: 0 });
  });

  it('reads the volume info file', () => {
    const info = [
      { pvcName: 'data-shop-db-0', pvcNamespace: 'shop-restored', restoreMethod: 'CSISnapshot', snapshotDataMoved: true, snapshotDataMovementInfo: { dataMover: 'velero-fs', size: 873717307, phase: 'Completed' } },
      { pvcName: 'wiki-pages', pvcNamespace: 'wiki-restored', restoreMethod: 'CSISnapshot', snapshotDataMoved: false, csiSnapshotInfo: { driver: 'hostpath.csi.k8s.io', size: 1073741824 } },
      { pvcName: 'data', pvcNamespace: 'bench-fsb-r', restoreMethod: 'PodVolumeRestore', pvrInfo: { size: 1073741824, podName: 'holder', phase: 'Completed' } },
    ];
    expect(restoredVolumes(info).map(v => [v.namespace, v.pvc, v.how, v.phase ?? null])).toEqual([
      ['shop-restored', 'data-shop-db-0', 'data-mover', 'Completed'],
      ['wiki-restored', 'wiki-pages', 'snapshot', null],
      ['bench-fsb-r', 'data', 'file-copy', 'Completed'],
    ]);
  });

  it("reads describe's JSON", () => {
    const d = {
      csiSnapshotRestores: { 'shop-restored/data-shop-db-0': { dataMovement: { dataMover: 'velero-fs', size: 873717307 } }, 'wiki-restored/wiki-pages': { snapshot: { csiDriver: 'hostpath.csi.k8s.io' } } },
      podVolumeRestores: { Completed: [{ 'bench-fsb-r/holder-74c8': 'data (size: 1073741824)' }], uploaderType: 'kopia' },
      restoreItemOperations: { operations: [{ operationID: 'dd-1', resource: 'persistentvolumeclaims shop-restored/data-shop-db-0', restoreItemActionPlugin: 'velero.io/csi-pvc-restorer', phase: 'Completed', progress: { completed: 5, total: 5, units: 'Bytes' } }] },
    };
    expect(restoredVolumes(d).map(v => [v.namespace, v.pvc, v.how, v.bytes ?? null])).toEqual([
      ['shop-restored', 'data-shop-db-0', 'data-mover', 873717307],
      ['wiki-restored', 'wiki-pages', 'snapshot', null],
      ['bench-fsb-r', 'data', 'file-copy', 1073741824],
    ]);
    expect(restoredVolumes({ csiSnapshotRestores: '<none included>', podVolumeRestores: '<none included>' })).toEqual([]);
    expect(restoreOperations(d)[0]).toMatchObject({ id: 'dd-1', phase: 'Completed', done: 5, total: 5, action: 'velero.io/csi-pvc-restorer' });
    expect(restoreOperations([{ spec: { operationID: 'x', restoreItemAction: 'a', resourceIdentifier: { Resource: 'persistentvolumeclaims', Namespace: 'n', Name: 'p' } }, status: { phase: 'Completed' } }])[0].resource).toBe('persistentvolumeclaims n/p');
  });
});

describe('restoresClusterObjects (Velero 1.19, resource-filtering.md)', () => {
  it('true: all; false: none; unset: only when every namespace is restored', () => {
    expect(restoresClusterObjects({ includeClusterResources: true, includedNamespaces: ['shop'] })).toBe(true);
    expect(restoresClusterObjects({ includeClusterResources: false })).toBe(false);
    expect(restoresClusterObjects({})).toBe(true);
    expect(restoresClusterObjects({ includedNamespaces: ['*'], namespaceMapping: { shop: 'shop-copy' } })).toBe(true);
    expect(restoresClusterObjects({ includedNamespaces: ['shop'] })).toBe(false);
    expect(restoresClusterObjects({ excludedNamespaces: ['kube-system'] })).toBe(false);
  });
});
