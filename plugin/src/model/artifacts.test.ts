import {
  browserBlock,
  byNamespace,
  execArgs,
  execBlock,
  fetchFailure,
  KINDS,
  parseLogLine,
  problemCount,
  resourceListOf,
  resourceRows,
  resultsOf,
  stripAnsi,
  transportOrder,
  volumesFromDescribe,
  volumesFromInfos,
} from './artifacts';
import { location } from './testing';

// Shapes from the dev cluster (Velero 1.19.0, ai/velero/devlab out/t0 and `describe -o json`).

describe('kinds', () => {
  it('covers the 14 DownloadRequest kinds; only the contents are not gzip', () => {
    expect(Object.keys(KINDS)).toHaveLength(14);
    expect(Object.entries(KINDS).filter(([, k]) => !k.gzip).map(([n]) => n)).toEqual(['BackupContents']);
  });

  it('maps kinds to the CLI, or says it cannot', () => {
    expect(execArgs('BackupLog', 'b')).toEqual(['backup', 'logs', 'b']);
    expect(execArgs('RestoreResults', 'r')?.slice(0, 3)).toEqual(['restore', 'describe', 'r']);
    // A restore's describe carries its volumes and item operations too (unlike a backup's).
    expect(execArgs('RestoreVolumeInfo', 'r')?.slice(0, 3)).toEqual(['restore', 'describe', 'r']);
    expect(execArgs('RestoreItemOperations', 'r')?.slice(0, 3)).toEqual(['restore', 'describe', 'r']);
    expect(execArgs('BackupItemOperations', 'b')).toBeNull();
    expect(execArgs('BackupContents', 'b')).toBeNull();
  });
});

describe('which way to read', () => {
  const inCluster = location('minio-local', { s3Url: 'http://minio.minio.svc:9000' });
  const pub = { ...location('minio-offsite', { s3Url: 'http://minio.minio.svc:9000' }) };
  pub.spec!.config!.publicUrl = 'http://127.0.0.1:9471';
  const aws = location('aws');

  it('an address only the cluster knows: the browser cannot, exec first', () => {
    expect(browserBlock(inCluster, 'http:')).toMatch(/known only inside the cluster.*publicUrl/);
    expect(transportOrder(inCluster, { download: true, exec: true }, 'http:')).toEqual(['exec', 'download']);
  });

  it("a public address only this computer reaches: download first, the pod cannot", () => {
    expect(browserBlock(pub, 'http:')).toBeNull();
    expect(execBlock(pub)).toMatch(/not the server pod's/);
    expect(transportOrder(pub, { download: true, exec: true }, 'http:')).toEqual(['download', 'exec']);
  });

  it('mixed content is refused by the browser', () => {
    const l = location('lan', { s3Url: 'http://nas.lan:9000' });
    expect(browserBlock(l, 'https:')).toMatch(/https/);
    expect(browserBlock(l, 'http:')).toBeNull();
  });

  it('a cloud store has its own https address; roles decide what is left', () => {
    expect(transportOrder(aws, { download: true, exec: false }, 'https:')).toEqual(['download']);
    expect(transportOrder(aws, { download: false, exec: false }, 'https:')).toEqual([]);
    expect(fetchFailure('https://s3.example.com/x?sig=1')).toMatch(/s3\.example\.com.*CORS/);
  });
});

describe('what the files say', () => {
  it('reads the results file and describe JSON alike', () => {
    const file = resultsOf({ errors: {}, warnings: { namespaces: { wiki: ['could not restore, PersistentVolumeClaim:wiki-pages already exists.'] } } });
    expect(file.warnings.namespaces.wiki).toEqual(['could not restore, PersistentVolumeClaim:wiki-pages already exists.']);
    const desc = resultsOf({
      errors: { cluster: [], namespace: [], velero: [' message: /Error executing hook error: /command terminated with exit code 1'] },
      warnings: { cluster: [' resource: /serviceaccounts name: /runner message: /Additional item was not found'], namespace: { files: ['x'] }, velero: [] },
    });
    expect(desc.errors.velero).toEqual(['Error executing hook error: command terminated with exit code 1']);
    expect(desc.warnings.cluster).toEqual(['resource: serviceaccounts, name: runner: Additional item was not found']);
    expect(problemCount(desc.warnings)).toBe(2);
  });

  it('reads the resource list and counts by namespace', () => {
    const list = resourceListOf({ status: { resourceList: { 'apps/v1/Deployment': ['wiki/wiki'], 'v1/Namespace': ['wiki'], 'v1/PersistentVolume': ['pv-1'] } } });
    const rows = resourceRows(list);
    expect(rows).toContainEqual({ gvk: 'apps/v1/Deployment', kind: 'Deployment', namespace: 'wiki', name: 'wiki' });
    expect(rows).toContainEqual({ gvk: 'v1/PersistentVolume', kind: 'PersistentVolume', namespace: '', name: 'pv-1' });
    expect(byNamespace(rows)).toEqual([
      { namespace: '', count: 2 },
      { namespace: 'wiki', count: 1 },
    ]);
  });

  it('reads volumes from describe and from the volume details file', () => {
    expect(
      volumesFromDescribe({
        status: {
          backupVolumes: {
            csiSnapshots: { 'shop/data-shop-db-0': { dataMovement: { result: 'succeeded', size: 873717307, dataMover: 'velero-fs' } } },
            nativeSnapshots: '<none included>',
            podVolumeBackups: '<none included>',
          },
        },
      })
    ).toEqual([{ namespace: 'shop', pvc: 'data-shop-db-0', how: 'snapshot-and-copy', result: 'succeeded', bytes: 873717307, detail: 'velero-fs' }]);
    expect(volumesFromInfos([{ pvcName: 'pages', pvcNamespace: 'wiki', backupMethod: 'CSISnapshot', snapshotDataMoved: false, result: 'succeeded', csiSnapshotInfo: { size: 1024, snapshotHandle: 'h1' } }])).toEqual([
      { namespace: 'wiki', pvc: 'pages', how: 'snapshot', result: 'succeeded', bytes: 1024, detail: 'snapshot h1' },
    ]);
  });
});

describe('logs', () => {
  it('parses logrus lines', () => {
    const l = parseLogLine('time="2026-12-14T01:08:46Z" level=info msg="Setting up backup temp file" backup=velero/wiki-snapshot-1 logSource="pkg/controller/backup_controller.go:893"');
    expect(l).toMatchObject({ time: '2026-12-14T01:08:46Z', level: 'info', msg: 'Setting up backup temp file', fields: { backup: 'velero/wiki-snapshot-1' } });
    expect(parseLogLine('plain text').msg).toBe('plain text');
    expect(stripAnsi('Phase:  \u001b[32mCompleted\u001b[0m')).toBe('Phase:  Completed');
  });
});
