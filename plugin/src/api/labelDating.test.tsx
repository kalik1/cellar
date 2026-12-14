// The label's time is read (a GET of the namespace: lists drop managedFields) only when the server may not
// record the label in its backups: a Velero older than 1.10.0, or one whose version Cellar cannot read.

import { renderHook, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ gets: [] as string[] }));
vi.mock('./client', () => ({
  currentCluster: () => 'main',
  kreq: async (path: string) => {
    api.gets.push(path);
    return {
      metadata: {
        name: 'shop',
        managedFields: [{ manager: 'kubectl-label', operation: 'Update', time: '2026-12-14T08:00:00Z', fieldsType: 'FieldsV1', fieldsV1: { 'f:metadata': { 'f:labels': { 'f:velero.io/exclude-from-backup': {} } } } }],
      },
    };
  },
}));

import { useLabelDating } from './labelDating';

const shop = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'shop', resourceVersion: '7', labels: { 'velero.io/exclude-from-backup': 'true' } } };

beforeEach(() => {
  api.gets = [];
});

describe('useLabelDating', () => {
  it('a server that records the label (1.19.0): nothing is read, the specs decide', () => {
    const { result } = renderHook(() => useLabelDating([shop], 'v1.19.0'));
    expect(result.current('shop')).toEqual({ recorded: true, since: null });
    expect(api.gets).toEqual([]);
  });

  for (const [what, version, recorded] of [
    ['an older server (1.9.7)', 'v1.9.7', false],
    ['a version Cellar cannot read', undefined, null],
  ] as const)
    it(`${what}: the namespace is read, and its label dated from managedFields`, async () => {
      const { result } = renderHook(() => useLabelDating([shop], version));
      // Until it is read: no time (no backup counts).
      expect(result.current('shop')).toEqual({ recorded, since: null });
      await waitFor(() => expect(result.current('shop')).toEqual({ recorded, since: Date.parse('2026-12-14T08:00:00Z') }));
      expect(api.gets).toEqual(['/api/v1/namespaces/shop']);
    });
});
