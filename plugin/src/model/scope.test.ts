import { backupCoverage, countsDespiteLabel, coverage, excludeLabelSince, globRegExp, isWholeCluster, madeBefore, picksObjects, recordsLabelledNamespaces, scopeWords, userSpec } from './scope';
import { backup, ns, T } from './testing';

describe('scope', () => {
  it('globs like Velero (1.18 namespace wildcards)', () => {
    expect(globRegExp('app-*').test('app-web')).toBe(true);
    expect(globRegExp('app-*').test('myapp-web')).toBe(false);
    expect(globRegExp('db-?').test('db-1')).toBe(true);
    expect(globRegExp('[ab]*').test('beta')).toBe(true);
    expect(globRegExp('a.b').test('axb')).toBe(false);
  });

  it('covers whole namespaces, parts, or nothing', () => {
    expect(coverage({ includedNamespaces: ['*'] }, 'shop')).toBe('all');
    expect(coverage({}, 'shop')).toBe('all');
    expect(coverage({ includedNamespaces: ['wiki'] }, 'shop')).toBe('none');
    expect(coverage({ includedNamespaces: ['*'], excludedNamespaces: ['sh*'] }, 'shop')).toBe('none');
    expect(coverage({ includedNamespaces: ['shop'], labelSelector: { matchLabels: { app: 'db' } } }, 'shop')).toBe('part');
    expect(coverage({ includedNamespaces: ['shop'], includedNamespaceScopedResources: ['*'] }, 'shop')).toBe('all');
    expect(coverage({ includedNamespaces: ['shop'], excludedResources: ['secrets'] }, 'shop')).toBe('part');
    // What Velero writes into every spec by itself is not a choice.
    expect(coverage({ includedNamespaces: ['shop'], excludedNamespaceScopedResources: ['volumesnapshots.snapshot.storage.k8s.io'] }, 'shop')).toBe('all');
    expect(coverage({ includedNamespaces: ['*'] }, 'shop', ns('shop', { 'velero.io/exclude-from-backup': 'true' }))).toBe('none');
  });

  it('tells the whole cluster and object picking', () => {
    expect(isWholeCluster({ includedNamespaces: ['*'] })).toBe(true);
    expect(isWholeCluster({ includedNamespaces: ['*'], excludedNamespaces: ['x'] })).toBe(false);
    expect(picksObjects({ labelSelector: { matchLabels: {} } })).toBe(false);
    expect(picksObjects({ orLabelSelectors: [{ matchLabels: { a: 'b' } }] })).toBe(true);
  });

  it('drops what Velero wrote by itself', () => {
    expect(userSpec({ excludedClusterScopedResources: ['volumesnapshotcontents.snapshot.storage.k8s.io'], excludedResources: ['secrets'] })).toEqual({ excludedResources: ['secrets'] });
  });

  it('says the scope in words', () => {
    expect(scopeWords({ includedNamespaces: ['*'] })).toBe('the whole cluster');
    expect(scopeWords({ includedNamespaces: ['shop', 'wiki'] })).toBe('namespaces shop, wiki');
    expect(scopeWords({ includedNamespaces: ['shop'], labelSelector: { matchLabels: { app: 'db' } } })).toBe('objects labelled app=db in namespace shop');
    expect(scopeWords({ excludedNamespaces: ['kube-system'] })).toBe('every namespace but kube-system');
  });
});

describe('what a backup holds of a namespace made after it', () => {
  const b = backup('nightly', { at: '2026-12-14T02:00:00Z', ns: ['shop'] });
  it('holds nothing of a namespace made after it, and all of one made before', () => {
    expect(backupCoverage(b, 'shop', { ...ns('shop'), metadata: { name: 'shop', creationTimestamp: '2026-12-14T03:00:00Z' } })).toBe('none');
    expect(backupCoverage(b, 'shop', { ...ns('shop'), metadata: { name: 'shop', creationTimestamp: '2026-12-01T00:00:00Z' } })).toBe('all');
    expect(backupCoverage(b, 'shop', ns('shop'))).toBe('all');
    expect(madeBefore(b, null)).toBe(false);
  });
});

describe('a namespace labelled now: does the server record the label in its backups?', () => {
  it('Velero 1.10.0 and newer write labelled namespaces into spec.excludedNamespaces; older ones do not; a tag that is no version is unknown', () => {
    for (const v of ['v1.19.0', '1.19.0', 'v1.10.0', 'v1.10.0-rc.1', 'v1.11.2', 'v2.0.0']) expect(recordsLabelledNamespaces(v), v).toBe(true);
    for (const v of ['v1.9.7', 'v1.9.0', 'v1.8.0', 'v0.11.0']) expect(recordsLabelledNamespaces(v), v).toBe(false);
    for (const v of [undefined, null, '', 'latest', 'main', 'sha256:0123abcd']) expect(recordsLabelledNamespaces(v), String(v)).toBeNull();
  });

  const managed = (entries: { manager: string; time: string; label: boolean }[]) => ({
    ...ns('shop', { 'velero.io/exclude-from-backup': 'true' }),
    metadata: {
      name: 'shop',
      labels: { 'velero.io/exclude-from-backup': 'true' },
      managedFields: entries.map(e => ({
        manager: e.manager,
        operation: 'Update',
        time: e.time,
        fieldsType: 'FieldsV1',
        fieldsV1: { 'f:metadata': { 'f:labels': e.label ? { '.': {}, 'f:velero.io/exclude-from-backup': {} } : { 'f:kubernetes.io/metadata.name': {} } } },
      })),
    },
  });

  it('the label\'s time: the newest managedFields entry that owns it; none without one, or without managedFields', () => {
    const o = managed([
      { manager: 'kube-apiserver', time: '2026-12-01T00:00:00Z', label: false },
      { manager: 'kubectl-label', time: '2026-12-14T08:00:00Z', label: true },
    ]);
    expect(excludeLabelSince(o)).toBe(T('2026-12-14T08:00:00Z'));
    expect(excludeLabelSince(managed([{ manager: 'kube-apiserver', time: '2026-12-01T00:00:00Z', label: false }]))).toBeNull();
    expect(excludeLabelSince(ns('shop', { 'velero.io/exclude-from-backup': 'true' }))).toBeNull();
    expect(excludeLabelSince(null)).toBeNull();
  });

  it('which backups may still count: all (by their spec) when recorded; before the label\'s time when not, or unknown; none without a time', () => {
    const before = backup('b1', { at: '2026-12-14T07:00:00Z', ns: ['shop'] });
    const after = backup('b2', { at: '2026-12-14T09:00:00Z', ns: ['shop'] });
    const since = T('2026-12-14T08:00:00Z');
    expect([before, after].map(b => countsDespiteLabel(b, { recorded: true, since: null }))).toEqual([true, true]);
    expect([before, after].map(b => countsDespiteLabel(b, null))).toEqual([true, true]);
    expect([before, after].map(b => countsDespiteLabel(b, { recorded: false, since }))).toEqual([true, false]);
    expect([before, after].map(b => countsDespiteLabel(b, { recorded: null, since }))).toEqual([true, false]);
    expect([before, after].map(b => countsDespiteLabel(b, { recorded: null, since: null }))).toEqual([false, false]);
  });
});
