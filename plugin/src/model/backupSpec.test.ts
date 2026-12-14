import { backupFromChoices, backupFromSchedule, filterStyle, getAt, prune, setAt, specProblems } from './backupSpec';
import { location, schedule } from './testing';

describe('backupFromChoices', () => {
  it('namespaces, snapshot and copy, a location, 30 days', () => {
    const b = backupFromChoices({ what: { kind: 'namespaces', namespaces: ['shop'] }, method: 'snapshot-and-copy', location: 'offsite', ttlMs: 30 * 86_400_000 }, { name: 'shop-1', namespace: 'velero' });
    expect(b).toEqual({
      apiVersion: 'velero.io/v1',
      kind: 'Backup',
      metadata: { name: 'shop-1', namespace: 'velero' },
      spec: { includedNamespaces: ['shop'], snapshotVolumes: true, snapshotMoveData: true, defaultVolumesToFsBackup: false, storageLocation: 'offsite', ttl: '720h0m0s' },
    });
  });

  it('apps by label, the whole cluster; explicit false values are kept', () => {
    const b = backupFromChoices({ what: { kind: 'labels', labels: { app: 'db' }, namespaces: [] }, method: 'skip', location: '', ttlMs: 86_400_000 }, { name: 'x', namespace: 'velero' });
    expect(b.spec).toEqual({ includedNamespaces: ['*'], labelSelector: { matchLabels: { app: 'db' } }, snapshotVolumes: false, snapshotMoveData: false, defaultVolumesToFsBackup: false, ttl: '24h0m0s' });
    expect(backupFromChoices({ what: { kind: 'cluster' }, method: 'file-copy', location: 'a', ttlMs: 3_600_000 }, { name: 'x', namespace: 'velero' }).spec?.includedNamespaces).toEqual(['*']);
  });
});

describe('backupFromSchedule', () => {
  it('is what `velero backup create --from-schedule` makes', () => {
    const s = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', ns: ['shop'] });
    s.spec!.template!.metadata = { labels: { team: 'a' } };
    s.spec!.useOwnerReferencesInBackup = true;
    const b = backupFromSchedule(s, Date.parse('2026-12-14T09:30:00Z'));
    expect(b.metadata).toEqual({
      name: 'nightly-20261214093000',
      namespace: 'velero',
      labels: { team: 'a', 'velero.io/schedule-name': 'nightly' },
      ownerReferences: [{ apiVersion: 'velero.io/v1', kind: 'Schedule', name: 'nightly', uid: 'uid-nightly', controller: true }],
    });
    expect(b.spec?.includedNamespaces).toEqual(['shop']);
  });

  it("falls back to the schedule's own labels and annotations, as Velero's builder does", () => {
    const s = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z' });
    s.metadata.labels = { team: 'b' };
    s.metadata.annotations = { 'velero.io/csi-volumesnapshot-class_rbd.csi.ceph.com': 'fast' };
    s.spec!.template!.resourcePolicy = { apiGroup: 'v1', kind: 'ConfigMap', name: 'policies' };
    const b = backupFromSchedule(s, Date.parse('2026-12-14T09:30:00Z'));
    expect(b.metadata.labels).toEqual({ team: 'b', 'velero.io/schedule-name': 'nightly' });
    expect(b.metadata.annotations).toEqual({ 'velero.io/csi-volumesnapshot-class_rbd.csi.ceph.com': 'fast' });
    expect(b.spec?.resourcePolicy).toEqual({ kind: 'configmap', name: 'policies' });
  });
});

describe('editing helpers', () => {
  it('set, get and prune', () => {
    const o = setAt({ spec: { a: 1 } }, 'spec.uploaderConfig.parallelFilesUpload', 4);
    expect(getAt(o, 'spec.uploaderConfig.parallelFilesUpload')).toBe(4);
    expect(setAt(o, 'spec.a', undefined)).toEqual({ spec: { uploaderConfig: { parallelFilesUpload: 4 } } });
    expect(prune({ a: '', b: [], c: {}, d: false, e: 0, f: { g: null } })).toEqual({ d: false, e: 0 });
  });
});

describe("Velero's validation, before Velero", () => {
  const locations = [location('default', { default: true }), location('ro', { accessMode: 'ReadOnly' }), location('down', { phase: 'Unavailable' })];

  it('refuses mixing old and scoped resource filters, and both selector kinds', () => {
    expect(filterStyle({ includeClusterResources: false })).toBe('old');
    expect(filterStyle({ includedClusterScopedResources: ['*'] })).toBe('scoped');
    expect(filterStyle({ includedResources: ['pods'], excludedNamespaceScopedResources: ['secrets'] })).toBe('mixed');
    const p = specProblems({ includedResources: ['pods'], includedClusterScopedResources: ['*'], labelSelector: {}, orLabelSelectors: [{}] }, { locations });
    expect(p.map(x => x.field)).toEqual(expect.arrayContaining(['includedResources', 'orLabelSelectors']));
  });

  it('checks durations, locations and selectors', () => {
    expect(specProblems({ ttl: '30d' }, { locations }).map(x => x.text)).toEqual([expect.stringContaining('"30d" is not a duration')]);
    expect(specProblems({ storageLocation: 'ro' }, { locations })[0].text).toMatch(/read-only/);
    expect(specProblems({ storageLocation: 'down' }, { locations })[0].text).toMatch(/unavailable/);
    expect(specProblems({ storageLocation: 'nope' }, { locations })[0].text).toMatch(/no storage location nope/);
    expect(specProblems({}, { locations: [location('x')] })[0].text).toMatch(/No default storage location/);
    expect(specProblems({ labelSelector: { matchExpressions: [{ key: 'a', operator: 'In' }] } }, { locations })[0].text).toMatch(/needs at least one value/);
    expect(specProblems({ includedNamespaces: ['a'], excludedNamespaces: ['a'] }, { locations })[0].text).toMatch(/both included and excluded/);
    expect(specProblems({ ttl: '720h' }, { locations })).toEqual([]);
  });
});
