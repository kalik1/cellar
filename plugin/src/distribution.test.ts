import fs from 'fs';
import yaml from 'js-yaml';
import path from 'path';

// Each GitHub Release carries cellar-cluster.yaml, distribution/rbac.yaml as
// it is (.github/scripts/cluster-bundles.sh), which distributions install
// with the plugin. It must apply on any cluster, whatever namespace Velero
// runs in: cluster-wide roles only, no role binding; and the admission
// policy that keeps hooks (commands run through Velero's cluster-admin
// account) to cellar-admin, with its binding.

interface Rule {
  apiGroups: string[];
  resources: string[];
  verbs: string[];
}

interface K8sObject {
  kind: string;
  metadata: { name: string; namespace?: string; labels?: Record<string, string> };
  rules?: Rule[];
  aggregationRule?: { clusterRoleSelectors: { matchLabels: Record<string, string> }[] };
  spec?: any;
}

const root = path.resolve('..', 'distribution');
const rbac = (yaml.loadAll(fs.readFileSync(path.join(root, 'rbac.yaml'), 'utf8')) as K8sObject[]).filter(Boolean);
const roles = rbac.filter(o => o.kind === 'ClusterRole');
const role = (name: string) => roles.find(r => r.metadata.name === name);

/** The rules a role grants, its aggregated roles' included. */
function rulesOf(name: string): Rule[] {
  const r = role(name);
  if (!r) return [];
  const own = r.rules ?? [];
  const agg = (r.aggregationRule?.clusterRoleSelectors ?? []).flatMap(sel =>
    roles.filter(x => Object.entries(sel.matchLabels).every(([k, v]) => x.metadata.labels?.[k] === v)).flatMap(x => x.rules ?? [])
  );
  return [...own, ...agg];
}

/** The verbs a role grants on a resource of an API group (aggregation included). */
const verbs = (name: string, group: string, resource: string) =>
  [...new Set(rulesOf(name).filter(r => r.apiGroups.includes(group) && (r.resources.includes(resource) || r.resources.includes('*'))).flatMap(r => r.verbs))].sort();

