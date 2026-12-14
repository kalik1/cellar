import fs from 'fs';
import yaml from 'js-yaml';
import path from 'path';

// No workflow step but the one that needs it holds a write token: every
// checkout drops its credentials, and the release's push gets the token
// in its own step only.

const dir = path.resolve('..', '.github', 'workflows');
const workflows = fs
  .readdirSync(dir)
  .filter(f => f.endsWith('.yaml') || f.endsWith('.yml'))
  .map(f => ({ f, doc: yaml.load(fs.readFileSync(path.join(dir, f), 'utf8')) as any }));

type Step = { name?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; run?: string };
const steps = (doc: any): { job: string; step: Step }[] => Object.entries<any>(doc.jobs ?? {}).flatMap(([job, j]) => (j.steps ?? []).map((step: Step) => ({ job, step })));

describe('workflows', () => {
  it('every checkout keeps no credentials in .git/config', () => {
    for (const { f, doc } of workflows)
      for (const { job, step } of steps(doc)) if (step.uses?.startsWith('actions/checkout@')) expect(step.with?.['persist-credentials'], `${f} ${job}`).toBe(false);
  });

  it('the release pushes the Artifact Hub metadata with a token given to that step only', () => {
    const release = workflows.find(w => w.f === 'release.yaml')?.doc;
    const push = steps(release).find(x => x.step.name === 'Commit the Artifact Hub metadata to main')?.step;
    expect(push?.env?.GH_TOKEN).toBe('${{ github.token }}');
    expect(push?.run).toContain('git push "${REMOTE}" HEAD:main');
    const withToken = steps(release).filter(x => JSON.stringify(x.step.env ?? {}).includes('github.token')).map(x => x.step.name);
    expect(withToken.sort()).toEqual(['Commit the Artifact Hub metadata to main', 'GitHub Release']);
  });
});
