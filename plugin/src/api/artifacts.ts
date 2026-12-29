/*
 * Reading the files Velero keeps next to a backup or restore (logs,
 * results, resource lists, volume details, item operations, contents):
 * one entry point, readArtifact, that tries the ways the user and the
 * location allow, in the order src/model/artifacts.ts picks, and says why
 * each one that failed failed (ADR-0002).
 *
 * - download: create a DownloadRequest, wait for Velero to sign the URL,
 *   fetch it in the browser, gunzip it (DecompressionStream).
 * - exec: run the Velero CLI in the server pod over an exec WebSocket
 *   opened like Headlamp's own (its auth), argv only (the image has no
 *   shell), stdout collected.
 *
 * What failed for a location is remembered for the session, so the next
 * read goes straight to the way that works.
 */

import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { browserBlock,execArgs, execBlock, fetchFailure, KINDS, signedAddress, stripAnsi, Transport, transportOrder } from '../model/artifacts';
import { ExecCollector } from '../model/execFrames';
import { BackupStorageLocation, DownloadRequest, DownloadTargetKind, Obj } from '../model/types';
import { currentCluster, errorText, kget, kpost, objPath } from './client';

export interface ArtifactContext {
  /** Velero's namespace. */
  ns: string;
  /** The storage location the backup (or the restore's backup) lives in. */
  location: BackupStorageLocation | null;
  can: { download: boolean; exec: boolean };
  /** The role's answers are in (false while Cellar still asks): nothing is read before, so no request is refused. */
  known?: boolean;
}

export interface Artifact {
  via: Transport;
  /** Text (logs, JSON) or raw bytes (the contents tarball). */
  text?: string;
  bytes?: Uint8Array;
  /** Parsed JSON for JSON kinds (exec: the CLI's describe output). */
  json?: any;
  /** The exec path gives describe's JSON, not the file: normalisers take either. */
  shape: 'file' | 'describe';
  /** Why the other way is not available (or failed), for the note under the file. */
  others?: { via: Transport | 'role'; text: string }[];
}

/** Why a way did not work: the way, the role, or an error that belongs to neither (a bug, a lost connection). */
export type ReasonVia = Transport | 'role' | 'error';

export class ArtifactUnavailable extends Error {
  /** Why each way did not work, in words. */
  reasons: { via: ReasonVia; text: string }[];
  /** No way was tried: the role allows none (plan() denied both). Trying again would not help. */
  roleOnly: boolean;
  constructor(what: string, reasons: { via: ReasonVia; text: string }[], roleOnly = false) {
    super(`Cellar could not read ${what}.`);
    this.reasons = reasons;
    this.roleOnly = roleOnly;
  }
}

/* --------------------------------------------------------------- download */

const sleep = (ms: number) => new Promise(r => window.setTimeout(r, ms));

