/*
 * Data movement (DataUploads, DataDownloads, PodVolumeBackups,
 * PodVolumeRestores) as one list of transfers, the node strip of the Data
 * movement screen, and why a transfer waits, as the node agent's
 * controllers run them at v1.19.0 (pkg/controller/data_upload_controller.go
 * and its siblings):
 *
 * - New: waits for a node agent to accept it; at most prepareQueueLength
 *   transfers (5 by default) are being prepared at once.
 * - Accepted: a node agent accepted it and prepares the volume (a
 *   volume from the snapshot, or the pod's volume, and a data mover pod).
 *   It is canceled when preparing fails or takes longer than the node
 *   agent's --data-mover-prepare-timeout (30 minutes by default). A
 *   download whose claim's class binds at first use first waits for a pod
 *   that uses it, and its node agent starts no other download meanwhile
 *   (restoreWait.ts).
 * - Prepared: the data mover pod is ready on a node; it waits for a free
 *   slot there (loadConcurrency per node, 1 by default).
 * - InProgress: copying; Canceling, Canceled, Completed, Failed.
 *
 * spec.cancel: true asks the node agent to stop. Velero then marks the
 * transfer Canceled; its backup or restore ends PartiallyFailed with that
 * volume's data missing. `incrementalBytes` reports the full size on
 * incremental runs: never shown as uploaded.
 */

import { listWords } from './format';
import { TRANSFER_FINAL } from './phase';
import { waitingFor, WaitingVolume, wayOut } from './restoreWait';
import { LABELS, Obj } from './types';

export type TransferKind = 'DataUpload' | 'DataDownload' | 'PodVolumeBackup' | 'PodVolumeRestore';

export const TRANSFER_WORDS: Record<TransferKind, { noun: string; side: 'backup' | 'restore'; how: string }> = {
  DataUpload: { noun: 'Upload', side: 'backup', how: 'Snapshot and copy' },
  DataDownload: { noun: 'Download', side: 'restore', how: 'Snapshot and copy' },
  PodVolumeBackup: { noun: 'File copy', side: 'backup', how: 'File copy' },
  PodVolumeRestore: { noun: 'File restore', side: 'restore', how: 'File copy' },
};

export interface Transfer {
  kind: TransferKind;
  obj: Obj;
  name: string;
  phase: string;
  /** The node that runs (or accepted) it. */
  node?: string;
  /** The backup or restore it belongs to (label). */
  owner?: string;
  /** What is copied: "shop/data" or "shop/db-0, volume data". */
  target: string;
  dataMover?: string;
  bytesDone?: number;
  totalBytes?: number;
  accepted?: number;
  started?: number;
  finished?: number;
  message?: string;
  cancel: boolean;
  running: boolean;
  final: boolean;
}

const t = (s: string | undefined) => (s ? Date.parse(s) : undefined);

export function toTransfer(kind: TransferKind, o: Obj): Transfer {
  const s = o.status ?? {};
  const sp = o.spec ?? {};
  const target =
    kind === 'DataUpload'
      ? `${sp.sourceNamespace ?? ''}/${sp.sourcePVC ?? ''}`
      : kind === 'DataDownload'
      ? `${sp.targetVolume?.namespace ?? ''}/${sp.targetVolume?.pvc ?? ''}`
      : `${sp.pod?.namespace ?? ''}/${sp.pod?.name ?? ''}, volume ${sp.volume ?? ''}`;
  const phase: string = s.phase || 'New';
  const owner = TRANSFER_WORDS[kind].side === 'backup' ? o.metadata.labels?.[LABELS.backupName] : o.metadata.labels?.[LABELS.restoreName];
  return {
    kind,
    obj: o,
    name: o.metadata.name,
    phase,
    node: s.node || s.acceptedByNode || sp.node || undefined,
    owner,
    target,
    dataMover: sp.datamover || (kind === 'PodVolumeBackup' || kind === 'PodVolumeRestore' ? sp.uploaderType : undefined),
    bytesDone: s.progress?.bytesDone,
    totalBytes: s.progress?.totalBytes,
    accepted: t(s.acceptedTimestamp),
    started: t(s.startTimestamp),
    finished: t(s.completionTimestamp),
    message: s.message,
    cancel: !!sp.cancel,
    running: ['Accepted', 'Prepared', 'InProgress', 'Canceling'].includes(phase),
    final: TRANSFER_FINAL.includes(phase),
  };
}

/** Every transfer of the four kinds, newest first. */
export function allTransfers(l: { dataUploads: Obj[]; dataDownloads: Obj[]; podVolumeBackups: Obj[]; podVolumeRestores: Obj[] }): Transfer[] {
  const out = [
    ...l.dataUploads.map(o => toTransfer('DataUpload', o)),
    ...l.dataDownloads.map(o => toTransfer('DataDownload', o)),
    ...l.podVolumeBackups.map(o => toTransfer('PodVolumeBackup', o)),
    ...l.podVolumeRestores.map(o => toTransfer('PodVolumeRestore', o)),
  ];
  const at = (x: Transfer) => x.started ?? x.accepted ?? (Date.parse(x.obj.metadata.creationTimestamp ?? '') || 0);
  return out.sort((a, b) => Number(b.final === false) - Number(a.final === false) || at(b) - at(a));
}

