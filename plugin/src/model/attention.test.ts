import { attention, AttentionInput } from './attention';
import { buildRack } from './rack';
import { serverInfo } from './server';
import { backup, location, ns, obj, schedule, T } from './testing';

const NOW = T('2026-12-14T12:00:00Z');
const server = serverInfo({
  metadata: { name: 'velero', namespace: 'velero' },
  spec: { template: { spec: { containers: [{ name: 'velero', image: 'velero/velero:v1.19.0', args: ['server', '--features=EnableCSI'] }] } } },
  status: { availableReplicas: 1 },
});

function input(o: Partial<AttentionInput> = {}): AttentionInput {
  const schedules = o.schedules ?? [];
  const backups = o.backups ?? [];
  const locations = o.locations ?? [location('default', { default: true, s3Url: 'https://s3.amazonaws.com' })];
  const rack = buildRack({ backups, schedules, namespaces: [], locations, now: NOW, window: '7d', group: 'schedule', defaultTtlMs: 30 * 86_400_000, veleroNamespace: 'velero' });
  return {
    now: NOW,
    server,
    nodeAgents: { present: true, secrets: [], desired: 2, ready: 2, flags: {} },
    backups,
    schedules,
    locations,
    rows: rack.rows,
    namespaces: [ns('shop')],
    pvcs: [],
    pvs: [],
    storageClasses: [],
    snapshotClasses: [],
    csiDrivers: [],
    snapshotApi: true,
    veleroNamespace: 'velero',
    whereOf: () => 'outside',
    ...o,
  };
}

describe('attention', () => {
  it('nothing to say on a healthy cluster', () => {
    expect(attention(input())).toEqual([]);
  });

  it('no location, an unavailable one, no default', () => {
    expect(attention(input({ locations: [] }))[0]).toMatchObject({ title: 'There is nowhere to keep backups', fix: { view: 'locations', a: 'new' } });
    const a = attention(input({ locations: [location('off', { phase: 'Unavailable' })] }));
    expect(a.map(x => x.key)).toEqual(['loc:off', 'no-default']);
  });

  it('missed runs and a failed last run, worst first, each with its fix', () => {
    const s = schedule('nightly', '0 2 * * *', { created: '2026-12-12T00:00:00Z', lastBackup: '2026-12-14T02:00:10Z' });
    const a = attention(input({ schedules: [s], backups: [backup('nightly-14', { at: '2026-12-14T02:00:10Z', schedule: 'nightly', phase: 'Failed' })] }));
    expect(a.map(x => [x.tone, x.title])).toEqual([
      ['err', 'nightly missed 2 runs'],
      ['err', 'The last run of nightly failed'],
    ]);
    expect(a[1].fix).toEqual({ label: 'See what went wrong', view: 'backups', a: 'nightly-14', b: 'problems' });
  });

  it('node agents, garbage collection, everything inside the cluster', () => {
    const b = backup('a', { at: '2026-12-14T10:00:00Z', labels: { 'velero.io/gc-failure': 'BSLReadOnly' } });
    const a = attention(input({ backups: [b], nodeAgents: { present: true, secrets: [], desired: 3, ready: 1, flags: {} }, whereOf: () => 'inside' }));
    expect(a.map(x => x.key).sort()).toEqual(['gc:a', 'inside', 'node-agents']);
  });

  it('namespaces with volumes and no schedule; drivers Velero cannot snapshot', () => {
    const pvc = obj('PersistentVolumeClaim', 'data', { metadata: { namespace: 'shop' }, spec: { volumeName: 'pv1', storageClassName: 'fast' } });
    const pv = obj('PersistentVolume', 'pv1', { spec: { csi: { driver: 'rbd.csi.ceph.com' } } });
    const a = attention(input({ pvcs: [pvc], pvs: [pv] }));
    expect(a.find(x => x.key === 'unscheduled')).toMatchObject({ title: 'Namespace shop has volumes and no schedule', fix: { view: 'schedules', a: 'new', query: { namespace: 'shop' } } });
    expect(a.find(x => x.key === 'vsc:rbd.csi.ceph.com')?.detail).toMatch(/^No snapshot class for the driver/);
  });
});
