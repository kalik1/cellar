/*
 * Whether k4all runs this cluster: discovery serves its API group. Without
 * it, every field is Cellar's, whatever managedFields say (k4all spec §4 R9,
 * src/model/ownership.ts). The same check as Cairn's.
 */

import { K4ALL_GROUP } from '../model/ownership';
import { apiGroupServed, DiscoveryRead, useApiGroupServed } from './discovery';

/** Discovery is open to every authenticated user: 200 when the group exists, and a 403 says so too. Every answer is kept for the session. */
const k4allAnswer: DiscoveryRead = status => status === 200 || status === 403;

/** k4all runs the current cluster. */
export function isK4all(): Promise<boolean> {
  return apiGroupServed(K4ALL_GROUP, k4allAnswer).then(v => v === true);
}

/** k4all runs the current cluster; false until discovery answers. */
export function useK4all(): boolean {
  return useApiGroupServed(K4ALL_GROUP, k4allAnswer) === true;
}

/** The k4all addon's backup settings page (registered by the k4all Headlamp plugin). */
export const K4ALL_BACKUP_SETTINGS = '/k4all/settings/backup';
