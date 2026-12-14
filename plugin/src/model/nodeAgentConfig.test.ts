import { concurrencyFor, nodeAgentJson, parseNodeAgentConfig, prepareQueueOf, selectorMatches, selectorWords } from './nodeAgentConfig';
import { effectiveJobConfig, entriesData, parseMaintenance, parseRepoSettings, repoKey } from './repoConfig';
import { obj } from './testing';

const cm = (data?: Record<string, string>) => obj('ConfigMap', 'c', { metadata: { name: 'c', namespace: 'velero' }, data } as any);

// The complete example of Velero's node-agent-configmap doc (v1.19), with the
// cache key the code reads (residentThresholdInMB).
const DOC_EXAMPLE = {
  loadConcurrency: { globalConfig: 2, prepareQueueLength: 15, perNodeConfig: [{ nodeSelector: { matchLabels: { 'kubernetes.io/hostname': 'node1' } }, number: 3 }] },
  loadAffinity: [{ nodeSelector: { matchLabels: { 'node-type': 'backup' } } }, { nodeSelector: { matchLabels: { environment: 'staging' } }, storageClass: 'fast-ssd' }],
  podResources: { cpuRequest: '500m', cpuLimit: '1000m', memoryRequest: '1Gi', memoryLimit: '2Gi', ephemeralStorageRequest: '5Gi', ephemeralStorageLimit: '10Gi' },
  priorityClassName: 'backup-priority',
  backupPVC: { 'fast-storage': { storageClass: 'backup-optimized-class', readOnly: true, spcNoRelabeling: true }, 'slow-storage': { storageClass: 'backup-storage-2' } },
  restorePVC: { ignoreDelayBinding: true },
  privilegedFsBackup: true,
  cachePVC: { residentThresholdInMB: 1024, storageClass: 'cache-optimized-storage' },
  podLabels: {},
  podAnnotations: {},
  tolerations: [{ key: 'dedicated', operator: 'Equal', value: 'backup', effect: 'NoSchedule' }],
};

describe('node agent ConfigMap (pkg/nodeagent GetConfigs at v1.19.0)', () => {
  it('reads the documented example without problems', () => {
    const p = parseNodeAgentConfig(cm({ 'node-agent-config.json': JSON.stringify(DOC_EXAMPLE) }));
    expect(p.problems).toEqual([]);
    expect(p.notes).toEqual([]);
    expect(p.value?.loadConcurrency?.globalConfig).toBe(2);
  });

  it('what stops the node agent: no data, two keys, bad JSON, wrong types', () => {
    expect(parseNodeAgentConfig(cm()).problems[0]).toMatch(/no data/);
    expect(parseNodeAgentConfig(cm({ a: '{}', b: '{}' })).problems[0]).toMatch(/More than one/);
    expect(parseNodeAgentConfig(cm({ a: '{' })).problems[0]).toMatch(/Not valid JSON/);
    expect(parseNodeAgentConfig(cm({ a: '{"loadConcurrency":{"globalConfig":"2"}}' })).problems).toEqual(['loadConcurrency.globalConfig: must be a whole number']);
    expect(parseNodeAgentConfig(cm({ a: '{"privilegedFsBackup":"true"}' })).problems).toEqual(['privilegedFsBackup: must be true or false']);
    expect(parseNodeAgentConfig(cm({ a: '{"backupPVC":{"x":{"readOnly":1}}}' })).problems).toEqual(['backupPVC.x.readOnly: must be true or false']);
    expect(parseNodeAgentConfig(cm({ a: '{"podResources":{"cpuRequest":"lots"}}' })).problems[0]).toMatch(/not a quantity/);
    // Go matches keys case-insensitively: a wrong type under another case stops the node agent too.
    expect(parseNodeAgentConfig(cm({ a: '{"PrivilegedFsBackup":"yes"}' })).problems).toEqual(['PrivilegedFsBackup: must be true or false']);
  });

  it('notes what Velero ignores or replaces', () => {
    const notes = parseNodeAgentConfig(
      cm({ a: JSON.stringify({ cachePVC: { thresholdInGB: 1 }, loadConcurrency: { globalConfig: 0 }, backupPVC: { x: { spcNoRelabeling: true }, y: { readOnly: true, readWriteOncePod: true } } }) })
    ).notes;
    expect(notes).toEqual(
      expect.arrayContaining([
        'cachePVC.thresholdInGB: not a key Velero 1.19 reads, ignored',
        'loadConcurrency.globalConfig 0 is not positive: the node agent uses 1',
        'backupPVC.x: spcNoRelabeling applies only with readOnly, ignored',
        'backupPVC.y: readWriteOncePod is ignored with readOnly',
      ])
    );
  });

  it('concurrency per node and the prepare queue', () => {
    expect(concurrencyFor(null, {})).toBe(1);
    expect(concurrencyFor(DOC_EXAMPLE as any, { 'kubernetes.io/hostname': 'node1' })).toBe(3);
    expect(concurrencyFor(DOC_EXAMPLE as any, { 'kubernetes.io/hostname': 'node2' })).toBe(2);
    expect(prepareQueueOf(null)).toBe(5);
    expect(prepareQueueOf(DOC_EXAMPLE as any)).toBe(15);
  });

  it('selectors', () => {
    expect(selectorMatches({ matchExpressions: [{ key: 'disk', operator: 'In', values: ['ssd'] }] }, { disk: 'ssd' })).toBe(true);
    expect(selectorMatches({ matchExpressions: [{ key: 'disk', operator: 'DoesNotExist' }] }, { disk: 'ssd' })).toBe(false);
    expect(selectorWords({ matchLabels: { a: 'b' }, matchExpressions: [{ key: 'c', operator: 'Exists' }] })).toBe('a=b, c set');
  });

  it('writes JSON in Velero order without empty values', () => {
    expect(nodeAgentJson({ privilegedFsBackup: true, loadConcurrency: { globalConfig: 2 }, podLabels: {} })).toBe('{\n  "loadConcurrency": {\n    "globalConfig": 2\n  },\n  "privilegedFsBackup": true\n}');
    expect(JSON.parse(nodeAgentJson({ backupPVC: { fast: {} }, podResources: { cpuRequest: undefined } }))).toEqual({ backupPVC: { fast: {} } });
  });
});

