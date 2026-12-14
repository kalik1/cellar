import { parseCron } from './cron';
import { cronOf, cronPresets, repeatProblem, whenOf } from './cronBuilder';

describe('cronOf: the builder writes what Velero parses', () => {
  it('writes each shape', () => {
    expect(cronOf({ repeat: { kind: 'minutes', every: 15 }, tz: 'UTC' })).toBe('*/15 * * * *');
    expect(cronOf({ repeat: { kind: 'hours', every: 1, minute: 0 }, tz: 'UTC' })).toBe('0 * * * *');
    expect(cronOf({ repeat: { kind: 'hours', every: 6, minute: 30 }, tz: 'UTC' })).toBe('30 */6 * * *');
    expect(cronOf({ repeat: { kind: 'days', days: [], hour: 2, minute: 0 }, tz: 'UTC' })).toBe('0 2 * * *');
    expect(cronOf({ repeat: { kind: 'days', days: [5, 1, 2, 3, 4], hour: 2, minute: 5 }, tz: 'UTC' })).toBe('5 2 * * 1-5');
    expect(cronOf({ repeat: { kind: 'days', days: [0, 6], hour: 3, minute: 0 }, tz: 'UTC' })).toBe('0 3 * * 0,6');
    expect(cronOf({ repeat: { kind: 'month', day: 1, hour: 4, minute: 0 }, tz: 'UTC' })).toBe('0 4 1 * *');
    expect(cronOf({ repeat: { kind: 'interval', duration: '6h' }, tz: 'UTC' })).toBe('@every 6h');
  });

  it('names the zone with CRON_TZ, unless UTC', () => {
    expect(cronOf({ repeat: { kind: 'days', days: [], hour: 2, minute: 0 }, tz: 'Europe/Rome' })).toBe('CRON_TZ=Europe/Rome 0 2 * * *');
  });

  it('every preset parses as Velero does', () => {
    for (const p of [...cronPresets(), ...cronPresets('Europe/Rome')]) expect(parseCron(cronOf(p.when)).ok, p.words).toBe(true);
  });
});

describe('whenOf: reads a schedule back', () => {
  it('round-trips every shape', () => {
    for (const text of ['*/15 * * * *', '0 * * * *', '30 */6 * * *', '0 2 * * *', '5 2 * * 1-5', '0 3 * * 0,6', '0 4 1 * *', '@every 6h', 'CRON_TZ=Europe/Rome 0 2 * * *'])
      expect(cronOf(whenOf(text)), text).toBe(text);
  });

  it('reads the zone', () => {
    expect(whenOf('CRON_TZ=Europe/Rome 0 2 * * *')).toEqual({ repeat: { kind: 'days', days: [], hour: 2, minute: 0 }, tz: 'Europe/Rome' });
    expect(whenOf('TZ=Asia/Tokyo 0 2 * * *').tz).toBe('Asia/Tokyo');
  });

  it('keeps anything else as a raw cron, the text untouched', () => {
    for (const text of ['0 2 1-7 * 0', '*/5 9-17 * * 1-5', '@daily', '0 0 1 1 *', 'not a cron']) expect(whenOf(text).repeat, text).toEqual({ kind: 'cron', text });
  });
});

describe('repeatProblem', () => {
  it('refuses what Velero cannot run', () => {
    expect(repeatProblem({ kind: 'minutes', every: 0 })).toBeTruthy();
    expect(repeatProblem({ kind: 'days', days: [], hour: 24, minute: 0 })).toBeTruthy();
    expect(repeatProblem({ kind: 'interval', duration: '30s' })).toMatch(/minute/);
    expect(repeatProblem({ kind: 'interval', duration: '6 hours' })).toMatch(/duration/);
    expect(repeatProblem({ kind: 'month', day: 31, hour: 1, minute: 0 })).toBeNull();
  });
});
