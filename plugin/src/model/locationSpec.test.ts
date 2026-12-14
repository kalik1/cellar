import { bucketClashes, claimChoices, cleanConfig, configProblems, corsCommand, credentialsFile, credentialsSecret, defaultChange, dependents, fromBucketClaim, isBucketClass, locationProblems, newLocation } from './locationSpec';
import { backup, location } from './testing';

describe('a new S3 location, as the AWS plugin v1.15.0 needs it', () => {
  const l = newLocation({ name: 'cellar-b-test', namespace: 'velero', kind: 's3-compatible', bucket: 'velero', prefix: 'cellar-b-test', s3Url: 'http://minio.minio.svc:9000', secret: 'cellar-b-test-credentials', isFirst: false });

  it('writes path style, a region and no checksum, credentials by Secret', () => {
    expect(l.spec?.config).toEqual({ region: 'minio', s3ForcePathStyle: 'true', s3Url: 'http://minio.minio.svc:9000', checksumAlgorithm: '' });
    expect(l.spec?.credential).toEqual({ name: 'cellar-b-test-credentials', key: 'cloud' });
    expect(l.spec?.default).toBeUndefined();
    expect(locationProblems(l)).toEqual([]);
  });

  it('keeps the empty checksum (cleanConfig drops only undefined)', () => {
    expect(cleanConfig({ checksumAlgorithm: '', region: undefined })).toEqual({ checksumAlgorithm: '' });
  });

  it('the first location is the default, explicitly', () => {
    expect(newLocation({ name: 'a', namespace: 'velero', kind: 'aws', bucket: 'b', region: 'eu-west-1', secret: 's', isFirst: true }).spec).toMatchObject({ default: true, config: { region: 'eu-west-1' } });
  });

  it('refuses what the plugin or Velero refuses', () => {
    const keys = (c: Record<string, string>) => configProblems('aws', c).map(p => p.key);
    expect(keys({ s3Url: 'http://minio:9000/velero', region: 'x' })).toEqual(['s3Url']);
    expect(keys({ s3Url: 'http://minio:9000' })).toEqual(['region']);
    expect(keys({ region: 'x', bucket2: 'y' })).toEqual(['bucket2']);
    expect(keys({ region: 'x', checksumAlgorithm: 'MD5' })).toEqual(['checksumAlgorithm']);
    expect(keys({ region: 'x', s3ForcePathStyle: 'yes' })).toEqual(['s3ForcePathStyle']);
    expect(keys({ region: 'x', kmsKeyId: 'k', customerKeyEncryptionSecret: 's/k' })).toEqual(['kmsKeyId']);
    expect(configProblems('velero.io/gcp', { anything: 'x' })).toEqual([]);
    expect(locationProblems({ ...l, metadata: { name: 'Bad_Name' } }).map(p => p.field)).toEqual(['metadata.name']);
    expect(locationProblems({ ...l, spec: { ...l.spec, objectStorage: { bucket: 'v', prefix: '/x/' } } }).map(p => p.field)).toEqual(['spec.objectStorage.prefix']);
  });
});

describe('credentials', () => {
  it('in the AWS credentials file format, in a Secret Cellar never reads', () => {
    expect(credentialsFile(' AK ', ' SK ')).toBe('[default]\naws_access_key_id=AK\naws_secret_access_key=SK\n');
    const s = credentialsSecret('x', 'velero', 'file');
    expect(s.stringData).toEqual({ cloud: 'file' });
    expect(s.kind).toBe('Secret');
  });
});

describe("this cluster's Ceph object store", () => {
  it("reads the bucket's address from its claim", () => {
    expect(fromBucketClaim({ BUCKET_HOST: 'rgw.store.svc', BUCKET_PORT: '80', BUCKET_NAME: 'velero-abc', BUCKET_REGION: '' })).toEqual({ s3Url: 'http://rgw.store.svc', bucket: 'velero-abc', region: 'us-east-1' });
    expect(fromBucketClaim({ BUCKET_HOST: 'h', BUCKET_PORT: '8080', BUCKET_NAME: 'b', BUCKET_REGION: 'zg' })).toEqual({ s3Url: 'http://h:8080', bucket: 'b', region: 'zg' });
    expect(fromBucketClaim({ BUCKET_HOST: 'h', BUCKET_PORT: '443', BUCKET_NAME: 'b' })?.s3Url).toBe('https://h');
    expect(fromBucketClaim({})).toBeNull();
  });

  it("knows Rook's bucket classes", () => {
    expect(isBucketClass({ metadata: { name: 'ceph-bucket' }, provisioner: 'storage.ceph.rook.io/bucket' })).toBe(true);
    expect(isBucketClass({ metadata: { name: 'x' }, provisioner: 'rbd.csi.ceph.com' })).toBe(false);
  });
});