/** Creates a DownloadRequest and waits (30 s at most) for Velero to sign the URL. */
export async function downloadUrl(ns: string, kind: DownloadTargetKind, name: string): Promise<string> {
  const dr = await kpost<DownloadRequest>(objPath('velero.io/v1', 'downloadrequests', undefined, ns), {
    apiVersion: 'velero.io/v1',
    kind: 'DownloadRequest',
    metadata: { generateName: `${name.slice(0, 40)}-`, namespace: ns, labels: { 'cellar.magesgate.com/made-by': 'cellar' } },
    spec: { target: { kind, name } },
  });
  const path = objPath('velero.io/v1', 'downloadrequests', dr.metadata.name, ns);
  for (let i = 0; i < 60; i++) {
    await sleep(i < 10 ? 250 : 500);
    const got = await kget<DownloadRequest>(path);
    if (got.status?.downloadURL) return got.status.downloadURL;
    if (got.status?.phase === 'Failed') throw new Error(got.status.message || 'Velero could not sign a download URL');
  }
  throw new Error('Velero did not sign a download URL in 30 seconds: is its server running?');
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const DS = (window as any).DecompressionStream;
  if (!DS) throw new Error('This browser cannot unpack gzip (DecompressionStream): use a current browser');
  const stream = new Blob([bytes]).stream().pipeThrough(new DS('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function viaDownload(ctx: ArtifactContext, kind: DownloadTargetKind, name: string): Promise<Artifact> {
  const url = await downloadUrl(ctx.ns, kind, name);
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit' });
  } catch {
    throw new Error(fetchFailure(url));
  }
  if (res.status === 404) throw new Error(`The storage location has no ${KINDS[kind].words} of ${name} (Velero may not have written it yet).`);
  if (!res.ok) throw new Error(`The storage location answered ${res.status} ${res.statusText}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  if (!KINDS[kind].gzip) return { via: 'download', bytes: raw, shape: 'file' };
  const text = new TextDecoder().decode(await gunzip(raw));
  return { via: 'download', text, json: KINDS[kind].json ? JSON.parse(text) : undefined, shape: 'file' };
}

/* ------------------------------------------------------------------- exec */

const running = (p: any) => p?.status?.phase === 'Running' && !p.metadata?.deletionTimestamp && (p.status?.containerStatuses ?? []).every((c: any) => c.ready);

/** The server pod: label name=velero (Helm chart, `velero install`), a running container named velero. */
export async function serverPod(ns: string): Promise<Obj | null> {
  try {
    const list = await kget<{ items?: Obj[] }>(`/api/v1/namespaces/${ns}/pods`, { labelSelector: 'name=velero' });
    return (list.items ?? []).find(p => running(p) && (p.spec?.containers ?? []).some((c: any) => c.name === 'velero')) ?? null;
  } catch {
    return null;
  }
}

/** Runs the Velero CLI in the server pod: stdout, stderr, exit code. Never retried (a command may not be idempotent). */
export function execVelero(ns: string, pod: string, args: string[], timeoutMs = 60000): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const cmd = ['/velero', ...args].map(c => `&command=${encodeURIComponent(c)}`).join('');
  const path = `/api/v1/namespaces/${ns}/pods/${pod}/exec?container=velero${cmd}&stdin=false&stdout=true&stderr=true&tty=false`;
  return new Promise((resolve, reject) => {
    const col = new ExecCollector();
    let done = false;
    let handle: { cancel: () => void } | null = null;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        handle?.cancel();
      } catch {
        /* closed */
      }
      if (err) reject(err);
      else resolve({ stdout: col.stdout(), stderr: col.stderr(), code: col.exitCode() });
    };
    const timer = window.setTimeout(() => finish(new Error('The Velero CLI did not answer in time')), timeoutMs);
    handle = (ApiProxy as any).stream(
      path,
      (data: unknown) => {
        col.push(data);
        if (col.status) window.setTimeout(() => finish(), 50);
      },
      {
        isJson: false,
        additionalProtocols: ['v4.channel.k8s.io'],
        reconnectOnFailure: false,
        failCb: () => (col.frames ? finish() : finish(new Error(`The exec in pod ${ns}/${pod} was refused or the pod is gone`))),
        cluster: currentCluster(),
      }
    );
  });
}

/* At most two CLI runs at once (each is a process in the server pod), and a run's answer kept five minutes. */
const MAX_EXECS = 2;
let execs = 0;
const queue: (() => void)[] = [];
function slot(): Promise<() => void> {
  return new Promise(resolve => {
    const take = () => {
      execs++;
      resolve(() => {
        execs--;
        queue.shift()?.();
      });
    };
    if (execs < MAX_EXECS) take();
    else queue.push(take);
  });
}

const TTL = 5 * 60_000;
const execCache = new Map<string, { at: number; p: Promise<{ stdout: string; stderr: string; code: number | null }> }>();

async function cliRun(ns: string, args: string[]) {
  const k = `${currentCluster()}|${ns}|${args.join(' ')}`;
  const hit = execCache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = (async () => {
    const pod = await serverPod(ns);
    if (!pod) throw new Error(`No running Velero server pod in ${ns} to run the CLI in.`);
    const release = await slot();
    try {
      return await execVelero(ns, pod.metadata.name, args);
    } finally {
      release();
    }
  })();
  execCache.set(k, { at: Date.now(), p });
  p.then(r => r.code !== 0 && execCache.delete(k), () => execCache.delete(k));
  return p;
}

async function viaExec(ctx: ArtifactContext, kind: DownloadTargetKind, name: string): Promise<Artifact> {
  const args = execArgs(kind, name);
  if (!args) throw new Error(`The Velero CLI cannot give ${KINDS[kind].words}: only a download through the storage location can.`);
  const r = await cliRun(ctx.ns, args);
  if (r.code !== 0) {
    const why = stripAnsi(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ');
    throw new Error(`The Velero CLI in the server pod failed${why ? `: ${why}` : ''}`);
  }
  const text = stripAnsi(r.stdout);
  return { via: 'exec', text, json: KINDS[kind].json ? JSON.parse(text) : undefined, shape: KINDS[kind].json ? 'describe' : 'file' };
}

/* ----------------------------------------------------------------- facade */

/** What failed for a location this session: tried later, after the other way. */
const failed = new Map<string, Set<Transport>>();
const key = (ctx: ArtifactContext) => `${currentCluster()}|${ctx.ns}|${ctx.location?.metadata.name ?? ''}|${signedAddress(ctx.location) ?? ''}`;

/** The ways to try, in order, and the reasons for the ways the user may not use. */
export function plan(ctx: ArtifactContext): { order: Transport[]; denied: { via: 'role'; text: string }[] } {
  const proto = typeof window !== 'undefined' ? window.location.protocol : 'https:';
  let order = transportOrder(ctx.location, ctx.can, proto);
  const bad = failed.get(key(ctx));
  if (bad) order = [...order.filter(t => !bad.has(t)), ...order.filter(t => bad.has(t))];
  const denied: { via: 'role'; text: string }[] = [];
  if (!ctx.can.download && !ctx.can.exec)
    denied.push({
      via: 'role',
      text: "Reading a backup's files needs the cellar-admin role: they are read through Velero downloads (or its CLI in the server pod), which also give access to what a backup holds, Secrets included.",
    });
  else if (!ctx.can.download) denied.push({ via: 'role', text: 'Downloading through the storage location needs the right to create DownloadRequests (cellar-admin).' });
  else if (!ctx.can.exec) denied.push({ via: 'role', text: "Running the Velero CLI in the server pod needs exec in Velero's namespace (cellar-admin)." });
  return { order, denied };
}

/** Files already read: the files of a finished backup or restore do not change. */
const fileCache = new Map<string, { at: number; a: Artifact }>();

/** Reads one file of a backup or restore, the way that works (kept five minutes). */
export async function readArtifact(ctx: ArtifactContext, kind: DownloadTargetKind, name: string): Promise<Artifact> {
  const fk = `${key(ctx)}|${kind}|${name}`;
  const hit = fileCache.get(fk);
  if (hit && Date.now() - hit.at < TTL) return hit.a;
  const a = await readFresh(ctx, kind, name);
  fileCache.set(fk, { at: Date.now(), a });
  return a;
}

/** Forgets what was read (Try again). */
export function forgetArtifacts(): void {
  fileCache.clear();
  execCache.clear();
}

async function readFresh(ctx: ArtifactContext, kind: DownloadTargetKind, name: string): Promise<Artifact> {
  const { order, denied } = plan(ctx);
  const reasons: { via: Transport | 'role'; text: string }[] = [];
  const proto = window.location.protocol;
  for (const via of order) {
    // A way that cannot work from here is explained, not tried (no DownloadRequest for nothing).
    const blocked = via === 'download' ? browserBlock(ctx.location, proto) : execBlock(ctx.location);
    if (blocked) {
      reasons.push({ via, text: blocked });
      continue;
    }
    try {
      const a = await (via === 'download' ? viaDownload(ctx, kind, name) : viaExec(ctx, kind, name));
      // Why the other way is not the one used: its block, the role, or its failure just now.
      const other: Transport = via === 'download' ? 'exec' : 'download';
      const otherBlock = other === 'download' ? browserBlock(ctx.location, proto) : execBlock(ctx.location);
      const otherRole = denied.find(d => d.text.includes(other === 'download' ? 'DownloadRequests' : 'CLI'));
      const others = [...reasons.filter(r => r.via === other), ...(otherRole ? [otherRole] : []), ...(!reasons.some(r => r.via === other) && otherBlock && !otherRole ? [{ via: other, text: otherBlock }] : [])];
      return { ...a, others };
    } catch (e) {
      const k = key(ctx);
      if (!failed.has(k)) failed.set(k, new Set());
      failed.get(k)!.add(via);
      reasons.push({ via, text: e instanceof Error ? e.message : errorText(e) });
    }
  }
  throw new ArtifactUnavailable(`${KINDS[kind].words} of ${name}`, [...reasons, ...denied], order.length === 0 && reasons.length === 0 && denied.length > 0);
}

export interface ArtifactState {
  loading: boolean;
  data: Artifact | null;
  error: ArtifactUnavailable | null;
  reload: () => void;
}

/** A file of a backup or restore, read when `enabled` (a tab opened), kept while mounted. */
export function useArtifact(ctx: ArtifactContext | null, kind: DownloadTargetKind, name: string, enabled = true): ArtifactState {
  const [gen, setGen] = React.useState(0);
  const [st, setSt] = React.useState<{ loading: boolean; data: Artifact | null; error: ArtifactUnavailable | null }>({ loading: false, data: null, error: null });
  const sig = ctx ? `${ctx.ns}|${ctx.location?.metadata.name}|${ctx.can.download}|${ctx.can.exec}|${ctx.known !== false}` : '';
  React.useEffect(() => {
    if (!ctx || !enabled) return;
    if (ctx.known === false) {
      setSt({ loading: true, data: null, error: null });
      return;
    }
    let alive = true;
    setSt({ loading: true, data: null, error: null });
    readArtifact(ctx, kind, name).then(
      data => alive && setSt({ loading: false, data, error: null }),
      e => alive && setSt({ loading: false, data: null, error: e instanceof ArtifactUnavailable ? e : new ArtifactUnavailable(KINDS[kind].words, [{ via: 'error', text: String(e?.message ?? e) }]) })
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, kind, name, enabled, gen]);
  const reload = React.useCallback(() => {
    forgetArtifacts();
    setGen(g => g + 1);
  }, []);
  return { ...st, reload };
}

/** Saves text or bytes as a file in the browser. */
export function saveFile(name: string, content: string | Uint8Array, type = 'text/plain'): void {
  const blob = new Blob([content as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
