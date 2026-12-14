/*
 * The provider's lists, keyed by cluster and Velero namespace. When either
 * changes, the Feeds of the new key mount and report in the same commit as
 * the provider: a reset effect in the provider ran after them and erased
 * what a Feed answered from Headlamp's cache (it does not report again
 * while its data is unchanged), so the list stayed "loading". Here a
 * report for a new key starts a fresh set, a report from a key left behind
 * is dropped, and a set of another key reads as empty.
 */

import type { Lists,ListState } from './velero';

export interface KeyedLists {
  key: string;
  lists: Lists;
}

/**
 * The lists after a Feed of `key` reported `s` for `name`; `current` is the
 * provider's key now. A list read again starts empty (a new query): what was
 * loaded is kept until the new answer arrives.
 */
export function reportList(prev: KeyedLists, key: string, current: string, name: keyof Lists, s: ListState, empty: Lists): KeyedLists {
  if (key !== current) return prev;
  if (prev.key !== key) return { key, lists: { ...empty, [name]: s } };
  const p = prev.lists[name];
  if (p === s || (!s.loaded && p.loaded)) return prev;
  return { key, lists: { ...prev.lists, [name]: s } };
}

/** The lists of `key`: empty while none of its Feeds has reported. */
export const listsFor = (st: KeyedLists, key: string, empty: Lists): Lists => (st.key === key ? st.lists : empty);
