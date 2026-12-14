import { backup, ns, obj, schedule } from '../model/testing';
import { protectionOf } from './protection';

describe('protectionOf (details sections)', () => {
  const backups = [
    backup('shop-1', { at: '2026-12-13T02:00:00Z', ns: ['shop'] }),
    backup('shop-2', { at: '2026-12-14T02:00:00Z', ns: ['shop'], phase: 'Failed' }),
    backup('apps', { at: '2026-12-14T03:00:00Z', ns: ['shop'], spec: { labelSelector: { matchLabels: { app: 'x' } } } }),
    backup('all', { at: '2026-12-12T00:00:00Z', ns: ['*'] }),
  ];
  const schedules = [schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', ns: ['shop'] }), schedule('paused', '0 3 * * *', { created: '2026-12-01T00:00:00Z', ns: ['*'], paused: true })];

  it('a namespace: unpaused schedules, the newest whole recovery point', () => {
    const p = protectionOf(ns('shop'), backups, schedules);
    expect(p.schedules.map(x => [x.s.metadata.name, x.paused])).toEqual([
      ['nightly', false],
      ['paused', true],
    ]);
    expect(p.last?.metadata.name).toBe('shop-1');
  });

  it('a PVC: its namespace', () => {
    const p = protectionOf(obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'wiki' } }), backups, schedules);
    expect(p.ns).toBe('wiki');
    expect(p.schedules.map(x => x.s.metadata.name)).toEqual(['paused']);
    expect(p.last?.metadata.name).toBe('all');
  });

  it('a backup older than the object cannot hold it', () => {
    const late = obj('PersistentVolumeClaim', 'data', { metadata: { name: 'data', namespace: 'wiki', creationTimestamp: '2026-12-13T00:00:00Z' } });
    expect(protectionOf(late, backups, schedules).last).toBeUndefined();
  });
});
