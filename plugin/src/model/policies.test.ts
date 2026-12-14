import { conditionsMatch, conditionWords, docProblems, firstMatch, inCapacity, parseCapacity, parsePolicies, policiesYaml, policySummary, structuredVolume } from './policies';
import { obj } from './testing';

// Cases ported from Velero v1.19.0 internal/resourcepolicies/resource_policies_test.go
// (TestLoadResourcePolicies) and volume_resources_test.go.

const cm = (data: Record<string, string>) => obj('ConfigMap', 'p', { metadata: { name: 'p', namespace: 'velero' }, data } as any);
const load = (y: string) => parsePolicies(cm({ 'policies.yaml': y }));

describe('parsePolicies (Velero 1.19 strict decoding and validation)', () => {
  it('needs exactly one data key', () => {
    expect(parsePolicies(cm({})).problems[0]).toMatch(/exactly one data key/);
    expect(parsePolicies(cm({ a: 'version: v1', b: 'version: v1' })).problems[0]).toMatch(/holds 2/);
  });

  it('refuses unknown keys, duplicated keys and wrong types', () => {
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    capacity: "0,100Gi"\n    unknown: {}\n  action:\n    type: skip\n').problems).toEqual([expect.stringMatching(/unknown/)]);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    capacity: "0,100Gi"\n    capacity: "0,100Gi"\n  action:\n    type: skip\n').problems[0]).toMatch(/Not valid YAML/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    storageClass: gp2\n  action:\n    type: skip\n').problems[0]).toMatch(/storageClass must be a list/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    csi: gp2\n  action:\n    type: skip\n').problems[0]).toMatch(/csi must be a map/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    pvcLabels: production\n  action:\n    type: skip\n').problems[0]).toMatch(/pvcLabels/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    pvcVolumeMode: [Block]\n  action:\n    type: skip\n').problems[0]).toMatch(/pvcVolumeMode/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    pvcAccessModes: ReadWriteOnce\n  action:\n    type: skip\n').problems[0]).toMatch(/pvcAccessModes/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    pvcAccessModes: [123]\n  action:\n    type: skip\n').problems[0]).toMatch(/pvcAccessModes/);
  });

  it('accepts what Velero accepts', () => {
    for (const y of [
      'version: v1\nvolumePolicies:\n  - conditions:\n      capacity: "0,100Gi"\n      csi:\n        driver: aws.efs.csi.driver\n    action:\n      type: skip\n',
      'version: v1\nvolumePolicies:\n  - conditions:\n      csi:\n        driver: aws.efs.csi.driver\n        volumeAttributes:\n          key1: value1\n    action:\n      type: skip\n',
      'version: v1\nvolumePolicies:\n  - conditions:\n      pvcLabels:\n        environment: production\n    action:\n      type: skip\n',
      'version: v1\nvolumePolicies:\n  - conditions:\n      pvcVolumeMode: Block\n      pvcAccessModes: [ReadWriteOnce]\n      pvcPhase: [Bound]\n    action:\n      type: fs-backup\n',
      'version: v1\nvolumePolicies:\n  - conditions:\n      storageClass: [ceph-rbd]\n    action:\n      type: snapshot\n      parameters:\n        snapshotClass: rbd\n        dataMover: velero-block\n',
      'version: v1\nvolumePolicies: []\nincludeExcludePolicy:\n  includedNamespaceScopedResources: [pods]\n',
    ])
      expect(load(y).problems).toEqual([]);
  });

  it('checks the version, actions and their parameters', () => {
    expect(load('version: v2\nvolumePolicies: []\n').problems[0]).toMatch(/version must be v1/);
    expect(load('version: v1\nvolumePolicies:\n- action:\n    type: delete\n').problems[0]).toMatch(/not skip, snapshot/);
    expect(load('version: v1\nvolumePolicies:\n- action:\n    type: skip\n    parameters:\n      dataMover: velero\n').problems[0]).toMatch(/only for the snapshot/);
    expect(load('version: v1\nvolumePolicies:\n- action:\n    type: snapshot\n    parameters:\n      dataMover: restic\n').problems[0]).toMatch(/restic/);
    expect(load('version: v1\nvolumePolicies:\n- action:\n    type: snapshot\n    parameters:\n      snapshotClass: ""\n').problems[0]).toMatch(/must not be empty/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    capacity: "10Gi,1Gi"\n  action:\n    type: skip\n').problems[0]).toMatch(/high bound/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    capacity: "invalid-capacity"\n  action:\n    type: skip\n').problems[0]).toMatch(/not "low,high"/);
    expect(load('version: v1\nvolumePolicies:\n- conditions:\n    csi:\n      volumeAttributes: {a: b}\n  action:\n    type: skip\n').problems[0]).toMatch(/need the driver/);
  });

  it('checks the include/exclude policy, and says the global ConfigMap ignores it', () => {
    expect(docProblems({ version: 'v1', includeExcludePolicy: { includedNamespaceScopedResources: ['*'] } }).problems[0]).toMatch(/"\*" is not allowed/);
    expect(docProblems({ version: 'v1', includeExcludePolicy: { includedClusterScopedResources: ['a'], excludedClusterScopedResources: ['a'] } }).problems[0]).toMatch(/both included and excluded/);
    expect(docProblems({ version: 'v1', includeExcludePolicy: { labelSelectorLogic: 'XOR' } }).problems[0]).toMatch(/OR or AND/);
    expect(docProblems({ version: 'v1', namespacedFilterPolicies: [] }, true).notes[0]).toMatch(/only volumePolicies apply/);
  });

  it('writes Velero keys only, the filters kept as they were', () => {
    const y = policiesYaml({ version: 'v1', volumePolicies: [{ conditions: { storageClass: ['a'], capacity: '' }, action: { type: 'skip', parameters: {} } }], namespacedFilterPolicies: [{ namespaces: ['x'] }] });
    expect(y).toBe('version: v1\nvolumePolicies:\n  - conditions:\n      storageClass:\n        - a\n    action:\n      type: skip\nnamespacedFilterPolicies:\n  - namespaces:\n      - x\n');
    expect(load(y).problems).toEqual([]);
  });
});

