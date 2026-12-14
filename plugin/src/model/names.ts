/*
 * Names Velero derives: label values of at most 63 characters
 * (label.GetValidName: longer names keep their first 57 characters and
 * the first 6 hex digits of their SHA-256), and the timestamped name of a
 * backup made from a schedule (<schedule>-YYYYMMDDhhmmss, UTC).
 */

import { sha256Hex } from './sha256';

const MAX = 63;

/** The value Velero puts in a label for `name` (velero.io/backup-name, …). */
export function labelValue(name: string): string {
  if (name.length <= MAX) return name;
  return name.slice(0, MAX - 6) + sha256Hex(new TextEncoder().encode(name)).slice(0, 6);
}

const two = (n: number) => String(n).padStart(2, '0');

/** "<base>-YYYYMMDDhhmmss" in UTC, as Velero names a scheduled backup. */
export function timestampedName(base: string, at: number): string {
  const d = new Date(at);
  return `${base}-${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}`;
}

/** A DNS-1123 name: lower case letters, digits and "-", at most 253 (63 for labels), starting and ending alphanumeric. */
export function nameProblem(name: string, max = 253): string | null {
  if (!name) return 'Give it a name.';
  if (name.length > max) return `At most ${max} characters.`;
  if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(name)) return 'Lower case letters, digits and "-" only, starting and ending with a letter or digit.';
  return null;
}

/** A name for a new backup: "<what>-<YYYYMMDD-hhmm>" from local time, cut to fit. */
export function suggestName(what: string, at: number): string {
  const d = new Date(at);
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  const base =
    what
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'backup';
  return `${base}-${stamp}`;
}
