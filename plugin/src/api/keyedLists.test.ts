import { listsFor, reportList } from './keyedLists';
import type { Lists,ListState } from './velero';

// After a switch of Velero namespace or cluster, a list answered from Headlamp's cache at mount must stay loaded.

const EMPTY: ListState = { items: [], error: null, loaded: false, missing: false, forbidden: false };
const empty = { backups: EMPTY, schedules: EMPTY } as unknown as Lists;
const loaded = (n: number): ListState => ({ items: Array.from({ length: n }, (_, i) => ({ metadata: { name: `b${i}` } })), error: null, loaded: true, missing: false, forbidden: false });

describe('keyed lists', () => {
  it('a Feed of the new key reporting in the commit that switched keeps its list (no reset after it)', () => {
    let st = { key: 'c|velero', lists: { ...empty, backups: loaded(3) } };
    // The provider renders the new key; the new Feed reports at mount, from cache.
    st = reportList(st, 'c|velero-dr', 'c|velero-dr', 'backups', loaded(1), empty);
    expect(st.key).toBe('c|velero-dr');
    expect(listsFor(st, 'c|velero-dr', empty).backups.items).toHaveLength(1);
    expect(listsFor(st, 'c|velero-dr', empty).schedules).toBe(EMPTY);
  });

  it('before any report of the new key, its lists read as empty, not as the old namespace', () => {
    const st = { key: 'c|velero', lists: { ...empty, backups: loaded(3) } };
    expect(listsFor(st, 'c|velero-dr', empty)).toBe(empty);
  });

  it('a late report from a key left behind is dropped', () => {
    const st = { key: 'c|velero-dr', lists: { ...empty, backups: loaded(1) } };
    expect(reportList(st, 'c|velero', 'c|velero-dr', 'backups', loaded(5), empty)).toBe(st);
  });

  it('a list read again starts empty: the loaded one is kept until the answer', () => {
    const st = { key: 'k', lists: { ...empty, backups: loaded(2) } };
    expect(reportList(st, 'k', 'k', 'backups', EMPTY, empty)).toBe(st);
    expect(reportList(st, 'k', 'k', 'backups', loaded(4), empty).lists.backups.items).toHaveLength(4);
  });
});
