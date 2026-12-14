import { addedLocationPlace, backupDurability, hostOf, locationPlace, volumeCounts } from './durability';
import { backup, location, obj } from './testing';

const net = {
  services: [obj('Service', 'minio', { metadata: { name: 'minio', namespace: 'minio' }, spec: { clusterIP: '10.96.4.7' } })],
  ingresses: [obj('Ingress', 's3-store', { metadata: { name: 's3-store', namespace: 'rook-ceph' }, spec: { rules: [{ host: 's3.192-168-1-10.nip.io' }, { host: '*.lab.example' }] } })],
  nodes: [obj('Node', 'node1', { status: { addresses: [{ type: 'InternalIP', address: '192.168.1.10' }] } })],
};

describe('addedLocationPlace', () => {
  it("a bucket of this cluster's Ceph object store is inside before its claim gives the address", () => {
    expect(addedLocationPlace('ceph', location('x', { provider: 'aws' }), net, 'velero')).toEqual({ where: 'inside', reason: "a bucket of this cluster's Ceph object store" });
  });

  it('once the claim gives the address, or for another store, it is where the address says', () => {
    expect(addedLocationPlace('ceph', location('x', { s3Url: 'http://minio.minio.svc:9000' }), net, 'velero').reason).toBe('the Service minio/minio of this cluster');
    expect(addedLocationPlace('aws', location('x', { provider: 'aws' }), net, 'velero').where).toBe('outside');
  });
});

describe('locationPlace', () => {
  const where = (s3Url?: string, provider = 'aws') => locationPlace(location('x', { s3Url, provider }), net, 'velero').where;

  it('a Service name or address of this cluster is inside', () => {
    expect(where('http://minio.minio.svc:9000')).toBe('inside');
    expect(where('http://minio.minio.svc.cluster.local:9000')).toBe('inside');
    expect(where('http://minio.minio:9000')).toBe('inside');
    expect(where('http://minio:9000')).toBe('inside');
    expect(where('http://10.96.4.7:9000')).toBe('inside');
    expect(locationPlace(location('x', { s3Url: 'http://minio.minio.svc:9000' }), net, 'velero').reason).toBe('the Service minio/minio of this cluster');
  });

  it("a host this cluster's Ingress or node serves is inside", () => {
    expect(where('https://s3.192-168-1-10.nip.io')).toBe('inside');
    expect(where('https://store.lab.example')).toBe('inside');
    expect(where('http://192.168.1.10:30971')).toBe('inside');
  });

  it('a public cloud is outside; no endpoint with a cloud provider too', () => {
    expect(where('https://s3.eu-west-1.amazonaws.com')).toBe('outside');
    expect(where(undefined, 'aws')).toBe('outside');
    expect(where(undefined, 'velero.io/gcp')).toBe('outside');
  });

  it('anything else is "cannot tell", never outside', () => {
    expect(where('https://nas.home.lan:9000')).toBe('unknown');
    expect(where('http://192.168.5.40:9000')).toBe('unknown');
    expect(where(undefined, 'acme')).toBe('unknown');
  });

  it("an administrator's annotation decides", () => {
    expect(locationPlace(location('x', { s3Url: 'https://nas.home.lan', annotations: { 'cellar.magesgate.com/location': 'outside' } }), net, 'velero').where).toBe('outside');
  });

  it('hostOf reads endpoints with or without a scheme', () => {
    expect(hostOf('http://MinIO.minio.svc:9000/bucket')).toBe('minio.minio.svc');
    expect(hostOf('s3.local:9000')).toBe('s3.local');
    expect(hostOf(undefined)).toBeUndefined();
  });
});

