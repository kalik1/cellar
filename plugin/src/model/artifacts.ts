/*
 * The files Velero keeps next to a backup or restore in its storage
 * location (logs, results, resource lists, volume infos, item
 * operations, contents), how Cellar reads them, and what they say.
 *
 * Two ways in (ADR-0002, decided on the dev cluster, ai/velero/devlab
 * out/t0):
 * - download: a DownloadRequest makes Velero sign a URL to the file
 *   (publicUrl when the location has one, else s3Url); the browser fetches
 *   it. Works when that address is reachable from the browser and the
 *   store allows Headlamp's origin (CORS). Every file but the contents is
 *   gzip (DecompressionStream).
 * - exec: the Velero CLI in the server pod (`/velero backup logs`,
 *   `describe --details -o json`), which fetches the same signed URL from
 *   inside the cluster. Works when the pod reaches that address (an
 *   in-cluster s3Url without publicUrl); a publicUrl only the browser
 *   reaches breaks it. Needs exec in Velero's namespace. No item
 *   operations, no contents.
 * Both are cellar-admin: a DownloadRequest can fetch a backup's contents,
 * Secrets included, and exec runs as Velero's cluster-admin account.
 * So the location decides the order: an address only the cluster knows
 * (a Service name) → exec first; else download first, exec as fallback.
 */

import { hostOf } from './durability';
import { BackupStorageLocation, DownloadTargetKind } from './types';

export type Transport = 'download' | 'exec';

export interface KindInfo {
  subject: 'backup' | 'restore';
  /** Gzip on the store (all but the contents tarball). */
  gzip: boolean;
  json: boolean;
  /** Words for people: "the backup's log". */
  words: string;
  /** The file name to save it as, from the subject's name. */
  file: (name: string) => string;
}

export const KINDS: Record<DownloadTargetKind, KindInfo> = {
  BackupLog: { subject: 'backup', gzip: true, json: false, words: 'the log', file: n => `${n}-logs.txt` },
  BackupContents: { subject: 'backup', gzip: false, json: false, words: 'the contents', file: n => `${n}.tar.gz` },
  BackupVolumeSnapshots: { subject: 'backup', gzip: true, json: true, words: 'the volume snapshots', file: n => `${n}-volumesnapshots.json` },
  BackupItemOperations: { subject: 'backup', gzip: true, json: true, words: 'the item operations', file: n => `${n}-itemoperations.json` },
  BackupResourceList: { subject: 'backup', gzip: true, json: true, words: 'the resource list', file: n => `${n}-resource-list.json` },
  BackupResults: { subject: 'backup', gzip: true, json: true, words: 'the warnings and errors', file: n => `${n}-results.json` },
  RestoreLog: { subject: 'restore', gzip: true, json: false, words: 'the log', file: n => `${n}-logs.txt` },
  RestoreResults: { subject: 'restore', gzip: true, json: true, words: 'the warnings and errors', file: n => `${n}-results.json` },
  RestoreResourceList: { subject: 'restore', gzip: true, json: true, words: 'the resource list', file: n => `${n}-resource-list.json` },
  RestoreItemOperations: { subject: 'restore', gzip: true, json: true, words: 'the item operations', file: n => `${n}-itemoperations.json` },
  CSIBackupVolumeSnapshots: { subject: 'backup', gzip: true, json: true, words: 'the CSI snapshots', file: n => `${n}-csi-volumesnapshots.json` },
  CSIBackupVolumeSnapshotContents: { subject: 'backup', gzip: true, json: true, words: 'the CSI snapshot contents', file: n => `${n}-csi-volumesnapshotcontents.json` },
  BackupVolumeInfos: { subject: 'backup', gzip: true, json: true, words: 'the volume details', file: n => `${n}-volumeinfo.json` },
  RestoreVolumeInfo: { subject: 'restore', gzip: true, json: true, words: 'the volume details', file: n => `${n}-volumeinfo.json` },
};

/**
 * The Velero CLI command that gives what a kind holds, for the exec path:
 * logs as text, the rest from `describe --details -o json` (see
 * fromDescribe). Null: the CLI cannot give it (item operations, contents,
 * raw snapshot lists).
 */
export function execArgs(kind: DownloadTargetKind, name: string): string[] | null {
  switch (kind) {
    case 'BackupLog':
      return ['backup', 'logs', name];
    case 'RestoreLog':
      return ['restore', 'logs', name];
    case 'BackupResults':
    case 'BackupResourceList':
    case 'BackupVolumeInfos':
      return ['backup', 'describe', name, '--details', '-o', 'json', '--colorized=false', '--features=EnableCSI'];
    case 'RestoreResults':
    case 'RestoreResourceList':
    // describe's JSON has csiSnapshotRestores, podVolumeRestores and restoreItemOperations (src/model/restoreFiles.ts).
    case 'RestoreVolumeInfo':
    case 'RestoreItemOperations':
      return ['restore', 'describe', name, '--details', '-o', 'json', '--colorized=false', '--features=EnableCSI'];
    default:
      return null;
  }
}

