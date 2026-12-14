/*
 * The reasons a control is disabled (for a role, or for the object it
 * acts on), worded once: the same action says the same thing on every
 * screen (DESIGN.md §7).
 */

export const BACKUP_REASON = 'Your role cannot create backups (cellar-operator)';
/** The ConfigMaps of Velero's namespace (its settings and policies) are read through their own RoleBinding (distribution/rbac.yaml). */
export const CONFIGMAPS_ROLE = "a RoleBinding of cellar-viewer-velero-ns in Velero's namespace";

export const RESTORE_REASON = 'Your role cannot restore (cellar-admin: a restore can create any object in the cluster)';

/** The label that makes Velero leave an object out of every backup (backup_controller.go, item_backupper.go). */
export const EXCLUDE_LABEL = 'velero.io/exclude-from-backup=true';

/** Where the exclude label is set, in words: "on the VM", "on its namespace shop". */
export function excludeWhere(excluded: 'object' | 'namespace', thing: string, ns: string): string {
  return excluded === 'object' ? `on the ${thing}` : `on its namespace ${ns}`;
}

/**
 * What an object Velero leaves out still has (one sentence pair for the
 * screens that warn). Velero writes a labelled namespace into each new
 * backup's spec.excludedNamespaces, so those backups are not counted (a
 * label on its namespace, or a namespace's own: `thing` "namespace"); a
 * label on the object itself (a VM, a PVC) leaves no trace in a backup's
 * spec, so Cellar cannot tell which backups miss it and says what to check.
 */
export function excludedNote(excluded: 'object' | 'namespace', thing: string): string {
  return excluded === 'namespace' || thing === 'namespace'
    ? 'Its schedules no longer protect it; remove the label to back it up again. Backups made while the label was set leave the namespace out and are not counted here; the older ones still hold it.'
    : `Its schedules no longer protect it; remove the label to back it up again. Every backup made while the label is set leaves the ${thing} out, and nothing in a backup's spec says so: before you restore, pick a backup made before the label was set.`;
}

/**
 * The caveat of a recovery point of an object labelled itself (a VM, a
 * PVC): Velero leaves it out of every backup made while the label is set
 * and records nothing of it, so Cellar cannot tell whether that backup
 * holds it. One wording for the last recovery point, the rack and the
 * Restore dialog.
 */
export function mayNotHold(thing: string): string {
  return `may not hold the ${thing}: ${EXCLUDE_LABEL} is set on the ${thing}, and a backup made while it is set leaves it out (nothing in the backup says so). Pick one made before the label was set.`;
}

/**
 * Said where a namespace labelled now is judged by the label's time
 * (model/scope.ts LabelDating): the server does not, or may not, record
 * the label in its backups (Velero does since 1.10.0), so only backups made
 * before that time count; the time comes from managedFields and is
 * approximate. `when` formats a time.
 */
export function labelDatingNote(dated: { recorded: boolean | null; since: number | null }, version: string | undefined | null, when: (t: number) => string): string {
  const who =
    dated.recorded === false
      ? `Velero ${version} does not record this label in its backups (Velero does since 1.10.0)`
      : "Cellar cannot read the Velero server's version (Velero records this label in its backups only since 1.10.0)";
  return dated.since === null
    ? `${who}, and Cellar cannot tell when the label was set (no managedFields entry of the namespace owns it): no backup is counted as holding it.`
    : `${who}: only backups made before ${when(dated.since)} are counted, when the namespace's managedFields last show the label set. That time is approximate: the label may have been set earlier.`;
}

/** Why Back up is off for an object Velero leaves out: the label, and where it is set. */
export function excludedReason(excluded: 'object' | 'namespace', thing: string, ns: string): string {
  return `Velero leaves this ${thing} out of every new backup: ${EXCLUDE_LABEL} is set ${excludeWhere(excluded, thing, ns)}`;
}

/**
 * Why Back up this VM is off, or null: the role first, then Velero leaving
 * the VM out. With the label on the VM the backup would complete without
 * it; on its namespace Velero refuses a backup that names it
 * (FailedValidation: the namespace is both included and excluded).
 */
export function backUpVmReason(canCreate: boolean | null | undefined, excluded: 'object' | 'namespace' | null, ns: string): string | null {
  if (canCreate === false) return BACKUP_REASON;
  return excluded ? excludedReason(excluded, 'VM', ns) : null;
}
