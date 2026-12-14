/*
 * Writes to Kubernetes objects with an optional server-side dry run first
 * (Cairn's apply). Updates are JSON Patches with a "test" for every edited
 * field (src/model/patch.ts): a concurrent change to those fields is
 * refused, not overwritten, while Velero's own status writes do not get in
 * the way. Without the "before" object an update is a PUT.
 *
 * A server-side dry run checks the object against the CRD schema and the
 * admission chain only: Velero validates a Backup or Restore when its
 * server picks it up, and says so in status.phase FailedValidation with
 * status.validationErrors (the task's `until` reports them).
 *
 * Secrets are written blind (writeSecretBlind): created, or replaced with a
 * PUT without resourceVersion when they exist. Cellar never lists or patches
 * Secrets, and never shows what the API answers.
 *
 * Every applied write is recorded (src/api/fresh.ts): the screens show it at
 * once, and the list of its kind is read again.
 */

import { updatePatch } from '../model/patch';
import { Obj } from '../model/types';
import { DRY_RUN, kdelete, kjsonpatch, kpost, kput, objPath } from './client';
import { rememberWrite } from './fresh';
import { KINDS } from './resources';

export type ChangeOp = 'create' | 'update' | 'delete';

/** The plural of an object's kind: from KINDS, else the lower-case kind plus "s". */
export function pluralOf(o: Obj): string {
  const known = (KINDS as Record<string, { plural: string }>)[o.kind ?? ''];
  if (known) return known.plural;
  const k = (o.kind ?? '').toLowerCase();
  if (k.endsWith('y')) return `${k.slice(0, -1)}ies`;
  if (k.endsWith('s')) return `${k}es`;
  return `${k}s`;
}

/** Path of the object (or of its collection for create). */
export function pathOf(o: Obj, collection = false): string {
  return objPath(o.apiVersion ?? 'v1', pluralOf(o), collection ? undefined : o.metadata.name, o.metadata.namespace);
}

export async function applyChange(op: ChangeOp, obj: Obj, dryRun = false, before?: Obj | null): Promise<Obj | unknown> {
  const r = await write(op, obj, dryRun, before);
  if (!dryRun && r !== NOTHING) rememberWrite(op === 'delete' ? null : r && typeof r === 'object' && (r as Obj).metadata ? (r as Obj) : null, op === 'delete' ? before ?? obj : obj, op === 'delete');
  return r === NOTHING ? obj : r;
}

/** An update that changes nothing is not sent. */
const NOTHING = Symbol('nothing');

async function write(op: ChangeOp, obj: Obj, dryRun: boolean, before?: Obj | null): Promise<unknown> {
  const q = dryRun ? { ...DRY_RUN } : undefined;
  if (op === 'create') return kpost(pathOf(obj, true), obj, q);
  if (op === 'update') {
    if (!before) return kput(pathOf(obj), obj, q);
    const ops = updatePatch(before, obj);
    if (!ops.length) return NOTHING;
    try {
      return await kjsonpatch(pathOf(obj), ops, q);
    } catch (e) {
      const err = e as { status?: number; message?: string };
      // A failed "test" is a bare 422 (schema errors name the field instead).
      if (err.status === 422 && /rejected our request due to an error in our request/i.test(err.message ?? '')) {
        const x = new Error('Changed meanwhile - someone changed these fields since this page read them: reload and try again') as Error & { status?: number };
        x.status = 409;
        throw x;
      }
      throw e;
    }
  }
  return kdelete(pathOf(obj), undefined, q);
}

/**
 * Creates a Secret, or replaces it when it exists (PUT without
 * resourceVersion: an unconditional update). Never reads it: the answer is
 * dropped, so no credential reaches a view or the activity log.
 */
export async function writeSecretBlind(secret: Obj, dryRun = false): Promise<'created' | 'replaced'> {
  const q = dryRun ? { ...DRY_RUN } : undefined;
  const body = { ...secret, apiVersion: 'v1', kind: 'Secret', metadata: { ...secret.metadata, resourceVersion: undefined } };
  try {
    await kpost(pathOf(body, true), body, q);
    return 'created';
  } catch (e) {
    if ((e as { status?: number }).status !== 409) throw e;
    await kput(pathOf(body), body, q);
    return 'replaced';
  }
}