/* ---------------------------------------------------- reaching the store */

/** A host only the cluster resolves: a Service name (no dot, or .svc, .cluster.local). */
export function clusterOnlyHost(host: string | undefined): boolean {
  if (!host) return false;
  return !host.includes('.') || /\.svc(\.|$)/.test(host) || host.endsWith('.cluster.local');
}

/** The address Velero signs download URLs for: publicUrl, else s3Url. */
export function signedAddress(l: BackupStorageLocation | null | undefined): string | undefined {
  return l?.spec?.config?.publicUrl || l?.spec?.config?.s3Url || undefined;
}

/**
 * Why the browser cannot fetch from this location, before trying: an
 * address only the cluster knows, or http from an https page (mixed
 * content). Null when it may work (CORS still decides).
 */
export function browserBlock(l: BackupStorageLocation | null | undefined, pageProtocol: string): string | null {
  const addr = signedAddress(l);
  if (!addr) return null; // a cloud store (AWS S3): its own HTTPS address
  const host = hostOf(addr);
  if (clusterOnlyHost(host))
    return `The location's address (${host}) is known only inside the cluster. Set its public address (publicUrl) to one this browser can reach.`;
  if (pageProtocol === 'https:' && addr.startsWith('http:'))
    return `The location's address is http while Headlamp is served over https: the browser refuses it. Give the location an https public address (publicUrl).`;
  return null;
}

/** Why the server pod cannot fetch: a public address that only the browser reaches (localhost and the like). */
export function execBlock(l: BackupStorageLocation | null | undefined): string | null {
  const pub = l?.spec?.config?.publicUrl;
  const host = hostOf(pub);
  if (host && (host === 'localhost' || host === '127.0.0.1' || host === '::1'))
    return `The location's public address (${pub}) is this computer's, not the server pod's: the Velero CLI in the pod cannot fetch from it.`;
  return null;
}

/** The order to try, from what the user may do and what the location allows. */
export function transportOrder(l: BackupStorageLocation | null | undefined, can: { download: boolean; exec: boolean }, pageProtocol: string): Transport[] {
  const browserOk = !browserBlock(l, pageProtocol);
  const execOk = !execBlock(l);
  const out: Transport[] = [];
  if (browserOk && can.download) out.push('download');
  if (execOk && can.exec) out.push('exec');
  // A path that cannot work comes last: its reason is shown if all fail.
  if (!browserOk && can.download) out.push('download');
  if (!execOk && can.exec) out.push('exec');
  return out;
}

/** A failed browser fetch in words (a TypeError tells nothing more: unreachable, refused by CORS, or a bad certificate). */
export function fetchFailure(url: string): string {
  const host = hostOf(url) ?? url;
  return `The browser could not fetch from ${host}: it is not reachable from here, its certificate is not trusted, or it does not allow Headlamp's address (CORS). Open ${host} in this browser to check, and allow Headlamp's origin in the bucket's CORS rules.`;
}

/* ---------------------------------------------------------- what they say */

export interface Problems {
  velero: string[];
  cluster: string[];
  namespaces: Record<string, string[]>;
}

export interface Results {
  errors: Problems;
  warnings: Problems;
}

const emptyProblems = (): Problems => ({ velero: [], cluster: [], namespaces: {} });

function problemsOf(x: any): Problems {
  const out = emptyProblems();
  if (!x || typeof x !== 'object') return out;
  out.velero = Array.isArray(x.velero) ? x.velero.map(clean) : [];
  out.cluster = Array.isArray(x.cluster) ? x.cluster.map(clean) : [];
  const ns = x.namespaces ?? x.namespace;
  if (ns && typeof ns === 'object' && !Array.isArray(ns)) for (const [k, v] of Object.entries(ns)) out.namespaces[k] = Array.isArray(v) ? v.map(clean) : [];
  return out;
}

/** describe's " resource: /pods name: /x message: /y" → "resource: pods, name: x: y"; the results file's strings stay. */
function clean(s: unknown): string {
  return String(s)
    .trim()
    .replace(/(\w+): \//g, '$1: ')
    .replace(/^message: /, '')
    .replace(/ message: /, ': ')
    .replace(/ name: /, ', name: ');
}

/** The results file ({errors, warnings}) or describe's JSON (errors, warnings at the top). */
export function resultsOf(json: any): Results {
  return { errors: problemsOf(json?.errors), warnings: problemsOf(json?.warnings) };
}

export function problemCount(p: Problems): number {
  return p.velero.length + p.cluster.length + Object.values(p.namespaces).reduce((n, l) => n + l.length, 0);
}

/** The resource list ({"apps/v1/Deployment": ["ns/name"]}), from its file or describe's status.resourceList. */
export function resourceListOf(json: any): Record<string, string[]> {
  const src = json?.status?.resourceList ?? json;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(src)) if (Array.isArray(v)) out[k] = v.map(String);
  return out;
}

