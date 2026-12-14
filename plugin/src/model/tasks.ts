/*
 * Activity: every operation started from Cellar (a backup started, a
 * backup deleted, a location added…) as a task with its outcome, newest
 * first (Hangar's tasks, Cairn's activity log). The API call may succeed
 * long before the outcome: a task can carry `until`, a condition on the
 * live objects that src/api/tasks.ts checks every few seconds, with a
 * timeout that turns the task into "check it yourself" instead of
 * spinning forever.
 *
 * `until` is generic on purpose (any kind, by phase, gone or present), so
 * a new flow (restores, schedules, locations) adds nothing here.
 *
 * Kept per cluster in localStorage (the last 200).
 */

import { Obj } from './types';

export type TaskStatus = 'running' | 'done' | 'failed' | 'warning';

export interface TaskTarget {
  /** A Kubernetes kind ("Backup", "Restore", "BackupStorageLocation"…). */
  kind: string;
  namespace?: string;
  name: string;
}

export type Until =
  /** The object reaches a phase: one of `done` (success), `warn` (finished with problems) or `failed`. */
  | {
      type: 'phase';
      kind: string;
      namespace: string;
      name: string;
      done: string[];
      warn?: string[];
      failed: string[];
      /** How long the object may be missing before the task fails (the server deleted it, or it never came). */
      missingMs?: number;
    }
  /** The object is gone; `request` (a DeleteBackupRequest) explains a failure. */
  | { type: 'gone'; kind: string; namespace: string; name: string; request?: { kind: string; namespace: string; name: string } }
  /** The object exists. */
  | { type: 'exists'; kind: string; namespace: string; name: string };

export interface Task {
  id: string;
  /** What was asked, with its verb: "Back up nightly-db". */
  title: string;
  target?: TaskTarget;
  /** The API call, for the record ("create Backup velero/x"). */
  detail?: string;
  status: TaskStatus;
  started: number;
  finished?: number;
  /** The API server's or Velero's answer, or the progress in words. */
  message?: string;
  /** 0..100 when known. */
  progress?: number;
  until?: Until;
  /** Give up waiting after this many ms (then: warning). */
  timeoutMs?: number;
}

type Listener = () => void;

const MAX = 200;
export const DEFAULT_TIMEOUT = 30 * 60 * 1000;

