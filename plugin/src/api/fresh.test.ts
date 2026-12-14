import { schedule } from '../model/testing';
import { forgetWrites, freshen, rememberWrite } from './fresh';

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

  it('forgets after a minute, and never keeps a Secret', () => {
    rememberWrite(s('12', true), s('10'), false, NOW);
    expect(freshen('Schedule', [s('10')], NOW + 61_000)[0].spec?.paused).toBeFalsy();
    rememberWrite({ kind: 'Secret', metadata: { name: 'x', namespace: 'velero' }, data: { a: 'b' } }, { kind: 'Secret', metadata: { name: 'x', namespace: 'velero' } }, false, NOW);
    expect(freshen('Secret', [], NOW)).toEqual([]);
  });
});