/** Bytes per second since it started (null before it copies or without progress). */
export function speedOf(x: Transfer, now: number): number | null {
  if (x.phase !== 'InProgress' || !x.started || !x.bytesDone) return null;
  const s = (now - x.started) / 1000;
  return s > 1 ? x.bytesDone / s : null;
}

export interface NodeLane {
  node: string;
  /** The node agent pod on it is ready (null: no node agent pod there). */
  agent: 'ready' | 'not-ready' | 'none';
  agentPod?: string;
  /** Transfers running there (Accepted, Prepared, InProgress, Canceling). */
  active: Transfer[];
  copying: Transfer[];
  bytesDone: number;
  totalBytes: number;
  /** Bytes per second, all copying transfers together. */
  speed: number;
  /** How many may copy at once there (loadConcurrency). */
  slots: number;
}

const podReady = (p: Obj) => p.status?.phase === 'Running' && (p.status?.conditions ?? []).some((c: any) => c.type === 'Ready' && c.status === 'True');

/** One lane per node: its node agent and the transfers it runs. */
export function nodeLanes(nodes: Obj[], agentPods: Obj[], transfers: Transfer[], now: number, slotsOf: (node: Obj) => number): NodeLane[] {
  const names = new Set([...nodes.map(n => n.metadata.name), ...agentPods.map(p => p.spec?.nodeName).filter(Boolean), ...transfers.filter(x => x.running && x.node).map(x => x.node as string)]);
  return [...names].sort().map(node => {
    const pod = agentPods.find(p => p.spec?.nodeName === node);
    const active = transfers.filter(x => x.running && x.node === node);
    const copying = active.filter(x => x.phase === 'InProgress');
    const nodeObj = nodes.find(n => n.metadata.name === node) ?? ({ metadata: { name: node } } as Obj);
    return {
      node,
      agent: pod ? (podReady(pod) ? 'ready' : 'not-ready') : 'none',
      agentPod: pod?.metadata.name,
      active,
      copying,
      bytesDone: copying.reduce((s, x) => s + (x.bytesDone ?? 0), 0),
      totalBytes: copying.reduce((s, x) => s + (x.totalBytes ?? 0), 0),
      speed: copying.reduce((s, x) => s + (speedOf(x, now) ?? 0), 0),
      slots: slotsOf(nodeObj),
    };
  });
}

/** Why a transfer is not copying yet, in words; null when it copies or is done. */
export function waitReason(x: Transfer, ctx: { agentsReady: number; prepareQueue: number; preparing: number; lanes: NodeLane[]; waiting?: WaitingVolume[]; held?: Set<string> }): string | null {
  if (x.final) return null;
  if (x.cancel && x.phase !== 'Canceling') return 'Asked to cancel: the node agent stops it at its next step.';
  const w = x.kind === 'DataDownload' ? ctx.waiting?.find(y => y.name === x.name) : undefined;
  if (w) return `Waiting for something to use ${waitingFor(w)}. ${wayOut(w, { vms: true, pods: false })} The node agent${w.node ? ` on ${w.node}` : ''} starts no other download meanwhile.`;
  if (x.kind === 'DataDownload' && ctx.held?.has(x.name)) return `Held up behind ${listWords((ctx.waiting ?? []).map(y => `${y.namespace}/${y.pvc}`))}, which nothing uses yet: the node agent starts no other download while it waits for that.`;
  switch (x.phase) {
    case 'New':
      if (!ctx.agentsReady) return 'No node agent is ready to take it.';
      if (ctx.preparing >= ctx.prepareQueue) return `Waiting in the prepare queue: ${ctx.preparing} transfers are being prepared, ${ctx.prepareQueue} at most (prepareQueueLength).`;
      return 'Waiting for a node agent to accept it.';
    case 'Accepted':
      return `Being prepared${x.node ? ` by ${x.node}` : ''}: a volume ${x.kind === 'DataUpload' ? 'from the snapshot' : 'for the data'} and a data mover pod. It is canceled if preparing fails or exceeds the prepare timeout (30 minutes unless the node agent says otherwise).`;
    case 'Prepared': {
      const lane = ctx.lanes.find(l => l.node === x.node);
      if (lane && lane.copying.length >= lane.slots) return `Ready, waiting for a free slot on ${x.node}: ${lane.copying.length} copying, ${lane.slots} at a time (loadConcurrency).`;
      return `Ready on ${x.node ?? 'its node'}, about to copy.`;
    }
    case 'Canceling':
      return 'Canceling.';
    default:
      return null;
  }
}

/** What cancelling a transfer does, in words (the consequences of the change preview). */
export function cancelConsequences(x: Transfer): string[] {
  const side = TRANSFER_WORDS[x.kind].side;
  const owner = x.owner ? `${side} ${x.owner}` : `its ${side}`;
  if (side === 'backup')
    return [
      `Velero stops copying ${x.target} and marks the transfer Canceled.`,
      `The ${owner} ends Partially failed: this volume's data is not in it. Its other volumes and its resources are kept.`,
      'Nothing in the cluster changes: the volume itself is untouched.',
    ];
  return [
    `Velero stops writing ${x.target} and marks the transfer Canceled.`,
    `The ${owner} ends Partially failed: the volume is left incomplete or empty. Delete it and restore again to get the data back.`,
  ];
}

/** A transfer with spec.cancel set. */
export function withCancel(o: Obj): Obj {
  return { ...o, spec: { ...(o.spec ?? {}), cancel: true } };
}
