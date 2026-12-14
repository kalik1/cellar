import { parseCron } from './cron';
import { draftOf, PLAN_PRESETS, planSchedules, tierFacts, updatedSchedule, whatOf } from './plans';
import { dueEffect, PLAN_LABEL, plansOf, resumed, scheduleProblems } from './scheduleSpec';
import { schedule, T } from './testing';

const DEFAULTS = { snapshotMoveData: false, volumesToFsBackup: false, backupTTLms: 30 * 86_400_000 };

describe('protection plans', () => {
  const preset = PLAN_PRESETS[0];
  const draft = { name: 'shop', what: { kind: 'namespaces' as const, namespaces: ['shop'] }, location: 'offsite', tiers: preset.tiers };
  const made = planSchedules(draft, 'velero');

  it('every preset time parses as Velero does', () => {
    for (const p of PLAN_PRESETS) for (const t of p.tiers) expect(parseCron(t.schedule).ok, `${p.id} ${t.suffix}`).toBe(true);
  });

  it('makes one labelled Schedule per tier, volume fields explicit', () => {
    expect(made.map(s => s.metadata.name)).toEqual(['shop-hourly', 'shop-nightly']);
    for (const s of made) expect(s.metadata.labels?.[PLAN_LABEL]).toBe('shop');
    expect(made[0].spec?.template).toEqual({ includedNamespaces: ['shop'], storageLocation: 'offsite', ttl: '24h0m0s', snapshotVolumes: true, snapshotMoveData: false, defaultVolumesToFsBackup: false });
    expect(made[1].spec?.template?.snapshotMoveData).toBe(true);
    expect(made[1].spec?.template?.ttl).toBe('720h0m0s');
    expect(made[0].spec?.useOwnerReferencesInBackup).toBe(false);
  });

  it('reads a plan back from its schedules', () => {
    const d = draftOf('shop', made, DEFAULTS);
    expect(d.custom).toBe(false);
    expect(d.what).toEqual({ kind: 'namespaces', namespaces: ['shop'] });
    expect(d.location).toBe('offsite');
    expect(d.tiers.map(t => [t.suffix, t.schedule, t.method, t.ttlMs])).toEqual([
      ['hourly', '0 * * * *', 'snapshot', 86_400_000],
      ['nightly', '0 2 * * *', 'snapshot-and-copy', 30 * 86_400_000],
    ]);
    expect(plansOf([...made, schedule('other', '0 1 * * *', { created: '2026-12-01T00:00:00Z' })]).get('shop')?.length).toBe(2);
  });

  it('a template the plan form cannot show is kept as it is', () => {
    expect(whatOf({ includedNamespaces: ['a'], excludedNamespaces: ['b'] })).toBeNull();
    expect(whatOf({ includedNamespaces: ['*'] })).toEqual({ kind: 'cluster' });
    expect(whatOf({ includedNamespaces: ['*'], labelSelector: { matchLabels: { app: 'x' } } })).toEqual({ kind: 'labels', labels: { app: 'x' }, namespaces: [] });
  });

  it('updates only the fields the plan edits', () => {
    const s = { ...made[1], spec: { ...made[1].spec, template: { ...made[1].spec!.template, hooks: { resources: [{ name: 'h' }] }, itemOperationTimeout: '2h' } } };
    const u = updatedSchedule(s, { ...draft, location: 'other' }, { ...preset.tiers[1], schedule: '30 1 * * *', method: 'file-copy' }, true);
    expect(u.spec?.schedule).toBe('30 1 * * *');
    expect(u.spec?.template?.storageLocation).toBe('other');
    expect(u.spec?.template?.defaultVolumesToFsBackup).toBe(true);
    expect(u.spec?.template?.snapshotVolumes).toBeUndefined();
    expect(u.spec?.template?.hooks).toEqual({ resources: [{ name: 'h' }] });
    expect(u.spec?.template?.itemOperationTimeout).toBe('2h');
    expect(u.spec?.template?.includedNamespaces).toEqual(['shop']);
  });

  it('says honestly what each tier gives', () => {
    const fast = tierFacts(preset.tiers[0], 'offsite', true, T('2026-12-14T12:00:00Z'));
    expect(fast.loss).toBe('Up to 1 hour of changes lost');
    expect(fast.survives).toBe(false);
    expect(fast.kept).toMatch(/about 24 recovery points/);
    const night = tierFacts(preset.tiers[1], 'offsite', true, T('2026-12-14T12:00:00Z'));
    expect(night.survives).toBe(true);
    expect(night.loss).toBe('Up to 1 day of changes lost');
    expect(tierFacts(preset.tiers[1], 'minio', false).restore).toMatch(/does not survive/);
    expect(tierFacts(preset.tiers[1], 'x', null).survives).toBeNull();
  });
});

describe('resuming and changing a schedule', () => {
  const NOW = T('2026-12-14T12:00:00Z');
  const s = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-12T02:00:20Z', paused: true });

  it('a paused schedule whose run passed backs up at once when resumed', () => {
    const e = dueEffect(s, s.spec?.schedule, NOW);
    expect(e.runsNow).toBe(true);
    expect(new Date(e.dueSince!).toISOString()).toBe('2026-12-13T02:00:00.000Z');
    expect(new Date(e.nextIfSkipped!).toISOString()).toBe('2026-12-15T02:00:00.000Z');
  });

  it('a recent last backup: the next run is in the future', () => {
    const r = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-14T02:00:20Z' });
    expect(dueEffect(r, r.spec?.schedule, NOW)).toMatchObject({ runsNow: false, next: T('2026-12-15T02:00:00Z') });
  });

  it('a last skip later than the last backup counts', () => {
    const r = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-10T02:00:20Z', lastSkipped: '2026-12-14T11:00:00Z' });
    expect(dueEffect(r, r.spec?.schedule, NOW).runsNow).toBe(false);
  });

  it('a new time may be due at once too', () => {
    const r = schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', lastBackup: '2026-12-14T02:00:20Z' });
    expect(dueEffect(r, '0 * * * *', NOW).runsNow).toBe(true);
  });

  it('resume and skip are one change', () => {
    expect(resumed(s, true).spec).toMatchObject({ paused: false, skipImmediately: true });
    // Written either way: unset, the server's --schedule-skip-immediately would decide.
    expect(resumed(s, false).spec?.skipImmediately).toBe(false);
  });

  it('says what Velero would refuse', () => {
    expect(scheduleProblems({ ...s, spec: { ...s.spec, schedule: '0 25 * * *' } }).map(p => p.field)).toEqual(['spec.schedule']);
    expect(scheduleProblems(s, ['nightly'])[0].text).toMatch(/exists/);
  });
});
