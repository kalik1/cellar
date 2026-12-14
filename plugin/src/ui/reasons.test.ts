import { BACKUP_REASON, backUpVmReason, excludedNote, mayNotHold } from './reasons';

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