describe('capacity (Velero capacity.isInRange)', () => {
  const G = 2 ** 30;
  it('parses "low,high" with open ends', () => {
    expect(parseCapacity('0,100Gi')).toEqual({ low: 0, high: 100 * G });
    expect(parseCapacity('')).toEqual({ low: 0, high: 0 });
    expect(parseCapacity('10Gi')).toBeNull();
  });
  it('matches as Velero does', () => {
    expect(inCapacity({ low: 0, high: 10 * G }, 5 * G)).toBe(true);
    expect(inCapacity({ low: 0, high: 10 * G }, 50 * G)).toBe(false);
    expect(inCapacity({ low: 10 * G, high: 0 }, 50 * G)).toBe(true);
    expect(inCapacity({ low: 10 * G, high: 100 * G }, 5 * G)).toBe(false);
    expect(inCapacity({ low: 0, high: 0 }, 5 * G)).toBe(true);
  });
});

describe('matching a volume', () => {
  const pv = obj('PersistentVolume', 'pv1', { spec: { capacity: { storage: '5Gi' }, storageClassName: 'gp2', csi: { driver: 'ebs.csi.aws.com', volumeAttributes: { tier: 'fast' } } } });
  const pvc = obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'shop', labels: { app: 'db', env: 'prod' } }, spec: { volumeMode: 'Filesystem', accessModes: ['ReadWriteOnce'] }, status: { phase: 'Bound' } });
  const v = structuredVolume(pvc, pv);

  it('reads the PV and the PVC', () => {
    expect(v).toMatchObject({ capacity: 5 * 2 ** 30, storageClass: 'gp2', volumeType: 'csi', pvcPhase: 'Bound', pvcVolumeMode: 'Filesystem' });
  });

  it('every condition must hold', () => {
    expect(conditionsMatch({}, v)).toBe(true);
    expect(conditionsMatch({ capacity: '0,10Gi', storageClass: ['gp2', 'gp3'] }, v)).toBe(true);
    expect(conditionsMatch({ capacity: '10Gi,', storageClass: ['gp2'] }, v)).toBe(false);
    expect(conditionsMatch({ csi: {} }, v)).toBe(true);
    expect(conditionsMatch({ csi: { driver: 'ebs.csi.aws.com', volumeAttributes: { tier: 'fast' } } }, v)).toBe(true);
    expect(conditionsMatch({ csi: { driver: 'ebs.csi.aws.com', volumeAttributes: { tier: 'slow' } } }, v)).toBe(false);
    expect(conditionsMatch({ nfs: {} }, v)).toBe(false);
    expect(conditionsMatch({ pvcLabels: { app: 'db' } }, v)).toBe(true);
    expect(conditionsMatch({ pvcLabels: { app: 'web' } }, v)).toBe(false);
    expect(conditionsMatch({ pvcAccessModes: ['ReadWriteOnce', 'ReadOnlyMany'] }, v)).toBe(false);
    expect(conditionsMatch({ volumeTypes: ['nfs', 'csi'] }, v)).toBe(true);
    expect(conditionsMatch({ pvcPhase: ['Pending'] }, v)).toBe(false);
  });

  it('NFS by server and path', () => {
    const n = structuredVolume(pvc, obj('PersistentVolume', 'n', { spec: { capacity: { storage: '1Gi' }, nfs: { server: '10.0.0.1', path: '/export' } } }));
    expect(conditionsMatch({ nfs: {} }, n)).toBe(true);
    expect(conditionsMatch({ nfs: { server: '10.0.0.1' } }, n)).toBe(true);
    expect(conditionsMatch({ nfs: { path: '/other' } }, n)).toBe(false);
    expect(conditionsMatch({ nfs: { server: '10.0.0.2', path: '/export' } }, n)).toBe(false);
  });

  it('the first match wins, the backup policies before the global ones', () => {
    const global = { scope: 'global' as const, name: 'g', policies: [{ conditions: {}, action: { type: 'snapshot' } }] };
    const own = { scope: 'backup' as const, name: 'b', policies: [{ conditions: { storageClass: ['other'] }, action: { type: 'skip' } }, { conditions: { csi: {} }, action: { type: 'fs-backup' } }] };
    expect(firstMatch([global, own], v)).toMatchObject({ index: 1, source: { name: 'b' } });
    expect(firstMatch([global], v)).toMatchObject({ index: 0, source: { name: 'g' } });
    expect(firstMatch([], v)).toBeNull();
  });

  it('says a policy in words', () => {
    expect(conditionWords(undefined)).toBe('every volume');
    expect(conditionWords({ capacity: '0,10Gi', storageClass: ['a', 'b'] })).toBe('at most 10Gi; StorageClass a or b');
  });
});

describe('policySummary (the Velero column of the policies list)', () => {
  it('counts volume policies in words, and says when the ConfigMap holds resource filters', () => {
    expect(policySummary({ version: 'v1', volumePolicies: [{ conditions: {}, action: { type: 'skip' } }] })).toBe('1 volume policy');
    expect(policySummary({ version: 'v1', volumePolicies: [{ conditions: {}, action: { type: 'skip' } }, { conditions: {}, action: { type: 'fs-backup' } }] })).toBe('2 volume policies');
    // Back up this VM's ConfigMap: no volume policy, a namespaced filter.
    expect(policySummary({ version: 'v1', namespacedFilterPolicies: [{ namespaces: ['vms'] }] })).toBe('Resource filters only');
    expect(policySummary({ version: 'v1', volumePolicies: [{ conditions: {}, action: { type: 'skip' } }], includeExcludePolicy: { includedNamespaceScopedResources: ['pods'] } })).toBe('1 volume policy and resource filters');
    expect(policySummary({ version: 'v1', volumePolicies: [] })).toBe('No policy');
    expect(policySummary(null)).toBe('No policy');
  });
});
