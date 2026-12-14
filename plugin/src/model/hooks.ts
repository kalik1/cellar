/*
 * Hooks (a Backup's spec.hooks, a Schedule's spec.template.hooks) run
 * commands in the matching pods through Velero's cluster-admin account:
 * Cellar's roles keep them to cellar-admin, and its admission policy
 * (distribution/rbac.yaml), when installed, refuses them from anyone else.
 */

import { BackupSpec } from './types';

export const hasHooks = (hooks: BackupSpec['hooks'] | undefined) => (hooks?.resources ?? []).length > 0;

/**
 * Why the hook rules cannot be edited or kept: hooks run commands in the
 * matching pods through Velero's cluster-admin account, so Cellar's roles
 * keep them to cellar-admin, and its admission policy (when installed)
 * refuses them from anyone else. The UI follows the role; it says that
 * Kubernetes refuses only when it sees the policy.
 */
export function hooksReason(useHooks: boolean | null, hooks: BackupSpec['hooks'] | undefined, policy: boolean | null): string | null {
  if (useHooks !== false) return null;
  const base = "Your role cannot set hooks (cellar-admin: they run commands through Velero's cluster-admin account).";
  if (!hasHooks(hooks)) return base;
  if (policy === true) return `${base} Remove them, or ask a backup administrator: Kubernetes refuses a backup or schedule with hooks from your role.`;
  if (policy === false) return `${base} Remove them, or ask a backup administrator. The admission policy cellar-backup-hooks is not installed here, so Kubernetes would not stop them: Cellar follows the role.`;
  return `${base} Remove them, or ask a backup administrator.`;
}
