/*
 * Whether k4all runs this cluster: discovery serves its API group. Without
 * it, every field is Cellar's, whatever managedFields say (k4all spec §4 R9,
 * src/model/ownership.ts). The same check as Cairn's. And how far k4all is
 * with installing Velero.
 */

import { K4allPart, k4allParts } from '../model/k4allInstall';
import { K4ALL_GROUP } from '../model/ownership';
import { kget } from './client';
import { apiGroupServed, DiscoveryRead, useApiGroupServed } from './discovery';

/** Discovery is open to every authenticated user: 200 when the group exists, and a 403 says so too. */
const k4allAnswer: DiscoveryRead = status => status === 200 || status === 403;

/** k4all runs the current cluster. */
export function isK4all(): Promise<boolean> {
  return apiGroupServed(K4ALL_GROUP, k4allAnswer).then(v => v === true);
}

/** k4all runs the current cluster; false until discovery answers. */
export function useK4all(): boolean {
  return useApiGroupServed(K4ALL_GROUP, k4allAnswer) === true;
}

/** The parts k4all is installing Velero with; null when it is not, or the role may not read it. Rejects when the API server did not answer. */
export async function k4allInstalls(): Promise<K4allPart[] | null> {
  const read = (path: string) => kget(`/apis/${K4ALL_GROUP}/v1alpha1/${path}`);
  try {
    // The one object of each kind k4all has. The release is large: it is read only while the feature is on.
    const config = await read('clusterconfigs/k4all-cluster-config');
    if (!config.spec?.features?.velero?.enabled) return null;
    const release = await read('releasemanifests/k4all');
    // The operator says it here before it starts.
    const begun = !!config.status?.conditions?.some((c: any) => c.type === 'VeleroReady' && c.reason === 'VeleroInstalling');
    return k4allParts('velero', config, release, begun);
  } catch (e: any) {
    if ([403, 404].includes(Number(e?.status))) return null;
    throw e;
  }
}

/** The k4all addon's backup settings page (registered by the k4all Headlamp plugin). */
export const K4ALL_BACKUP_SETTINGS = '/k4all/settings/backup';
