/*
 * The reasons a control is disabled for a role, worded once: the same
 * action says the same thing on every screen (DESIGN.md §7).
 */

export const BACKUP_REASON = 'Your role cannot create backups (cellar-operator)';
/** The ConfigMaps of Velero's namespace (its settings and policies) are read through their own RoleBinding (distribution/rbac.yaml). */
export const CONFIGMAPS_ROLE = "a RoleBinding of cellar-viewer-velero-ns in Velero's namespace";

export const RESTORE_REASON = 'Your role cannot restore (cellar-admin: a restore can create any object in the cluster)';