export interface ResourceRow {
  /** "apps/v1/Deployment" */
  gvk: string;
  kind: string;
  namespace: string;
  name: string;
}

export function resourceRows(list: Record<string, string[]>): ResourceRow[] {
  const rows: ResourceRow[] = [];
  for (const [gvk, items] of Object.entries(list)) {
    const kind = gvk.split('/').pop() ?? gvk;
    for (const it of items) {
      const slash = it.indexOf('/');
      rows.push(slash >= 0 ? { gvk, kind, namespace: it.slice(0, slash), name: it.slice(slash + 1) } : { gvk, kind, namespace: '', name: it });
    }
  }
  return rows;
}

/** Counts by namespace ('' = cluster objects), biggest first. */
export function byNamespace(rows: ResourceRow[]): { namespace: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.namespace, (m.get(r.namespace) ?? 0) + 1);
  return [...m.entries()].map(([namespace, count]) => ({ namespace, count })).sort((a, b) => b.count - a.count || a.namespace.localeCompare(b.namespace));
}

export type VolumeHow = 'snapshot-and-copy' | 'snapshot' | 'file-copy' | 'native' | 'skipped';

export interface VolumeRow {
  namespace: string;
  pvc: string;
  how: VolumeHow;
  /** succeeded, failed, in progress… as Velero says. */
  result?: string;
  bytes?: number;
  detail?: string;
}

/** The volume details file (BackupVolumeInfos: a list of VolumeInfo). */
export function volumesFromInfos(json: any): VolumeRow[] {
  const list: any[] = Array.isArray(json) ? json : [];
  return list.map(v => {
    const how: VolumeHow = v.skipped
      ? 'skipped'
      : v.backupMethod === 'PodVolumeBackup'
      ? 'file-copy'
      : v.backupMethod === 'NativeSnapshot'
      ? 'native'
      : v.snapshotDataMoved
      ? 'snapshot-and-copy'
      : 'snapshot';
    const info = v.snapshotDataMovementInfo ?? v.pvbInfo ?? v.csiSnapshotInfo ?? v.nativeSnapshotInfo ?? {};
    return {
      namespace: v.pvcNamespace ?? '',
      pvc: v.pvcName ?? v.pvName ?? '',
      how,
      result: v.result ?? (v.skipped ? 'skipped' : undefined),
      bytes: info.size ?? v.snapshotDataMovementInfo?.size ?? undefined,
      detail: v.skippedReason ?? (info.snapshotHandle ? `snapshot ${info.snapshotHandle}` : info.uploaderType ? `${info.uploaderType}` : undefined),
    };
  });
}

/** describe's status.backupVolumes. */
export function volumesFromDescribe(json: any): VolumeRow[] {
  const bv = json?.status?.backupVolumes ?? {};
  const rows: VolumeRow[] = [];
  const split = (k: string) => {
    const i = k.indexOf('/');
    return i >= 0 ? { namespace: k.slice(0, i), pvc: k.slice(i + 1) } : { namespace: '', pvc: k };
  };
  if (bv.csiSnapshots && typeof bv.csiSnapshots === 'object')
    for (const [k, v] of Object.entries<any>(bv.csiSnapshots)) {
      const dm = v?.dataMovement;
      const sn = v?.snapshot;
      rows.push({
        ...split(k),
        how: dm ? 'snapshot-and-copy' : 'snapshot',
        result: (dm ?? sn)?.result,
        bytes: dm?.size ?? sn?.['snapshotSize(bytes)'],
        detail: dm ? dm.dataMover : sn?.csiDriver,
      });
    }
  if (bv.podVolumeBackups && typeof bv.podVolumeBackups === 'object')
    for (const [k, v] of Object.entries<any>(bv.podVolumeBackups)) rows.push({ ...split(k), how: 'file-copy', result: v?.phase ?? v?.result, detail: v?.uploaderType });
  if (bv.nativeSnapshots && typeof bv.nativeSnapshots === 'object')
    for (const [k, v] of Object.entries<any>(bv.nativeSnapshots)) rows.push({ ...split(k), how: 'native', result: v?.result });
  return rows;
}

/* -------------------------------------------------------------------- logs */

export interface LogLine {
  time?: string;
  level?: string;
  msg: string;
  /** Other key=value fields (logSource, backup, resource…). */
  fields: Record<string, string>;
  raw: string;
}

/** One logrus text line: time="…" level=info msg="…" key=value. */
export function parseLogLine(raw: string): LogLine {
  const fields: Record<string, string> = {};
  const re = /(\w[\w.-]*)=("(?:[^"\\]|\\.)*"|\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    let v = m[2];
    if (v.startsWith('"')) {
      try {
        v = JSON.parse(v);
      } catch {
        v = v.slice(1, -1);
      }
    }
    fields[m[1]] = v;
  }
  const { time, level, msg, ...rest } = fields;
  return { time, level, msg: msg ?? raw, fields: rest, raw };
}

/** Drops terminal colour codes (the CLI's describe output). */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*m/g, '');
}
