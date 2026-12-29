/*
 * What a backup's contents (BackupContents: a tar.gz of every object, as
 * JSON) say about who uses its volumes: its pods, claims, virtual machines
 * and the workloads that make pods. Nothing else of the file is decoded:
 * the Secrets in it stay bytes.
 *
 * Paths, as Velero 1.19 writes them (pkg/archive/filesystem.go):
 * resources/<resource.group>/namespaces/<namespace>/<name>.json, and again
 * under resources/<resource.group>/<version>-preferredversion/. Go's tar
 * writer uses ustar headers (a prefix for long paths), and PAX records for
 * the paths that do not fit.
 */

import { Obj } from './types';

export interface BackupObjects {
  pods: Obj[];
  claims: Obj[];
  vms: Obj[];
  /** Deployments, StatefulSets, DaemonSets and ReplicaSets: they make pods again after a restore. */
  workloads: Obj[];
}

const KIND_OF: Record<string, keyof BackupObjects> = {
  pods: 'pods',
  persistentvolumeclaims: 'claims',
  'virtualmachines.kubevirt.io': 'vms',
  'deployments.apps': 'workloads',
  'statefulsets.apps': 'workloads',
  'daemonsets.apps': 'workloads',
  'replicasets.apps': 'workloads',
};

const PATH = /^(?:\.\/)?resources\/([^/]+)\/(?:[^/]+-preferredversion\/)?namespaces\/([^/]+)\/([^/]+)\.json$/;

const BLOCK = 512;
const text = (b: Uint8Array) => new TextDecoder().decode(b);
/** A NUL-terminated text field of a header. */
const field = (h: Uint8Array, at: number, len: number) => {
  const f = h.subarray(at, at + len);
  const end = f.indexOf(0);
  return text(end < 0 ? f : f.subarray(0, end));
};

/** The path record of a PAX header ("<length> path=<value>\n"), if it has one. */
function paxPath(body: Uint8Array): string | undefined {
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    const len = space < 0 ? NaN : parseInt(text(body.subarray(at, space)), 10);
    if (!(len > 0)) return undefined;
    const record = text(body.subarray(space + 1, at + len - 1));
    if (record.startsWith('path=')) return record.slice(5);
    at += len;
  }
  return undefined;
}

/** Calls `file` for each regular file of a tar, with its bytes (not decoded). Throws when the file is not a tar, or ends early. */
function walkTar(tar: Uint8Array, file: (path: string, body: Uint8Array) => void): void {
  let at = 0;
  let long: string | undefined;
  while (at + BLOCK <= tar.length) {
    const h = tar.subarray(at, at + BLOCK);
    if (h.every(x => x === 0)) return;
    if (field(h, 257, 5) !== 'ustar') throw new Error('The contents are not a tar file');
    const size = parseInt(field(h, 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || at + BLOCK + size > tar.length) break;
    const body = tar.subarray(at + BLOCK, at + BLOCK + size);
    const type = String.fromCharCode(h[156] || 0x30);
    if (type === 'x') long = paxPath(body);
    else {
      if (type === '0') {
        const prefix = field(h, 345, 155);
        file(long ?? (prefix ? `${prefix}/${field(h, 0, 100)}` : field(h, 0, 100)), body);
      }
      if (type !== 'g') long = undefined;
    }
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new Error('The contents end too early');
}

/** The pods, claims, VMs and workloads in a backup's contents (the unpacked tar). Throws when it cannot be read whole: no half answer. */
export function backupObjects(tar: Uint8Array): BackupObjects {
  const found: Record<keyof BackupObjects, Map<string, Obj>> = { pods: new Map(), claims: new Map(), vms: new Map(), workloads: new Map() };
  walkTar(tar, (path, body) => {
    const m = PATH.exec(path);
    const kind = m && KIND_OF[m[1]];
    if (!kind) return;
    const key = `${m[1]}/${m[2]}/${m[3]}`;
    // Each object is there twice (with and without its version's folder).
    if (!found[kind].has(key)) found[kind].set(key, JSON.parse(text(body)) as Obj);
  });
  return { pods: [...found.pods.values()], claims: [...found.claims.values()], vms: [...found.vms.values()], workloads: [...found.workloads.values()] };
}
