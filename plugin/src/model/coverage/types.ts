/*
 * One entry of the coverage table (src/model/coverage.ts): a spec field of
 * a Velero kind, the screen that shows and edits it, and whether that
 * screen is built.
 *
 * - path: the field in the CRD's terms, "spec.hooks.resources[].name"
 *   ("[]" a list item, "{}" a map value); `subtree` covers every field
 *   under it (an editor for the whole object, a YAML field).
 * - mode: edit (a form edits it), show (Velero or a controller writes it;
 *   Cellar shows it), deprecated (shown when set, never written).
 * - status: done when the screen that edits or shows it is built. Every
 *   entry of Velero 1.19.0 is done (coverage.test.ts); a new Velero
 *   version's fields come in pending until a screen takes them.
 */

import { View } from '../../shell/nav';

export type CoverageMode = 'edit' | 'show' | 'deprecated';
export type CoverageStatus = 'done' | 'pending';

export interface FieldCover {
  path: string;
  view: View;
  /** Where on that screen, in words. */
  where: string;
  mode: CoverageMode;
  status: CoverageStatus;
  subtree?: boolean;
}

export const cover = (path: string, view: View, where: string, mode: CoverageMode, status: CoverageStatus, subtree = false): FieldCover => ({
  path,
  view,
  where,
  mode,
  status,
  ...(subtree ? { subtree } : {}),
});
