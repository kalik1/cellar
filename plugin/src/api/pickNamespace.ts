/*
 * Which Velero namespace Cellar uses on a cluster (src/api/velero.tsx
 * findVelero): the user's choice is kept per cluster (shell/settings.tsx)
 * and used only where it names a server Cellar found, or when Cellar found
 * none (typed in the gate).
 */

/**
 * Which namespace to use: the one the user chose for this cluster when it
 * is a candidate, or when Cellar found none (typed in the gate); otherwise
 * the first candidate. A choice that is not a server on this cluster is not
 * kept on to it. null: no candidate and no choice.
 */
export function pickNamespace(candidates: string[], override: string, foundBy: 'deployment' | 'locations'): { namespace: string; foundBy: 'deployment' | 'locations' | 'setting' } | null {
  if (override && (candidates.includes(override) || !candidates.length)) return { namespace: override, foundBy: 'setting' };
  if (candidates.length) return { namespace: candidates[0], foundBy };
  return null;
}
