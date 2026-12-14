import { axisTicks, buildRack, clusterMarks, RackInput, RackMark } from './rack';
import { backup, location, ns, schedule, T } from './testing';

const NOW = T('2026-12-14T12:00:00Z');
const DAY = 86_400_000;

const base = (o: Partial<RackInput> = {}): RackInput => ({
  backups: [],
  schedules: [],
  namespaces: [ns('shop'), ns('wiki'), ns('velero'), ns('kube-public')],
  locations: [location('default', { s3Url: 'https://s3.eu-west-1.amazonaws.com', default: true })],
  now: NOW,
  window: '7d',
  group: 'schedule',
  defaultTtlMs: 30 * DAY,
  veleroNamespace: 'velero',
  ...o,
});

const nightly = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-14T02:00:20Z', ns: ['shop'] });
const backups = [
  backup('nightly-12', { at: '2026-12-12T02:00:20Z', schedule: 'nightly', ns: ['shop'] }),
  backup('nightly-14', { at: '2026-12-14T02:00:20Z', schedule: 'nightly', ns: ['shop'] }),
  backup('mine', { at: '2026-12-14T09:00:00Z', ns: ['wiki'], phase: 'PartiallyFailed' }),
  backup('old', { at: '2026-11-01T00:00:00Z', ns: ['wiki'] }),
];

describe('buildRack by schedule', () => {
  const rack = buildRack(base({ backups, schedules: [nightly] }));

  it('has the axis: the window before now, a little after', () => {
    expect(rack.from).toBe(NOW - 7 * DAY);
    expect(rack.to).toBe(NOW + DAY);
  });

  it('lays a row per schedule and one for backups by hand', () => {
    expect(rack.rows.map(r => r.label)).toEqual(['nightly', 'By hand']);
  });

  it('marks kept backups, missed runs and next runs', () => {
    const r = rack.rows[0];
    const kinds = r.marks.map(m => `${m.kind}:${new Date(m.t).toISOString().slice(5, 13)}`);
    expect(kinds).toEqual(
      expect.arrayContaining(['backup:12-12T02', 'backup:12-14T02', 'missed:12-13T02', 'missed:12-11T02', 'missed:12-10T02', 'next:12-15T02'])
    );
    expect(r.missed).toBe(5);
    expect(r.tone).toBe('err');
    expect(r.state).toBe('5 missed runs');
    expect(r.detail).toBe('every day at 02:00 (UTC)');
  });

  it('puts backups made by hand on their own row, window only', () => {
    expect(rack.rows[1].marks.map(m => m.backup?.metadata.name)).toEqual(['mine']);
    expect(rack.rows[1].tone).toBe('warn');
  });

  it('says the verdict in sentences', () => {
    expect(rack.verdict.sentences[0]).toBe('All 2 namespaces have a recovery point from the last 24 hours.');
    expect(rack.verdict.sentences).toContain('nightly missed 5 runs in the last 7 days.');
    expect(rack.verdict.tone).toBe('err');
    expect(rack.verdict.namespaces).toBe(2);
  });
});

describe('buildRack by namespace', () => {
  it('lays a row per namespace with the backups that cover it and the next runs', () => {
    const rack = buildRack(base({ backups, schedules: [nightly], group: 'namespace' }));
    expect(rack.rows.map(r => r.label)).toEqual(['shop', 'wiki']);
    const shop = rack.rows[0];
    expect(shop.marks.filter(m => m.kind === 'backup').map(m => m.backup?.metadata.name)).toEqual(['nightly-12', 'nightly-14']);
    expect(shop.marks.some(m => m.kind === 'next')).toBe(true);
    expect(shop.detail).toBe('in nightly');
    expect(rack.rows[1].detail).toBe('in no schedule');
  });

  it('leaves out the backups made before a namespace existed (made again under an old name)', () => {
    const reborn = { ...ns('wiki'), metadata: { name: 'wiki', creationTimestamp: '2026-12-14T10:00:00Z' } };
    const rack = buildRack(base({ backups, schedules: [nightly], group: 'namespace', namespaces: [ns('shop'), reborn, ns('velero')] }));
    const wiki = rack.rows.find(r => r.label === 'wiki')!;
    expect(wiki.marks.filter(m => m.kind === 'backup')).toEqual([]);
    expect(wiki.state).toBe('no recovery point');
    expect(rack.verdict.sentences[0]).toBe('1 of 2 namespaces have a recovery point from the last 24 hours.');
  });
});

describe('verdict', () => {
  it('says when nothing is backed up', () => {
    expect(buildRack(base()).verdict.sentences).toEqual(['Nothing is backed up yet.']);
    expect(buildRack(base({ locations: [] })).verdict.sentences[0]).toMatch(/no place to keep backups/);
  });

  it('says when every recovery point is inside the cluster', () => {
    const rack = buildRack(base({ backups: [backup('a', { at: '2026-12-14T10:00:00Z' })], whereOf: () => 'inside' }));
    expect(rack.verdict.sentences.join(' ')).toMatch(/inside this cluster: it protects from mistakes, not from losing the cluster/);
    expect(rack.verdict.tone).toBe('warn');
  });

  it('names an unavailable location and a failed last run', () => {
    const s = schedule('db', '@every 1h', { created: '2026-12-14T10:00:00Z', lastBackup: '2026-12-14T11:00:05Z' });
    const rack = buildRack(
      base({
        schedules: [s],
        backups: [backup('db-1', { at: '2026-12-14T11:00:05Z', schedule: 'db', phase: 'Failed' })],
        locations: [location('off', { phase: 'Unavailable' })],
      })
    );
    expect(rack.verdict.sentences).toEqual(expect.arrayContaining(['Storage location off is unavailable.', 'The last run of db failed.']));
  });
});

describe('clusterMarks', () => {
  const m = (t: number, tone: RackMark['tone'], kind: RackMark['kind'] = 'backup'): RackMark => ({ key: `${kind}${t}`, t, tone, kind });

  it('merges marks closer than the gap, with the worst tone', () => {
    const out = clusterMarks([m(0, 'ok'), m(10, 'err'), m(20, 'ok'), m(100, 'ok')], 15);
    expect(out.map(x => [x.count ?? 1, x.tone])).toEqual([
      [3, 'err'],
      [1, 'ok'],
    ]);
  });

  it('keeps next runs apart from kept backups', () => {
    expect(clusterMarks([m(0, 'ok'), m(5, 'idle', 'next')], 15).length).toBe(2);
  });

  it('a dense hourly row over 30 days becomes a few clusters', () => {
    const marks = Array.from({ length: 720 }, (_, i) => m(i * 3_600_000, 'ok'));
    expect(clusterMarks(marks, 6 * 3_600_000).length).toBeLessThan(140);
  });
});

describe('axisTicks', () => {
  it('ticks every 3 hours, every day, every 5 days', () => {
    expect(axisTicks(NOW - DAY, NOW, '24h').length).toBeGreaterThanOrEqual(8);
    expect(axisTicks(NOW - 7 * DAY, NOW + DAY, '7d').length).toBeGreaterThanOrEqual(7);
    expect(axisTicks(NOW - 30 * DAY, NOW, '30d').length).toBeGreaterThanOrEqual(5);
  });
});