describe('default and delete', () => {
  const locs = [location('a', { default: true }), location('b'), location('c', { default: true })];

  it('making one the default unsets every other default first', () => {
    const d = defaultChange(locs, 'b');
    expect(d.set?.[1].spec?.default).toBe(true);
    expect(d.unset.map(([before, after]) => [before.metadata.name, after.spec?.default])).toEqual([
      ['a', false],
      ['c', false],
    ]);
  });

  it('lists what depends on a location', () => {
    const withSecret = locs.map(l => ({ ...l, spec: { ...l.spec, credential: { name: l.metadata.name === 'c' ? 'own' : 'shared', key: 'cloud' } } }));
    const d = dependents('a', { backups: [backup('x', { at: '2026-12-14T00:00:00Z', location: 'a' })], schedules: [{ metadata: { name: 's' }, spec: { template: { storageLocation: 'a' } } }], locations: withSecret, snapshotLocations: [] });
    expect(d.backups.length).toBe(1);
    expect(d.schedules.length).toBe(1);
    expect(d.secretShared).toEqual(['b']);
    expect(dependents('c', { backups: [], schedules: [], locations: withSecret, snapshotLocations: [] }).secretShared).toEqual([]);
  });

  it('the CORS rule and command, for whoever manages the bucket', () => {
    expect(corsCommand('velero', 'https://s3.example.org', 'https://headlamp.example.org')).toBe(
      `aws s3api put-bucket-cors --bucket velero --endpoint-url https://s3.example.org --cors-configuration '{"CORSRules":[{"AllowedOrigins":["https://headlamp.example.org"],"AllowedMethods":["GET"],"AllowedHeaders":["*"],"MaxAgeSeconds":3000}]}'`
    );
  });
});

describe('locations of the same bucket', () => {
  const at = (name: string, prefix?: string, bucket = 'velero', s3Url = 'http://minio.minio.svc:9000') =>
    newLocation({ name, namespace: 'velero', kind: 's3-compatible', bucket, prefix, s3Url, secret: 's', isFirst: false });
  const root = at('minio-local');

  it('a prefix in a bucket another location uses at its root breaks that one (seen on the dev cluster)', () => {
    expect(bucketClashes(at('test', 'cellar-b-loc2'), [root])[0]).toMatch(/turns minio-local Unavailable/);
    expect(locationProblems(at('test', 'cellar-b-loc2'), [], [root]).map(p => p.field)).toEqual(['spec.objectStorage.prefix']);
  });

  it('the root of a bucket where another location has a prefix breaks this one', () => {
    expect(bucketClashes(at('new-root'), [at('other', 'x')])[0]).toMatch(/turns this location Unavailable/);
  });

  it('the same prefix twice, nested prefixes, and what is fine', () => {
    expect(bucketClashes(at('a', 'p'), [at('b', 'p')])[0]).toMatch(/same bucket and prefix/);
    expect(bucketClashes(at('a', 'p/q'), [at('b', 'p')])[0]).toMatch(/folder q/);
    expect(bucketClashes(at('a', 'p1'), [at('b', 'p2')])).toEqual([]);
    expect(bucketClashes(at('a', 'p'), [at('b', undefined, 'other-bucket')])).toEqual([]);
    expect(bucketClashes(at('a', 'p'), [at('b', undefined, 'velero', 'https://s3.elsewhere.org')])).toEqual([]);
  });
});

describe('claimChoices (Use an existing bucket claim)', () => {
  const claim = (name: string, sc: string, phase?: string) =>
    ({ apiVersion: 'objectbucket.io/v1alpha1', kind: 'ObjectBucketClaim', metadata: { name, namespace: 'velero' }, spec: { storageClassName: sc }, status: phase ? { phase } : undefined } as any);
  it("lists the claims of Rook's bucket classes, by name, with their phase and class", () => {
    const out = claimChoices([claim('z-bucket', 'rook-bucket', 'Bound'), claim('other', 'nfs-buckets', 'Bound'), claim('a-bucket', 'rook-bucket')], ['rook-bucket']);
    expect(out).toEqual([
      { value: 'a-bucket', label: 'a-bucket (not bound yet, rook-bucket)', storageClass: 'rook-bucket' },
      { value: 'z-bucket', label: 'z-bucket (Bound, rook-bucket)', storageClass: 'rook-bucket' },
    ]);
  });
});
