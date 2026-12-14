import { BACKUP_REASON, backUpVmReason, excludedNote, labelDatingNote, mayNotHold } from './reasons';

describe('Back up this VM: why it is off', () => {
  it('the role first, then the exclude label and where it is set', () => {
    expect(backUpVmReason(false, 'object', 'vms')).toBe(BACKUP_REASON);
    expect(backUpVmReason(true, 'object', 'vms')).toBe('Velero leaves this VM out of every new backup: velero.io/exclude-from-backup=true is set on the VM');
    expect(backUpVmReason(undefined, 'namespace', 'vms')).toBe('Velero leaves this VM out of every new backup: velero.io/exclude-from-backup=true is set on its namespace vms');
    expect(backUpVmReason(true, null, 'vms')).toBeNull();
    expect(backUpVmReason(null, null, 'vms')).toBeNull();
  });
});

describe('what an object Velero leaves out still has', () => {
  it('a label on the object is in no backup: the note says which backup to pick before restoring', () => {
    expect(excludedNote('object', 'VM')).toBe(
      "Its schedules no longer protect it; remove the label to back it up again. Every backup made while the label is set leaves the VM out, and nothing in a backup's spec says so: before you restore, pick a backup made before the label was set."
    );
  });

  it('a label on its namespace is in each new backup (spec.excludedNamespaces): those are not counted', () => {
    expect(excludedNote('namespace', 'VM')).toBe(
      'Its schedules no longer protect it; remove the label to back it up again. Backups made while the label was set leave the namespace out and are not counted here; the older ones still hold it.'
    );
  });
});

describe('the caveat of a recovery point of an object labelled itself', () => {
  it('says it may not hold it, why, and to pick one made before the label (the VM list, the details sections, the Restore dialog)', () => {
    expect(`This backup ${mayNotHold('PVC')}`).toBe(
      'This backup may not hold the PVC: velero.io/exclude-from-backup=true is set on the PVC, and a backup made while it is set leaves it out (nothing in the backup says so). Pick one made before the label was set.'
    );
    expect(mayNotHold('VM')).toMatch(/^may not hold the VM: .* on the VM, /);
  });
});

describe('Back up this VM for a VM labelled itself', () => {
  it('stays off: the backup picks only that VM, and Velero leaves it out, so it would hold nothing of it', () => {
    expect(backUpVmReason(true, 'object', 'vms')).toMatch(/is set on the VM$/);
    expect(backUpVmReason(true, null, 'vms')).toBeNull();
  });
});

describe('a namespace labelled now, dated by its label (a Velero that may not record it)', () => {
  const when = () => '14 Dec 08:00';
  it('an older Velero: it does not record the label; backups before the (approximate) time count', () => {
    expect(labelDatingNote({ recorded: false, since: 1 }, 'v1.9.7', when)).toBe(
      "Velero v1.9.7 does not record this label in its backups (Velero does since 1.10.0): only backups made before 14 Dec 08:00 are counted, when the namespace's managedFields last show the label set. That time is approximate: the label may have been set earlier."
    );
  });
  it('an unknown version, and no time for the label: none counts', () => {
    expect(labelDatingNote({ recorded: null, since: null }, undefined, when)).toBe(
      "Cellar cannot read the Velero server's version (Velero records this label in its backups only since 1.10.0), and Cellar cannot tell when the label was set (no managedFields entry of the namespace owns it): no backup is counted as holding it."
    );
  });
});
