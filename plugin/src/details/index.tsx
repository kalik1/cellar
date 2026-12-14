/*
 * Sections Cellar adds to Headlamp's own pages (spec §4.2): on a
 * Namespace, a PersistentVolumeClaim and (with KubeVirt) a VirtualMachine,
 * "protected by", the last recovery point and "Back up now"
 * (newBackupHref({ namespace }) in src/shell/nav.ts).
 *
 * Pending: register them here with registerDetailsViewSection; index.tsx
 * already calls this function, so it is the only file to change.
 */

export function registerDetailsSections(): void {
  /* none yet */
}
