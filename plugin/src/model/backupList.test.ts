import { backupRow, filterRows, filtersFrom, filtersQuery, NO_FILTERS, savedMethods } from './backupList';
import { backup } from './testing';

const d = { snapshotMoveData: false, volumesToFsBackup: false };
const rows = [
  backup('nightly-1', { at: '2026-12-14T02:00:00Z', schedule: 'nightly', ns: ['shop'], spec: { snapshotMoveData: true } }),
  backup('hand-1', { at: '2026-12-14T09:00:00Z', ns: ['wiki'], phase: 'Failed', location: 'offsite' }),
  backup('hand-2', { at: '2026-12-14T10:00:00Z', ns: ['*'], phase: 'InProgress', spec: { defaultVolumesToFsBackup: true } }),
].map(b => backupRow(b, d));

describe('backup list', () => {
  it('reads a row', () => {
    expect(rows[0]).toMatchObject({ schedule: 'nightly', location: 'default', scope: 'namespace shop', method: 'snapshot-and-copy' });
    expect(rows[2]).toMatchObject({ schedule: null, scope: 'the whole cluster', method: 'file-copy', took: null });
  });

  it('says how volumes were saved once done: what happened, not what was asked', () => {
    const b = backup('fsb', { at: '2026-12-14T02:00:00Z' });
    expect(savedMethods(b, 'snapshot', { copied: 0, files: 1, snapshots: 0, native: 0, estimated: false })).toEqual(['file-copy']);
    expect(savedMethods(b, 'snapshot', { copied: 0, files: 0, snapshots: 0, native: 0, estimated: false })).toEqual([]);
    const running = backup('r', { at: '2026-12-14T02:00:00Z', phase: 'InProgress' });
    expect(savedMethods(running, 'snapshot-and-copy', { copied: 0, files: 0, snapshots: 0, native: 0, estimated: false })).toEqual(['snapshot-and-copy']);
  });

  it('filters by result, schedule, location, namespace, method and words', () => {
    const names = (f: Partial<typeof NO_FILTERS>) => filterRows(rows, { ...NO_FILTERS, ...f }).map(r => r.name);
    expect(names({ phase: 'failed' })).toEqual(['hand-1']);
    expect(names({ phase: 'running' })).toEqual(['hand-2']);
    expect(names({ schedule: '-' })).toEqual(['hand-1', 'hand-2']);
    expect(names({ schedule: 'nightly' })).toEqual(['nightly-1']);
    expect(names({ location: 'offsite' })).toEqual(['hand-1']);
    expect(names({ namespace: 'shop' })).toEqual(['nightly-1', 'hand-2']);
    expect(names({ method: 'file-copy' })).toEqual(['hand-2']);
    expect(names({ q: 'WIKI' })).toEqual(['hand-1']);
  });

  it('round-trips through the query string', () => {
    const f = { ...NO_FILTERS, phase: 'failed' as const, q: 'x' };
    const q = new URLSearchParams(Object.entries(filtersQuery(f)).filter(([, v]) => v) as [string, string][]);
    expect(filtersFrom(q)).toEqual(f);
  });
});
