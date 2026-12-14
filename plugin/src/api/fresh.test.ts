import { schedule } from '../model/testing';
import { forgetWrites, freshen, FRESH_TTL, refetchAll, refetchKey, refetchKind, rememberWrite } from './fresh';
import { lookupFrom } from './lookup';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const s = (rv: string, paused = false) => ({ ...schedule('nightly', '0 2 * * *', { created: '2026-12-01T00:00:00Z', paused }), metadata: { name: 'nightly', namespace: 'velero', resourceVersion: rv } });

describe('recent writes over polled lists', () => {
  beforeEach(() => forgetWrites());

  it('shows the written object until the list holds that version', () => {
    rememberWrite(s('12', true), s('10'), false, NOW);
    expect(freshen('Schedule', [s('10')], NOW + 1000)[0].spec?.paused).toBe(true);
    expect(freshen('Schedule', [s('12', true)], NOW + 1000)[0].metadata.resourceVersion).toBe('12');
    expect(freshen('Schedule', [s('13')], NOW + 1000)[0].metadata.resourceVersion).toBe('13');
  });

  it('adds what was created and hides what was deleted', () => {
    rememberWrite(s('20'), s(''), false, NOW);
    expect(freshen('Schedule', [], NOW).length).toBe(1);
    rememberWrite(null, s('20'), true, NOW);
    expect(freshen('Schedule', [s('20')], NOW)).toEqual([]);
  });

  it('forgets after three minutes (longer than the slowest poll), and never keeps a Secret', () => {
    rememberWrite(s('12', true), s('10'), false, NOW);
    expect(freshen('Schedule', [s('10')], NOW + 121_000)[0].spec?.paused).toBe(true);
    expect(freshen('Schedule', [s('10')], NOW + FRESH_TTL + 1)[0].spec?.paused).toBeFalsy();
    rememberWrite({ kind: 'Secret', metadata: { name: 'x', namespace: 'velero' }, data: { a: 'b' } }, { kind: 'Secret', metadata: { name: 'x', namespace: 'velero' } }, false, NOW);
    expect(freshen('Secret', [], NOW)).toEqual([]);
  });

  it('tasks still see the cluster: after a remembered delete, the lookup returns the listed object', () => {
    // A Restore with its finalizer stays while its location is unavailable: "Deleted" must come from the cluster.
    rememberWrite(null, s('20'), true, NOW);
    const listed = [s('20')];
    expect(freshen('Schedule', listed, NOW)).toEqual([]);
    // useVelero() builds `get` from the lists before the recent writes are laid over them.
    const get = lookupFrom(new Map([['Schedule', { items: listed, loaded: true, error: null }]]));
    expect(get('Schedule', 'velero', 'nightly')?.metadata.name).toBe('nightly');
  });

  it('shows an object made again under a deleted name (another uid)', () => {
    const old = { ...s('20'), metadata: { ...s('20').metadata, uid: 'a' } };
    const again = { ...s('30'), metadata: { ...s('30').metadata, uid: 'b' } };
    rememberWrite(null, old, true, NOW);
    expect(freshen('Schedule', [old], NOW)).toEqual([]);
    expect(freshen('Schedule', [again], NOW)).toEqual([again]);
  });

  it("lays a write over the list of its namespace only", () => {
    rememberWrite(s('20'), s(''), false, NOW);
    expect(freshen('Schedule', [], NOW, 'velero').length).toBe(1);
    expect(freshen('Schedule', [], NOW, 'other')).toEqual([]);
  });

  it('asks for the list of the written kind again, and for every list on refresh', () => {
    expect(refetchKey('Schedule')).toBe('');
    rememberWrite(s('12', true), s('10'), false, NOW);
    const afterWrite = refetchKey('Schedule');
    expect(afterWrite).not.toBe('');
    expect(refetchKey('ConfigMap')).toBe('');
    refetchKind('ConfigMap');
    expect(refetchKey('ConfigMap')).not.toBe('');
    refetchAll();
    expect(refetchKey('Schedule')).not.toBe(afterWrite);
    expect(refetchKey('Namespace')).not.toBe('');
  });
});