export class TaskStore {
  private tasks: Task[] = [];
  private listeners = new Set<Listener>();
  private storageKey = '';

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()) {}

  /** Switches to the task list of a cluster. */
  useCluster(cluster: string) {
    const k = `cellar.tasks.${cluster}`;
    if (k === this.storageKey) return;
    this.storageKey = k;
    try {
      const raw = this.storage?.getItem(k);
      // A task with nothing to wait for that was still running when the page
      // closed will never finish here: say so instead of spinning forever.
      this.tasks = (raw ? (JSON.parse(raw) as Task[]) : []).map(t =>
        t.status === 'running' && !t.until
          ? { ...t, status: 'warning' as const, finished: Date.now(), message: 'Interrupted: the page closed before the answer came. Check the target.' }
          : t
      );
    } catch {
      this.tasks = [];
    }
    this.emit();
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): Task[] => this.tasks;

  add(t: Omit<Task, 'id' | 'started' | 'status'> & Partial<Pick<Task, 'status' | 'started'>>): Task {
    const task: Task = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      started: Date.now(),
      status: 'running',
      timeoutMs: DEFAULT_TIMEOUT,
      ...t,
    };
    this.tasks = [task, ...this.tasks].slice(0, MAX);
    this.save();
    return task;
  }

  update(id: string, patch: Partial<Task>) {
    let changed = false;
    this.tasks = this.tasks.map(t => {
      if (t.id !== id) return t;
      const next = { ...t, ...patch };
      if (next.status !== 'running' && !next.finished) next.finished = Date.now();
      if (JSON.stringify(next) === JSON.stringify(t)) return t;
      changed = true;
      return next;
    });
    if (changed) this.save();
  }

  clearFinished() {
    this.tasks = this.tasks.filter(t => t.status === 'running');
    this.save();
  }

  running(): Task[] {
    return this.tasks.filter(t => t.status === 'running');
  }

  private save() {
    try {
      this.storage?.setItem(this.storageKey, JSON.stringify(this.tasks));
    } catch {
      /* private mode or full storage: tasks stay in memory */
    }
    this.emit();
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export const tasks = new TaskStore();

/** The live objects, as `until` sees them: undefined while that kind is not loaded (or not readable), null when absent. */
export type Lookup = (kind: string, namespace: string, name: string) => Obj | null | undefined;

/** Outcome of an `until` check: null while waiting (no news). */
/** A Velero phase in words, as the screens say it: "PartiallyFailed" → "Partially failed". */
export function phaseWords(ph: string): string {
  // As the phase words of backups and restores say it (model/phase.ts).
  if (ph === 'FailedValidation') return 'Refused by Velero';
  return ph.replace(/([a-z])([A-Z])/g, (_m, a: string, b: string) => `${a} ${b.toLowerCase()}`);
}

export type UntilResult = { status: TaskStatus; message?: string; progress?: number } | null;

/** A readable reason from an object's status: Velero's validation errors, failure reason, message, errors. */
export function statusReason(o: Obj | null | undefined): string | undefined {
  const s = o?.status ?? {};
  const parts: string[] = [];
  if (Array.isArray(s.validationErrors) && s.validationErrors.length) parts.push(s.validationErrors.join('; '));
  if (s.failureReason) parts.push(String(s.failureReason));
  if (Array.isArray(s.errors) && s.errors.length) parts.push(s.errors.join('; '));
  if (!parts.length && typeof s.message === 'string' && s.message) parts.push(s.message);
  return parts.length ? parts.join('. ') : undefined;
}

/** Progress of a Backup, Restore or transfer, 0..100, when its status says. */
export function progressOf(o: Obj | null | undefined): number | undefined {
  const p = o?.status?.progress ?? {};
  const done = p.itemsBackedUp ?? p.itemsRestored ?? p.bytesDone;
  const total = p.totalItems ?? p.totalBytes;
  if (typeof done !== 'number' || typeof total !== 'number' || total <= 0) return undefined;
  return Math.max(0, Math.min(100, (done / total) * 100));
}

/** Checks a task's `until` against the live objects. `elapsedMs` since the task started. */
export function checkUntil(u: Until, get: Lookup, elapsedMs: number): UntilResult {
  switch (u.type) {
    case 'phase': {
      const o = get(u.kind, u.namespace, u.name);
      if (o === undefined) return null;
      if (o === null) return elapsedMs > (u.missingMs ?? 30_000) ? { status: 'failed', message: `The ${u.kind} ${u.name} is gone` } : null;
      const ph: string = o.status?.phase ?? '';
      if (u.done.includes(ph)) return { status: 'done', message: phaseWords(ph), progress: 100 };
      if (u.warn?.includes(ph)) return { status: 'warning', message: statusReason(o) ?? phaseWords(ph) };
      if (u.failed.includes(ph)) return { status: 'failed', message: statusReason(o) ?? phaseWords(ph) };
      return { status: 'running', message: ph ? phaseWords(ph) : undefined, progress: progressOf(o) };
    }
    case 'gone': {
      const o = get(u.kind, u.namespace, u.name);
      if (o === null) return { status: 'done', message: 'Deleted' };
      if (u.request) {
        const r = get(u.request.kind, u.request.namespace, u.request.name);
        const errors: string[] = r?.status?.errors ?? [];
        if (r?.status?.phase === 'Processed' && errors.length) return { status: 'failed', message: errors.join('; ') };
        if (r?.status?.phase) return { status: 'running', message: r.status.phase === 'InProgress' ? 'Deleting' : 'Waiting for Velero' };
      }
      return o === undefined ? null : { status: 'running', message: o.status?.phase === 'Deleting' ? 'Deleting' : undefined };
    }
    case 'exists': {
      const o = get(u.kind, u.namespace, u.name);
      return o ? { status: 'done' } : null;
    }
  }
}

/** One resolver step for every running task (pure: the caller applies the updates). */
export function resolveTasks(list: Task[], get: Lookup, now: number): { id: string; patch: Partial<Task> }[] {
  const out: { id: string; patch: Partial<Task> }[] = [];
  for (const t of list) {
    if (t.status !== 'running' || !t.until) continue;
    const elapsed = now - t.started;
    const r = checkUntil(t.until, get, elapsed);
    if (r && r.status !== 'running') out.push({ id: t.id, patch: { status: r.status, message: r.message, progress: r.progress } });
    else if (t.timeoutMs && elapsed > t.timeoutMs)
      out.push({ id: t.id, patch: { status: 'warning', message: r?.message ? `Not confirmed yet (${r.message})` : 'Not confirmed yet: check the target' } });
    else if (r && (r.progress !== undefined || r.message)) out.push({ id: t.id, patch: { progress: r.progress, ...(r.message ? { message: r.message } : {}) } });
  }
  return out;
}