describe('volumeCounts and backupDurability', () => {
  const b = backup('shop-1', { at: '2026-12-14T02:00:00Z', spec: { snapshotMoveData: true } });
  const lbl = { metadata: { labels: { 'velero.io/backup-name': 'shop-1' } } };
  const du = obj('DataUpload', 'du1', lbl);
  const pvb = obj('PodVolumeBackup', 'pvb1', lbl);

  it('counts the transfers labelled with the backup, and kept snapshots from its status', () => {
    expect(volumeCounts(b, { dataUploads: [du], podVolumeBackups: [pvb] })).toEqual({ copied: 1, files: 1, snapshots: 0, native: 0, estimated: false });
    // Velero deletes the backup's VolumeSnapshotContents once taken: the status counts them.
    const snap = backup('shop-1', { at: '2026-12-14T02:00:00Z', spec: { snapshotMoveData: false } });
    snap.status!.csiVolumeSnapshotsCompleted = 1;
    expect(volumeCounts(snap, { dataUploads: [], podVolumeBackups: [] }).snapshots).toBe(1);
  });

  it('estimates from the status when the lists are not readable', () => {
    const s = { ...b, status: { ...b.status, csiVolumeSnapshotsCompleted: 2 } };
    expect(volumeCounts(s, { dataUploads: null, podVolumeBackups: null })).toMatchObject({ copied: 2, snapshots: 0, estimated: true });
    // Velero 1.19 writes no CSI snapshot counts for a backup with data movement: one item operation per volume moved.
    const v119 = { ...b, status: { ...b.status, backupItemOperationsAttempted: 1, backupItemOperationsCompleted: 1 } };
    expect(volumeCounts(v119, { dataUploads: null, podVolumeBackups: null })).toMatchObject({ copied: 1, snapshots: 0, estimated: true });
  });

  it('a backup listed from its location (no DataUpload in this cluster) still holds its moved volumes', () => {
    // Velero's backup sync brings back the Backup and its PodVolumeBackups, not its DataUploads
    // (a forgotten backup listed again, or another cluster's backups after a disaster).
    const synced = { ...b, status: { ...b.status, backupItemOperationsAttempted: 1, backupItemOperationsCompleted: 1 } };
    expect(volumeCounts(synced, { dataUploads: [], podVolumeBackups: [] })).toEqual({ copied: 1, files: 0, snapshots: 0, native: 0, estimated: true });
    // With its DataUploads, they count, exactly.
    expect(volumeCounts(synced, { dataUploads: [du], podVolumeBackups: [] })).toEqual({ copied: 1, files: 0, snapshots: 0, native: 0, estimated: false });
    // A backup with data movement and no volume has no item operation: nothing copied.
    expect(volumeCounts(b, { dataUploads: [], podVolumeBackups: [] })).toEqual({ copied: 0, files: 0, snapshots: 0, native: 0, estimated: false });
  });

  const out = locationPlace(location('aws'), net, 'velero');
  const inside = locationPlace(location('m', { s3Url: 'http://minio.minio.svc:9000' }), net, 'velero');

  it('copied out of the cluster survives', () => {
    expect(backupDurability(b, out, { copied: 2, files: 0, snapshots: 0, native: 0, estimated: false })).toMatchObject({ durability: 'survives', headline: 'Copied out of the cluster' });
  });

  it('snapshots stay inside, whatever the location', () => {
    const d = backupDurability(b, out, { copied: 0, files: 0, snapshots: 2, native: 0, estimated: false });
    expect(d).toMatchObject({ durability: 'partial', headline: 'Snapshots inside this cluster only' });
    expect(d.sentence).toMatch(/2 volumes are snapshots in the cluster's storage only/);
  });

  it('a refused, failed or running backup claims no place', () => {
    const none = { copied: 0, files: 0, snapshots: 0, native: 0, estimated: false };
    expect(backupDurability(backup('x', { at: '2026-12-14T02:00:00Z', phase: 'FailedValidation' }), inside, none)).toMatchObject({ durability: 'nothing', headline: 'Nothing was saved' });
    expect(backupDurability(backup('x', { at: '2026-12-14T02:00:00Z', phase: 'Failed' }), inside, none).durability).toBe('nothing');
    expect(backupDurability(backup('x', { at: '2026-12-14T02:00:00Z', phase: 'InProgress' }), out, none)).toMatchObject({ durability: 'pending', headline: 'Not finished yet' });
  });

  it('a location inside the cluster protects from mistakes only', () => {
    const d = backupDurability(b, inside, { copied: 1, files: 0, snapshots: 0, native: 0, estimated: false });
    expect(d.durability).toBe('inside');
    expect(d.sentence).toMatch(/protects from mistakes, not from losing the cluster/);
  });
});
