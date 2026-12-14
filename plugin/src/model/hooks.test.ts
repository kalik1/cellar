import { hooksReason } from './hooks';

// Hooks run commands through Velero's cluster-admin account: the reason a
// role without them sees, and whether it says Kubernetes refuses them (only
// when Cellar sees the admission policy).
describe('hooksReason', () => {
  const hooks = { resources: [{ name: 'freeze', pre: [{ exec: { command: ['fsfreeze', '-f', '/data'] } }] }] } as any;

  it('says nothing to a role that may set hooks, or while Cellar still asks', () => {
    expect(hooksReason(true, hooks, true)).toBeNull();
    expect(hooksReason(null, hooks, true)).toBeNull();
  });

  it('gives the short reason when there are no hooks', () => {
    expect(hooksReason(false, undefined, true)).toBe("Your role cannot set hooks (cellar-admin: they run commands through Velero's cluster-admin account).");
  });

  it('says Kubernetes refuses them only when the policy is installed', () => {
    expect(hooksReason(false, hooks, true)).toMatch(/Kubernetes refuses a backup or schedule with hooks from your role/);
    expect(hooksReason(false, hooks, false)).toMatch(/not installed here, so Kubernetes would not stop them: Cellar follows the role/);
    const unknown = hooksReason(false, hooks, null) ?? '';
    expect(unknown).toMatch(/Remove them, or ask a backup administrator\.$/);
    expect(unknown).not.toMatch(/Kubernetes/);
  });
});
