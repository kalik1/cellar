/*
 * What Cellar just wrote, until the lists show it. useVelero()'s polled
 * lists come from Headlamp's query cache (fresh for 3 minutes, refetched
 * at each list's interval, up to 2 minutes): right after a write, a list
 * still holds the object as it was. The answer of the API server to each
 * write is kept here for a few minutes and laid over the list, by name,
 * until the list holds the same or a newer resourceVersion.
 */

import React from 'react';
import { ListState, readItems } from '../../api/velero';
import { Obj } from '../../model/types';

interface Written {
  obj: Obj | null;
  at: number;
  rv: number;
}

const KEEP_MS = 3 * 60_000;
const written = new Map<string, Written>();
const listeners = new Set<() => void>();
let version = 0;

const key = (kind: string, ns: string | undefined, name: string) => `${kind}/${ns ?? ''}/${name}`;
const rvOf = (o: Obj | null | undefined) => Number(o?.metadata?.resourceVersion ?? 0) || 0;

/** Keeps the API server's answer to a write (null: deleted). */
export function noteWrite(kind: string, ns: string | undefined, name: string, obj: Obj | null): void {
  const deleted = !obj || !!obj.metadata?.deletionTimestamp || obj.kind === 'Status';
  written.set(key(kind, ns, name), { obj: deleted ? null : obj, at: Date.now(), rv: deleted ? Number.MAX_SAFE_INTEGER : rvOf(obj) });
  version++;
  listeners.forEach(l => l());
}

function useVersion(): number {
  return React.useSyncExternalStore(
    l => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version
  );
}

/** The items with Cellar's recent writes laid over them. */
export function overlay<T extends Obj>(kind: string, items: T[], now = Date.now()): T[] {
  if (!written.size) return items;
  const out: T[] = [];
  const seen = new Set<string>();
  for (const o of items) {
    const k = key(kind, o.metadata.namespace, o.metadata.name);
    seen.add(k);
    const w = written.get(k);
    if (!w || now - w.at > KEEP_MS || rvOf(o) >= w.rv) out.push(o);
    else if (w.obj) out.push(w.obj as T);
  }
  for (const [k, w] of written)
    if (k.startsWith(`${kind}/`) && !seen.has(k) && w.obj && now - w.at <= KEEP_MS) out.push(w.obj as T);
  return out;
}

/** A list's items (null while loading or refused) with Cellar's recent writes laid over them. */
export function useFresh<T extends Obj>(kind: string, l: ListState<T>): T[] | null {
  const ver = useVersion();
  const items = readItems(l);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return React.useMemo(() => (items ? overlay(kind, items) : null), [items, ver, kind]);
}
