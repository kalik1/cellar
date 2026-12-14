/*
 * Objects Cellar just wrote, until the lists catch up. Most lists are
 * polled (every 10 to 120 seconds) and Headlamp answers a remounted list
 * from its cache, so after Pause, Make default or Create the page would
 * show the old state for a while. The change preview records what the API
 * server answered (or that an object was deleted); useVelero() lays these
 * over its lists until a list holds the same or a newer resourceVersion,
 * or for a minute at most. Secrets are never recorded.
 */

import { Obj } from '../model/types';

interface Entry {
  kind: string;
  namespace?: string;
  name: string;
  /** The object as the API server answered; null when deleted. */
  obj: Obj | null;
  at: number;
}

const TTL = 60_000;
let entries: Entry[] = [];
let version = 0;
const listeners = new Set<() => void>();

const keyOf = (kind: string, namespace: string | undefined, name: string) => `${kind}/${namespace ?? ''}/${name}`;

/** Records a write: the API server's answer, or null with the object that was deleted. */
export function rememberWrite(answer: Obj | null, subject: Obj, deleted = false, now = Date.now()) {
  const kind = subject.kind ?? '';
  if (!kind || kind === 'Secret' || !subject.metadata?.name) return;
  const name = answer?.metadata?.name ?? subject.metadata.name;
  const namespace = answer?.metadata?.namespace ?? subject.metadata.namespace;
  const k = keyOf(kind, namespace, name);
  entries = [...entries.filter(e => keyOf(e.kind, e.namespace, e.name) !== k && now - e.at < TTL), { kind, namespace, name, obj: deleted ? null : { ...(answer ?? subject), kind }, at: now }];
  version++;
  listeners.forEach(l => l());
}

export function subscribeFresh(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const freshVersion = () => version;

const rv = (o: Obj | null | undefined) => {
  const v = o?.metadata?.resourceVersion;
  return v && /^\d+$/.test(v) ? Number(v) : null;
};

/** A list with the recent writes of its kind laid over it (pure: `now` decides what expired). */
export function freshen<T extends Obj>(kind: string, items: T[], now = Date.now()): T[] {
  const mine = entries.filter(e => e.kind === kind && now - e.at < TTL);
  if (!mine.length) return items;
  let out = items;
  for (const e of mine) {
    const i = out.findIndex(o => o.metadata.name === e.name && (o.metadata.namespace ?? '') === (e.namespace ?? ''));
    const listed = i >= 0 ? out[i] : null;
    const a = rv(listed);
    const b = rv(e.obj);
    // The list caught up when it holds the same or a newer version (or, for a delete, no longer the object).
    if (e.obj === null) {
      if (listed) out = out.filter((_, j) => j !== i);
      continue;
    }
    if (listed && a !== null && b !== null && a >= b) continue;
    out = listed ? out.map((o, j) => (j === i ? (e.obj as T) : o)) : [...out, e.obj as T];
  }
  return out;
}

/** For tests. */
export function forgetWrites() {
  entries = [];
  version++;
}
