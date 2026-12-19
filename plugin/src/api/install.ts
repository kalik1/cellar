/*
 * Whether Velero is on the cluster, and where its server runs. It may be
 * installed while the page is open (k4all starts Cellar with it), so what
 * is missing is looked for again every few seconds until it is there:
 * nobody has to reload.
 */

import React from 'react';
import { isVeleroServer } from '../model/server';
import { Obj } from '../model/types';
import { kget } from './client';
import { apiGroupServed, lookAgain } from './discovery';
import { k4allInstalls } from './k4all';
import { pickNamespace } from './pickNamespace';
import type { InstallState } from './velero';

/** How often what is missing is looked for (ms). */
const LOOK_EVERY = 5_000;

const isForbidden = (e: any) => Number(e?.status) === 403;

/** Where Velero's server runs, as far as the user can see. `override`: the namespace chosen for this cluster. */
export async function findVelero(override: string): Promise<InstallState> {
  const served = await apiGroupServed('velero.io');
  if (served === false) return { status: 'notInstalled' };
  if (served === null) return { status: 'unknown', reason: 'Cellar could not ask the API server which APIs it serves. Check the connection and try again.' };
  const found = new Set<string>();
  let foundBy: 'deployment' | 'locations' = 'deployment';
  let denied = 0;
  try {
    const list = await kget<{ items?: Obj[] }>('/apis/apps/v1/deployments', { labelSelector: 'component=velero' });
    for (const d of list.items ?? []) if (isVeleroServer(d) && d.metadata.namespace) found.add(d.metadata.namespace);
  } catch (e) {
    if (isForbidden(e)) denied++;
  }
  if (!found.size) {
    foundBy = 'locations';
    try {
      const list = await kget<{ items?: Obj[] }>('/apis/velero.io/v1/backupstoragelocations');
      for (const l of list.items ?? []) if (l.metadata.namespace) found.add(l.metadata.namespace);
    } catch (e) {
      if (isForbidden(e)) denied++;
    }
  }
  const candidates = [...found].sort();
  const pick = pickNamespace(candidates, override, foundBy);
  if (pick) return { status: 'ready', candidates, ...pick };
  if (denied === 2)
    return {
      status: 'unknown',
      reason: "Your role cannot list Deployments or storage locations in every namespace, so Cellar cannot find Velero's server. Enter its namespace in Cellar's settings, or ask for the cellar-viewer role.",
    };
  return {
    status: 'noServer',
    reason: "Velero's custom resources are installed, but Cellar finds no Velero server: no Deployment running velero/velero, and no storage location in any namespace.",
  };
}

/** findVelero, and how far k4all is with installing what is missing. */
async function look(override: string): Promise<InstallState> {
  const found = await findVelero(override).catch((): InstallState => ({ status: 'unknown', reason: 'Cellar could not look for Velero. Try again.' }));
  if (found.status !== 'notInstalled' && found.status !== 'noServer') return found;
  try {
    const k4all = await k4allInstalls();
    return k4all ? { ...found, k4all } : found;
  } catch {
    return { status: 'unknown', reason: 'Velero is not all here, and the API server did not say whether k4all is installing it. Check the connection and try again.' };
  }
}

export function useInstall(cluster: string, override: string, gen: number): InstallState {
  const [st, setSt] = React.useState<InstallState>({ status: 'checking' });
  React.useEffect(() => {
    let alive = true;
    let timer = 0;
    const run = async () => {
      // What else asks discovery (data movement, snapshots, the app-bar badge) may have got a no that is old by now.
      lookAgain();
      const found = await look(override);
      if (!alive) return;
      setSt(found);
      if (found.status !== 'ready') timer = window.setTimeout(run, LOOK_EVERY);
    };
    setSt(s => (s.status === 'ready' ? s : { status: 'checking' }));
    run();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [cluster, override, gen]);
  return st;
}
