import { pickNamespace } from './pickNamespace';

// Velero's namespace chosen in one cluster must not follow the user to another.

describe('pickNamespace', () => {
  it('no choice: the first server found', () => {
    expect(pickNamespace(['velero', 'velero-dr'], '', 'deployment')).toEqual({ namespace: 'velero', foundBy: 'deployment' });
  });

  it('a choice among the servers found is kept', () => {
    expect(pickNamespace(['velero', 'velero-dr'], 'velero-dr', 'deployment')).toEqual({ namespace: 'velero-dr', foundBy: 'setting' });
  });

  it('a choice that is no server on this cluster is not used when Cellar finds one', () => {
    expect(pickNamespace(['velero'], 'velero-dr', 'deployment')).toEqual({ namespace: 'velero', foundBy: 'deployment' });
  });

  it('a namespace typed because Cellar found none is used', () => {
    expect(pickNamespace([], 'backup-system', 'locations')).toEqual({ namespace: 'backup-system', foundBy: 'setting' });
    expect(pickNamespace([], '', 'locations')).toBeNull();
  });
});
