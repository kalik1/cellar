import { backupCoverage, coverage, globRegExp, isWholeCluster, madeBefore, picksObjects, scopeWords, userSpec } from './scope';
import { backup, ns } from './testing';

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
