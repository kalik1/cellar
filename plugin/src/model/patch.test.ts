import { jsonPatch, updatePatch } from './patch';
import { Obj } from './types';

describe('updatePatch', () => {
  const before: Obj = {
    apiVersion: 'velero.io/v1',
    kind: 'BackupStorageLocation',
    metadata: { name: 'offsite', namespace: 'velero', resourceVersion: '9', annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{}' } },
    spec: { default: false, objectStorage: { bucket: 'b' } },
    status: { phase: 'Available', lastValidationTime: '2026-12-14T10:00:00Z' },
  };

  it('tests and replaces only the edited fields, never status or the last-applied annotation', () => {
    const after = { ...before, spec: { ...before.spec, default: true }, status: { phase: 'Unavailable' } };
    expect(updatePatch(before, after)).toEqual([
      { op: 'test', path: '/spec/default', value: false },
      { op: 'replace', path: '/spec/default', value: true },
    ]);
  });

  it('adds and removes with a test before each removal', () => {
    expect(jsonPatch({ a: 1, b: 2 }, { a: 1, c: 3 })).toEqual([
      { op: 'test', path: '/b', value: 2 },
      { op: 'remove', path: '/b' },
      { op: 'add', path: '/c', value: 3 },
    ]);
  });
});
