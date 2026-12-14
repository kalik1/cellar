/*
 * When the label velero.io/exclude-from-backup=true was set on a namespace,
 * for a Velero server that may not record it in its backups: Velero writes
 * each labelled namespace into a new backup's spec.excludedNamespaces since
 * 1.10.0 (model/scope.ts recordsLabelledNamespaces). With an older server,
 * or one whose version Cellar cannot read, the backups of a namespace
 * labelled now are judged by the label's time instead, read from the
 * namespace's managedFields (approximate: excludeLabelSince). Headlamp's
 * lists drop managedFields, so each such namespace is read with a GET, and
 * only then.
 */

import React from 'react';
import { excludeLabelSince, LabelDating, recordsLabelledNamespaces } from '../model/scope';
import { Obj } from '../model/types';
import { currentCluster, kreq } from './client';

const hasManagedFields = (o: Obj) => Array.isArray(o.metadata?.managedFields) && o.metadata.managedFields.length > 0;

/**
 * A dating per namespace name, for the namespaces of `labelled` (labelled
 * now), given the server's `version`. With a server that records the label
 * nothing is read ({recorded: true}). Else each namespace is read again
 * whenever its resourceVersion changes; until it is read, or when the read
 * fails, its label has no time (`since` null: no backup counts).
 */
export function useLabelDating(labelled: Obj[], version: string | undefined | null): (ns: string) => LabelDating {
  const recorded = recordsLabelledNamespaces(version);
  const cluster = currentCluster();
  const want = recorded === true ? [] : labelled.map(o => ({ name: o.metadata.name, rv: o.metadata.resourceVersion ?? '', direct: hasManagedFields(o) ? o : null }));
  const key = want.map(w => `${w.name}@${w.rv}`).join(',');
  const [got, setGot] = React.useState<{ key: string; since: Map<string, number | null> }>({ key: '', since: new Map() });
  React.useEffect(() => {
    if (!key) return;
    let alive = true;
    Promise.all(want.map(w => (w.direct ? Promise.resolve(w.direct) : kreq<Obj>(`/api/v1/namespaces/${encodeURIComponent(w.name)}`).catch(() => null)))).then(objs => {
      if (alive) setGot({ key: `${cluster}\n${key}`, since: new Map(want.map((w, i) => [w.name, excludeLabelSince(objs[i])])) });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cluster, key]);
  const since = got.key === `${cluster}\n${key}` ? got.since : null;
  return React.useCallback((ns: string) => ({ recorded, since: since?.get(ns) ?? null }), [recorded, since]);
}