const READ = ['get', 'list', 'watch'];
const ALL_ROLES = ['cellar-viewer', 'cellar-viewer-velero-ns', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin', 'cellar-admin-cluster'];

describe('cellar-cluster.yaml', () => {
  it('holds the roles', () => {
    expect(roles.map(o => o.metadata.name).sort()).toEqual([...ALL_ROLES].sort());
  });

  it('holds nothing namespaced and no role binding: roles, and the hooks admission policy with its binding', () => {
    const allowed = ['ClusterRole', 'ValidatingAdmissionPolicy', 'ValidatingAdmissionPolicyBinding'];
    expect(rbac.filter(o => o.metadata.namespace || !allowed.includes(o.kind)).map(o => `${o.kind}/${o.metadata.name}`)).toEqual([]);
  });

  it('uses no wildcards', () => {
    for (const r of roles) for (const rule of r.rules ?? []) expect([...rule.apiGroups, ...rule.resources, ...rule.verbs], r.metadata.name).not.toContain('*');
  });
});

describe('Secrets', () => {
  it('no role lists or watches Secrets; only cellar-admin gets one by name (a Ceph bucket claim\'s keys)', () => {
    for (const name of ALL_ROLES) expect(verbs(name, '', 'secrets').filter(v => v === 'list' || v === 'watch'), name).toEqual([]);
    expect(verbs('cellar-admin', '', 'secrets').filter(v => READ.includes(v))).toEqual(['get']);
  });

  it('cellar-admin writes Secrets blind: create, a merge patch of one key of an existing one, delete; never update (a PUT replaces the whole Secret)', () => {
    for (const name of ALL_ROLES) expect(verbs(name, '', 'secrets'), name).not.toContain('update');
    expect(verbs('cellar-admin', '', 'secrets')).toEqual(['create', 'delete', 'get', 'patch']);
  });

  it('cellar-viewer, cellar-operator and cellar-admin-cluster touch no Secret: only cellar-admin, bound in Velero\'s namespace', () => {
    for (const name of ['cellar-viewer', 'cellar-viewer-velero-ns', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, '', 'secrets'), name).toEqual([]);
  });
});

describe('ConfigMaps: read in Velero\'s namespace only (the RoleBinding of cellar-viewer-velero-ns, or cellar-admin)', () => {
  it('no cluster-wide role reads ConfigMaps', () => {
    for (const name of ['cellar-viewer', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, '', 'configmaps'), name).toEqual([]);
  });

  it('cellar-viewer-velero-ns reads ConfigMaps and nothing else', () => {
    expect(role('cellar-viewer-velero-ns')?.rules).toEqual([{ apiGroups: [''], resources: ['configmaps'], verbs: READ }]);
  });

  it('cellar-operator does not aggregate it (it is bound in one namespace, cellar-operator cluster-wide)', () => {
    const labels = role('cellar-viewer-velero-ns')?.metadata.labels ?? {};
    for (const sel of role('cellar-operator')?.aggregationRule?.clusterRoleSelectors ?? []) expect(Object.entries(sel.matchLabels).every(([k, v]) => labels[k] === v)).toBe(false);
  });

  it('cellar-admin reads the ConfigMaps it writes', () => {
    expect(verbs('cellar-admin', '', 'configmaps')).toEqual(['create', 'delete', 'get', 'list', 'patch', 'update', 'watch']);
  });
});

describe('cellar-viewer', () => {
  it('reads every Velero kind Cellar lists', () => {
    for (const k of ['backups', 'restores', 'schedules', 'backupstoragelocations', 'volumesnapshotlocations', 'deletebackuprequests', 'serverstatusrequests', 'podvolumebackups', 'podvolumerestores', 'backuprepositories', 'datauploads', 'datadownloads'])
      expect(verbs('cellar-viewer', 'velero.io', k), k).toEqual(READ);
  });

  it('reads the repository maintenance Jobs (Repositories), and writes none', () => {
    expect(verbs('cellar-viewer', 'batch', 'jobs')).toEqual(READ);
    for (const name of ALL_ROLES) expect(verbs(name, 'batch', 'jobs').filter(v => !READ.includes(v)), name).toEqual([]);
  });

  it('never reads DownloadRequests: their URL opens a backup, Secrets included', () => {
    expect(verbs('cellar-viewer', 'velero.io', 'downloadrequests')).toEqual([]);
  });

  it('gets the hooks admission policy by its name only (to say whether Kubernetes refuses hooks)', () => {
    const rule = (role('cellar-viewer')?.rules ?? []).find(r => r.resources.includes('validatingadmissionpolicies')) as Rule & { resourceNames?: string[] };
    expect(rule).toEqual({ apiGroups: ['admissionregistration.k8s.io'], resources: ['validatingadmissionpolicies'], resourceNames: ['cellar-backup-hooks'], verbs: ['get'] });
  });

  it('writes nothing but its own access reviews', () => {
    for (const rule of role('cellar-viewer')?.rules ?? []) {
      const writes = rule.verbs.filter(v => !READ.includes(v));
      if (writes.length) expect(rule.resources).toEqual(['selfsubjectaccessreviews']);
    }
  });

  it('cannot exec, read logs or patch snapshot classes', () => {
    expect(verbs('cellar-viewer', '', 'pods/exec')).toEqual([]);
    expect(verbs('cellar-viewer', '', 'pods/log')).toEqual([]);
    expect(verbs('cellar-viewer', 'snapshot.storage.k8s.io', 'volumesnapshotclasses')).toEqual(READ);
  });
});

describe('cellar-operator', () => {
  it('reads what the viewer reads (aggregation)', () => {
    expect(verbs('cellar-operator', 'velero.io', 'backups')).toEqual(expect.arrayContaining(READ));
  });

  it('backs up: creates Backups and ServerStatusRequests', () => {
    expect(verbs('cellar-operator', 'velero.io', 'backups')).toContain('create');
    expect(verbs('cellar-operator', 'velero.io', 'serverstatusrequests')).toEqual(expect.arrayContaining(['create', 'get']));
  });

  it('reads nothing a backup holds and restores nothing: those are cluster-admin-equivalent', () => {
    for (const k of ['restores', 'downloadrequests', 'deletebackuprequests']) expect(verbs('cellar-operator', 'velero.io', k).filter(v => !READ.includes(v)), k).toEqual([]);
    expect(verbs('cellar-operator', 'velero.io', 'downloadrequests')).toEqual([]);
  });

  it('manages no location, schedule or ConfigMap, and cannot exec', () => {
    for (const k of ['backupstoragelocations', 'volumesnapshotlocations', 'schedules']) expect(verbs('cellar-operator', 'velero.io', k).filter(v => !READ.includes(v)), k).toEqual([]);
    expect(verbs('cellar-operator', '', 'configmaps')).toEqual([]);
    expect(verbs('cellar-operator', '', 'pods/exec')).toEqual([]);
  });
});

describe('cellar-admin and cellar-admin-cluster', () => {
  it('cellar-admin restores, reads backup files and deletes backups', () => {
    expect(verbs('cellar-admin', 'velero.io', 'restores')).toEqual(['create', 'delete']);
    expect(verbs('cellar-admin', 'velero.io', 'downloadrequests')).toEqual(['create', 'get']);
    expect(verbs('cellar-admin', 'velero.io', 'deletebackuprequests')).toEqual(['create']);
  });

  it('only cellar-admin deletes Backup records (forgetting a deleted location\'s backups)', () => {
    expect(verbs('cellar-admin', 'velero.io', 'backups')).toEqual(['delete']);
    for (const name of ['cellar-viewer', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, 'velero.io', 'backups'), name).not.toContain('delete');
  });

  it('only cellar-admin makes Ceph bucket claims (a location in this cluster\'s object store)', () => {
    expect(verbs('cellar-admin', 'objectbucket.io', 'objectbucketclaims')).toEqual(['create', 'delete', 'get', 'list', 'watch']);
    for (const name of ['cellar-viewer', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, 'objectbucket.io', 'objectbucketclaims'), name).toEqual([]);
  });

  it('cellar-admin manages locations, schedules and the ConfigMaps Velero reads', () => {
    for (const k of ['backupstoragelocations', 'volumesnapshotlocations', 'schedules']) expect(verbs('cellar-admin', 'velero.io', k), k).toEqual(['create', 'delete', 'patch', 'update']);
    expect(verbs('cellar-admin', '', 'configmaps').filter(x => !READ.includes(x))).toEqual(['create', 'delete', 'patch', 'update']);
  });

  it('exec in the Velero pod is only in the namespaced cellar-admin', () => {
    expect(verbs('cellar-admin', '', 'pods/exec')).toEqual(['create', 'get']);
    for (const name of ['cellar-viewer', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, '', 'pods/exec'), name).toEqual([]);
  });

  it('cellar-admin holds no cluster-scoped resource (it is bound with a RoleBinding)', () => {
    const clusterScoped = ['namespaces', 'nodes', 'persistentvolumes', 'storageclasses', 'csidrivers', 'volumesnapshotclasses', 'volumesnapshotcontents'];
    for (const rule of role('cellar-admin')?.rules ?? []) expect(rule.resources.filter(r => clusterScoped.includes(r))).toEqual([]);
  });

  it('cellar-admin-cluster only patches VolumeSnapshotClasses (the Velero label)', () => {
    expect(role('cellar-admin-cluster')?.rules).toEqual([{ apiGroups: ['snapshot.storage.k8s.io'], resources: ['volumesnapshotclasses'], verbs: ['patch'] }]);
  });
});

describe('Headlamp values', () => {
  it('pin the plugin image of this version', () => {
    const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version.replace(/-.*/, '');
    for (const f of ['headlamp-values.yaml', 'k4all-headlamp-overrides.yaml']) {
      const text = fs.readFileSync(path.join(root, f), 'utf8');
      expect(text, f).toContain(`ghcr.io/kalik1/cellar-headlamp-plugin:${version}`);
      expect(text, f).toContain('/headlamp/plugins/cellar-headlamp-plugin');
    }
  });
});

describe("hooks (commands run through Velero's cluster-admin account)", () => {
  const policy = rbac.find(o => o.kind === 'ValidatingAdmissionPolicy');
  const binding = rbac.find(o => o.kind === 'ValidatingAdmissionPolicyBinding');

  it('only cellar-admin may create backuphooks.cellar.magesgate.com', () => {
    expect(verbs('cellar-admin', 'cellar.magesgate.com', 'backuphooks')).toEqual(['create']);
    for (const name of ['cellar-viewer', 'cellar-operator', 'cellar-operator-rules', 'cellar-admin-cluster']) expect(verbs(name, 'cellar.magesgate.com', 'backuphooks'), name).toEqual([]);
  });

  it('a policy checks Backups and Schedules when they are created or changed, and fails closed', () => {
    expect(policy?.metadata.name).toBe('cellar-backup-hooks');
    expect(policy?.spec.failurePolicy).toBe('Fail');
    expect(policy?.spec.matchConstraints.resourceRules).toEqual([{ apiGroups: ['velero.io'], apiVersions: ['*'], operations: ['CREATE', 'UPDATE'], resources: ['backups', 'schedules'] }]);
  });

  it('it reads spec.hooks of a Backup and spec.template.hooks of a Schedule, and lets unchanged hooks through', () => {
    const vars = Object.fromEntries((policy?.spec.variables ?? []).map((x: { name: string; expression: string }) => [x.name, x.expression]));
    expect(vars.hooks).toContain('object.?spec.?template.?hooks.?resources');
    expect(vars.hooks).toContain('object.?spec.?hooks.?resources');
    expect(vars.oldHooks).toContain('oldObject == null');
    const [rule] = policy?.spec.validations ?? [];
    expect(rule.expression).toContain('size(variables.hooks) == 0');
    // Velero's server account creates a schedule's Backups with its hooks: matched by name in the Backup's namespace, on create only.
    expect(rule.expression).toContain('variables.veleroCreatesBackup');
    expect(vars.veleroCreatesBackup).toContain("request.operation == 'CREATE' && request.resource.resource == 'backups'");
    // The account's name, in a regular expression anchored on the Backup's namespace: CEL's
    // matches() is RE2, and this pattern means the same in JavaScript.
    const m = /request\.userInfo\.username\.matches\('\^system:serviceaccount:' \+ request\.namespace \+ ':([^']+)'\)/.exec(vars.veleroCreatesBackup);
    expect(m).not.toBeNull();
    const passes = (username: string, ns = 'velero') => new RegExp(`^system:serviceaccount:${ns}:${m![1]}`).test(username);
    // velero install; the Helm chart's <fullname>-server for the releases velero (k4all), backup, velero-prod.
    for (const name of ['velero', 'velero-server', 'backup-velero-server', 'velero-prod-server']) expect(passes(`system:serviceaccount:velero:${name}`)).toBe(true);
    // No other account of that namespace, none of another namespace, and no user of that name.
    for (const name of ['ci', 'cellar-operator', 'velero-ci', 'velero-server-x', 'backups-server', 'default']) expect(passes(`system:serviceaccount:velero:${name}`)).toBe(false);
    expect(passes('system:serviceaccount:other:velero-server')).toBe(false);
    expect(passes('system:serviceaccount:velero:velero-server', 'other')).toBe(false);
    expect(passes('velero-server')).toBe(false);
    expect(passes('system:serviceaccount:velero:velero-server:x')).toBe(false);
    expect(rule.expression).toContain('variables.hooks == variables.oldHooks');
    // Namespaced: cellar-admin is bound with a RoleBinding in Velero's namespace.
    expect(rule.expression).toContain("authorizer.group('cellar.magesgate.com').resource('backuphooks').namespace(request.namespace).check('create').allowed()");
  });

  it('its binding denies', () => {
    expect(binding?.spec).toEqual({ policyName: 'cellar-backup-hooks', validationActions: ['Deny'] });
  });
});
