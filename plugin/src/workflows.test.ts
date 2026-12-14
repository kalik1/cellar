import fs from 'fs';
import yaml from 'js-yaml';
import path from 'path';

// No workflow step but the one that needs it holds a write token: every
// checkout drops its credentials, and the push of the Artifact Hub
// metadata runs in a job of its own, where no npm, node or build ran and
// git runs no hook.

const dir = path.resolve('..', '.github', 'workflows');
const workflows = fs
  .readdirSync(dir)
  .filter(f => f.endsWith('.yaml') || f.endsWith('.yml'))
  .map(f => ({ f, doc: yaml.load(fs.readFileSync(path.join(dir, f), 'utf8')) as any }));

type Step = { name?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; run?: string; id?: string };
const steps = (doc: any): { job: string; step: Step }[] => Object.entries<any>(doc.jobs ?? {}).flatMap(([job, j]) => (j.steps ?? []).map((step: Step) => ({ job, step })));

describe('workflows', () => {
  it('every checkout keeps no credentials in .git/config', () => {
    for (const { f, doc } of workflows)
      for (const { job, step } of steps(doc)) if (step.uses?.startsWith('actions/checkout@')) expect(step.with?.['persist-credentials'], `${f} ${job}`).toBe(false);
  });

  it('the Artifact Hub metadata is pushed by its own job: fresh checkout, no npm or node, no git hook', () => {
    const release = workflows.find(w => w.f === 'release.yaml')?.doc;
    const job = release.jobs.artifacthub;
    expect(job.needs).toContain('release');
    expect(job.if).toBe("needs.version.outputs.prerelease != 'true'");
    expect(job.permissions).toEqual({ contents: 'write' });
    const own: Step[] = job.steps;
    // Only the checkout action, no setup-node and no npm, npx or node in its scripts.
    expect(own.filter(x => x.uses).map(x => x.uses?.split('@')[0])).toEqual(['actions/checkout']);
    expect(own.filter(x => /\b(npm|npx|node|yarn|pnpm)\b/.test(x.run ?? '')).map(x => x.name)).toEqual([]);
    const push = own.find(x => x.name === 'Commit the Artifact Hub metadata to main') as Step;
    expect(push.env?.GH_TOKEN).toBe('${{ github.token }}');
    // The release job's output reaches the script through env only.
    expect(push.env?.PKG_YML).toBe('${{ needs.release.outputs.artifacthub_pkg }}');
    expect(push.run).not.toContain('${{');
    const gitCalls = (push.run ?? '').split('\n').filter(l => /^\s*git\s/.test(l));
    expect(gitCalls.length).toBeGreaterThanOrEqual(6);
    for (const l of gitCalls) expect(l, l).toContain('git -c core.hooksPath=/dev/null ');
    expect(push.run).toContain('push "${REMOTE}" HEAD:main');
    expect(push.run).not.toMatch(/git config/);
  });

  it('the release job builds and publishes the release but never pushes to git', () => {
    const release = workflows.find(w => w.f === 'release.yaml')?.doc;
    const runs = (release.jobs.release.steps as Step[]).map(x => x.run ?? '').join('\n');
    expect(runs).not.toMatch(/git (push|commit)/);
    expect(release.jobs.release.outputs.artifacthub_pkg).toBe('${{ steps.meta.outputs.pkg }}');
    // contents: write only where it is needed: the GitHub Release and the push to main.
    const writers = Object.entries<any>(release.jobs)
      .filter(([, j]) => j.permissions?.contents === 'write')
      .map(([name]) => name);
    expect(writers.sort()).toEqual(['artifacthub', 'release']);
    expect(release.permissions).toEqual({ contents: 'read' });
    const withToken = steps(release).filter(x => JSON.stringify(x.step.env ?? {}).includes('github.token')).map(x => `${x.job}: ${x.step.name}`);
    expect(withToken.sort()).toEqual(['artifacthub: Commit the Artifact Hub metadata to main', 'release: GitHub Release']);
  });
});
