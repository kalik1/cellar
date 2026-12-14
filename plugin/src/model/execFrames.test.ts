import { ExecCollector, splitFrame, STATUS, STDERR, STDOUT } from './execFrames';

const frame = (ch: number, text: string) => {
  const b = new TextEncoder().encode(text);
  const out = new Uint8Array(b.length + 1);
  out[0] = ch;
  out.set(b, 1);
  return out.buffer;
};

describe('exec frames', () => {
  it('collects stdout, stderr and the exit code', () => {
    const c = new ExecCollector();
    c.push(frame(STDOUT, 'time="x" level=info msg="a"\n'));
    c.push(frame(STDOUT, 'second\n'));
    c.push(frame(STDERR, 'warn'));
    c.push(frame(STATUS, '{"status":"Failure","details":{"causes":[{"reason":"ExitCode","message":"1"}]}}'));
    expect(c.stdout()).toBe('time="x" level=info msg="a"\nsecond\n');
    expect(c.stderr()).toBe('warn');
    expect(c.exitCode()).toBe(1);
    expect(splitFrame('')).toBeNull();
  });
});
