import { labelValue, nameProblem, suggestName, timestampedName } from './names';

describe('names', () => {
  it('shortens long label values as Velero does (57 characters + 6 of the SHA-256)', () => {
    expect(labelValue('short')).toBe('short');
    const long = 'a'.repeat(70);
    expect(labelValue(long)).toHaveLength(63);
    expect(labelValue(long).startsWith('a'.repeat(57))).toBe(true);
    // sha256("a"*70) starts with "6bd5e5" (sha256sum).
    expect(labelValue(long).slice(57)).toBe('6bd5e5');
  });

  it('names a scheduled backup <schedule>-YYYYMMDDhhmmss in UTC', () => {
    expect(timestampedName('nightly', Date.parse('2026-12-14T02:00:31Z'))).toBe('nightly-20261214020031');
  });

  it('checks DNS names', () => {
    expect(nameProblem('shop-1')).toBeNull();
    expect(nameProblem('Shop')).toMatch(/Lower case/);
    expect(nameProblem('')).toMatch(/name/);
  });

  it('suggests a name from what is backed up', () => {
    expect(suggestName('Shop & Wiki', Date.parse('2026-12-14T02:00:31Z'))).toMatch(/^shop-wiki-\d{8}-\d{4}$/);
  });
});
