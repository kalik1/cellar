/*
 * The Kubernetes channel framing of a `v4.channel.k8s.io` exec WebSocket
 * (from Cairn's model/exec.ts): Cellar runs the Velero CLI in the server
 * pod with it (src/api/artifacts.ts).
 *
 * Frames are binary: the first byte is the channel (0 stdin, 1 stdout,
 * 2 stderr, 3 error/status), the rest is data. The status frame carries a
 * metav1.Status ({"status":"Success"} or a Failure with the exit code).
 */

export const STDIN = 0;
export const STDOUT = 1;
export const STDERR = 2;
export const STATUS = 3;

const enc = new TextEncoder();

/** Channel and bytes of a received frame (ArrayBuffer, typed array or string). */
export function splitFrame(data: unknown): { channel: number; bytes: Uint8Array } | null {
  let u: Uint8Array;
  if (data instanceof ArrayBuffer) u = new Uint8Array(data);
  else if (ArrayBuffer.isView(data)) u = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else if (typeof data === 'string') u = enc.encode(data);
  else return null;
  if (u.length === 0) return null;
  return { channel: u[0], bytes: u.subarray(1) };
}

/** Accumulates stdout/stderr/status frames of one exec. */
export class ExecCollector {
  private out: Uint8Array[] = [];
  private errs: Uint8Array[] = [];
  status: any = null;
  frames = 0;

  push(data: unknown) {
    const f = splitFrame(data);
    if (!f) return;
    this.frames++;
    if (f.channel === STDOUT) this.out.push(f.bytes.slice());
    else if (f.channel === STDERR) this.errs.push(f.bytes.slice());
    else if (f.channel === STATUS) {
      const txt = new TextDecoder().decode(f.bytes);
      try {
        this.status = JSON.parse(txt);
      } catch {
        this.status = { status: 'Failure', message: txt };
      }
    }
  }

  private join(parts: Uint8Array[]): string {
    const len = parts.reduce((n, p) => n + p.length, 0);
    const all = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    return new TextDecoder().decode(all);
  }

  stdout(): string {
    return this.join(this.out);
  }

  stderr(): string {
    return this.join(this.errs);
  }

  /** The exit code from the status frame (0 on Success, null when unknown). */
  exitCode(): number | null {
    if (!this.status) return null;
    if (this.status.status === 'Success') return 0;
    const cause = this.status.details?.causes?.find((c: any) => c.reason === 'ExitCode');
    return cause ? Number(cause.message) : -1;
  }
}