describe('repository maintenance ConfigMap (getJobConfig at v1.19.0)', () => {
  const repo = obj('BackupRepository', 'shop-minio-local-kopia', { spec: { volumeNamespace: 'shop', backupStorageLocation: 'minio-local', repositoryType: 'kopia' } });

  it('keys a repository by namespace, location and type', () => {
    expect(repoKey(repo)).toBe('shop-minio-local-kopia');
  });

  it('merges: the repository first for resources, affinity and kept jobs; global only for the rest', () => {
    const p = parseMaintenance(
      cm({
        global: JSON.stringify({ keepLatestMaintenanceJobs: 3, priorityClassName: 'low', podResources: { cpuRequest: '100m' } }),
        'shop-minio-local-kopia': JSON.stringify({ keepLatestMaintenanceJobs: 5, priorityClassName: 'ignored' }),
      })
    );
    expect(p.problems).toEqual([]);
    expect(p.notes).toEqual(['shop-minio-local-kopia.priorityClassName: read from "global" only, ignored here']);
    const e = effectiveJobConfig(p.entries, repo);
    expect(e).toMatchObject({ keepLatestMaintenanceJobs: 5, priorityClassName: 'low', podResources: { cpuRequest: '100m' } });
    expect(e.from).toMatchObject({ keepLatestMaintenanceJobs: 'repository', priorityClassName: 'global', podResources: 'global' });
    expect(effectiveJobConfig({}, repo)).toMatchObject({ keepLatestMaintenanceJobs: 3, from: { keepLatestMaintenanceJobs: 'default' } });
  });

  it('what stops the server: no data, bad JSON, wrong types', () => {
    expect(parseMaintenance(cm()).problems[0]).toMatch(/no data/);
    expect(parseMaintenance(cm({ global: '{x' })).problems[0]).toMatch(/global: not valid JSON/);
    expect(parseMaintenance(cm({ global: '{"keepLatestMaintenanceJobs":"3"}' })).problems).toEqual(['global.keepLatestMaintenanceJobs: must be a whole number']);
  });
});

describe('backup repository ConfigMap', () => {
  it('keeps cacheLimitMB and fullMaintenanceInterval, per repository type', () => {
    const p = parseRepoSettings(cm({ kopia: '{"cacheLimitMB": 2048, "fullMaintenanceInterval": "fastGC", "x": 1}', restic: '{}' }));
    expect(p.problems).toEqual([]);
    expect(p.notes).toEqual(['kopia.x: Velero keeps only cacheLimitMB and fullMaintenanceInterval, ignored', 'restic: Velero 1.19 creates only kopia repositories, this key is never read']);
    expect(parseRepoSettings(cm({ kopia: '{"fullMaintenanceInterval": "weekly"}' })).problems[0]).toMatch(/fail to initialise/);
    expect(parseRepoSettings(cm({ kopia: '[]' })).problems[0]).toMatch(/JSON object/);
  });

  it('writes one JSON object per key', () => {
    expect(entriesData({ kopia: { cacheLimitMB: 100, fullMaintenanceInterval: undefined } })).toEqual({ kopia: '{\n  "cacheLimitMB": 100\n}' });
  });
});
