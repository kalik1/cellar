import { hooksPolicyNamesAccount, imageTag, isVeleroServer, nodeAgents, parseFlags, podSecrets, serverInfo } from './server';

const deployment = {
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: 'velero', namespace: 'velero', labels: { component: 'velero', 'app.kubernetes.io/managed-by': 'Helm', 'app.kubernetes.io/instance': 'velero' } },
  spec: {
    replicas: 1,
    template: {
      spec: {
        initContainers: [{ name: 'velero-plugin-for-aws', image: 'velero/velero-plugin-for-aws:v1.15.0' }],
        containers: [
          {
            name: 'velero',
            image: 'velero/velero:v1.19.0',
            command: ['/velero'],
            args: ['server', '--uploader-type=kopia', '--features=EnableCSI', '--default-snapshot-move-data', '--default-backup-ttl', '168h', '--repo-maintenance-job-configmap=velero-repo-maintenance'],
          },
        ],
      },
    },
  },
  status: { availableReplicas: 1, readyReplicas: 1 },
};

describe('server', () => {
  it('reads flags as Go does', () => {
    expect(parseFlags(['server', '--a=b', '--c', 'd', '--default-snapshot-move-data', '--e'])).toEqual({ a: 'b', c: 'd', 'default-snapshot-move-data': true, e: true });
  });

  it('reads version, plugins, features and defaults from the Deployment', () => {
    const s = serverInfo(deployment);
    expect(s).toMatchObject({ found: true, version: 'v1.19.0', available: true, csiEnabled: true, helmRelease: 'velero', k4all: false });
    expect(s.plugins).toEqual([{ name: 'velero-plugin-for-aws', image: 'velero/velero-plugin-for-aws:v1.15.0' }]);
    expect(s.defaults).toMatchObject({ snapshotMoveData: true, volumesToFsBackup: false, backupTTLms: 168 * 3_600_000, uploaderType: 'kopia' });
    expect(s.configMaps.repoMaintenance).toBe('velero-repo-maintenance');
    expect(serverInfo(null)).toMatchObject({ found: false, csiEnabled: false, defaults: { backupTTLms: 30 * 86_400_000 } });
  });

  it("reads the server's service account, the namespace's default when the pod names none", () => {
    expect(serverInfo(deployment).account).toBe('default');
    const named = { ...deployment, spec: { ...deployment.spec, template: { spec: { ...deployment.spec.template.spec, serviceAccountName: 'backup-velero-server' } } } };
    expect(serverInfo(named).account).toBe('backup-velero-server');
    expect(serverInfo(null).account).toBeUndefined();
  });

  it("the hooks policy names only the Helm chart's account for the release velero and velero install's", () => {
    expect(hooksPolicyNamesAccount('velero-server')).toBe(true);
    expect(hooksPolicyNamesAccount('velero')).toBe(true);
    for (const a of ['backup-velero-server', 'velero-prod-server', 'default', '', undefined]) expect(hooksPolicyNamesAccount(a), String(a)).toBe(false);
  });

  it('tells a Velero server and image tags', () => {
    expect(isVeleroServer(deployment as any)).toBe(true);
    expect(isVeleroServer({ metadata: { name: 'x', labels: { component: 'velero' } }, spec: { template: { spec: { containers: [{ name: 'x', image: 'nginx' }] } } } })).toBe(false);
    expect(imageTag('registry:5000/velero/velero:v1.19.0@sha256:abc')).toBe('v1.19.0');
    expect(imageTag('velero/velero')).toBeUndefined();
  });

  it('reads the node agents', () => {
    const ds = { metadata: { name: 'node-agent' }, spec: { template: { spec: { containers: [{ name: 'node-agent', args: ['node-agent', 'server', '--node-agent-configmap=velero-node-agent'] }] } } }, status: { desiredNumberScheduled: 2, numberReady: 1 } };
    expect(nodeAgents(ds)).toMatchObject({ present: true, desired: 2, ready: 1, configMap: 'velero-node-agent' });
    expect(nodeAgents(null).present).toBe(false);
  });

  it("finds the Secrets Velero's pods use: the Helm chart's and velero install's credentials volume, env and envFrom", () => {
    const tpl = {
      spec: {
        volumes: [{ name: 'plugins', emptyDir: {} }, { name: 'cloud-credentials', secret: { secretName: 'velero' } }, { name: 'p', projected: { sources: [{ secret: { name: 'extra' } }] } }],
        containers: [{ name: 'velero', env: [{ name: 'AWS_SHARED_CREDENTIALS_FILE', value: '/credentials/cloud' }, { name: 'K', valueFrom: { secretKeyRef: { name: 'kms', key: 'k' } } }], envFrom: [{ secretRef: { name: 'env-all' } }] }],
      },
    };
    expect(podSecrets(tpl)).toEqual(['env-all', 'extra', 'kms', 'velero']);
    expect(serverInfo({ ...deployment, spec: { ...deployment.spec, template: { spec: { ...deployment.spec.template.spec, ...tpl.spec, containers: deployment.spec.template.spec.containers } } } }).secrets).toEqual(['extra', 'velero']);
    expect(serverInfo(deployment).secrets).toEqual([]);
    expect(nodeAgents({ metadata: { name: 'node-agent' }, spec: { template: tpl } }).secrets).toEqual(['env-all', 'extra', 'kms', 'velero']);
  });
});
