import { BACKUP_REASON, backUpVmReason } from './reasons';

describe('Back up this VM: why it is off', () => {
  it('the role first, then the exclude label and where it is set', () => {
    expect(backUpVmReason(false, 'object', 'vms')).toBe(BACKUP_REASON);
    expect(backUpVmReason(true, 'object', 'vms')).toBe('Velero leaves this VM out of every new backup: velero.io/exclude-from-backup=true is set on the VM');
    expect(backUpVmReason(undefined, 'namespace', 'vms')).toBe('Velero leaves this VM out of every new backup: velero.io/exclude-from-backup=true is set on its namespace vms');
    expect(backUpVmReason(true, null, 'vms')).toBeNull();
    expect(backUpVmReason(null, null, 'vms')).toBeNull();
  });
});
