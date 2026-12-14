// The Ceph bucket step of Add storage location: an existing claim chosen that never binds, or fails,
// does not strand the page; "Choose another claim" goes back to idle, and the picker stays usable.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

const api = vi.hoisted(() => ({ phases: {} as Record<string, string | 404>, gets: [] as string[] }));
const v = vi.hoisted(() => ({
  ns: 'velero',
  permissions: { readSecrets: true, manageBucketClaims: true },
  storageClasses: { items: [{ metadata: { name: 'ceph-bucket' }, provisioner: 'rook-ceph.ceph.rook.io/bucket' }] },
}));
vi.mock('../../api/velero', () => ({ useVelero: () => v }));
vi.mock('../../api/discovery', () => ({ useApiGroupServed: () => true }));
vi.mock('../../shell/nav', () => ({ hrefFor: () => '/', useNav: () => ({ go: () => undefined }) }));
vi.mock('../../ui/ChangeDialog', () => ({ previewChange: async () => true }));
vi.mock('./save', () => ({ saveLocation: () => undefined }));
vi.mock('./actions', () => ({ manageReason: () => null, secretsReason: () => null }));
vi.mock('./LocationForm', () => ({ NO_TYPED: { accessKeyId: '', secretAccessKey: '', caPem: '' }, LocationForm: () => null }));
vi.mock('../../api/client', () => ({
  kget: async (path: string) => {
    api.gets.push(path);
    const base = '/apis/objectbucket.io/v1alpha1/namespaces/velero/objectbucketclaims';
    const claim = (name: string) => ({ metadata: { name, namespace: 'velero' }, spec: { storageClassName: 'ceph-bucket' }, status: api.phases[name] === 404 ? undefined : { phase: api.phases[name] } });
    if (path === base) return { items: Object.keys(api.phases).map(claim) };
    if (path.startsWith(`${base}/`)) {
      const name = path.slice(base.length + 1);
      if (api.phases[name] === 404 || !(name in api.phases)) throw Object.assign(new Error('Not Found'), { status: 404 });
      return claim(name);
    }
    if (path.startsWith('/api/v1/namespaces/velero/configmaps/')) return { data: { BUCKET_HOST: `${path.split('/').pop()}.rgw.svc`, BUCKET_NAME: `${path.split('/').pop()}-bkt`, BUCKET_PORT: '80' } };
    if (path.startsWith('/api/v1/namespaces/velero/secrets/')) return { data: { AWS_ACCESS_KEY_ID: btoa('AK'), AWS_SECRET_ACCESS_KEY: btoa('SK') } };
    throw Object.assign(new Error('Forbidden'), { status: 403 });
  },
}));

import { CephBucket } from './AddLocation';

type Form = { kind: 'ceph'; name: string; s3Url: string; publicUrl: string; bucket: string; prefix: string; region: string; bucketClass: string };
const seen: { form?: Form; keys?: string } = {};

/** The step with the form state AddLocation keeps around it. */
function Harness() {
  const [s, setS] = React.useState<Form>({ kind: 'ceph', name: 'ceph-obc', s3Url: '', publicUrl: '', bucket: '', prefix: '', region: '', bucketClass: '' });
  const [typed, setTyped] = React.useState({ accessKeyId: '', secretAccessKey: '', caPem: '' });
  seen.form = s;
  seen.keys = typed.accessKeyId;
  const set = (p: Partial<Form>) => setS(x => ({ ...x, ...p }));
  return <CephBucket s={s as any} set={set as any} onRead={r => set(r)} typed={typed} setTyped={setTyped} />;
}

/** The "Or an existing claim" picker (its Field's select), or null when it is not shown. */
function picker(): HTMLElement | null {
  const label = screen.queryByText('Or an existing claim');
  return label ? within(label.parentElement!.parentElement!).getByRole('combobox') : null;
}

/** Opens the "Or an existing claim" picker and chooses `name`. */
async function pick(name: string) {
  await waitFor(() => expect(picker()).toBeTruthy());
  fireEvent.mouseDown(picker()!);
  fireEvent.click(within(await screen.findByRole('listbox')).getByText(new RegExp(`^${name} `)));
}

beforeEach(() => {
  api.gets = [];
  api.phases = { 'stuck-bucket': 'Pending', 'good-bucket': 'Bound', 'bad-bucket': 'Failed' };
});

describe('Add storage location, Ceph: an existing claim', () => {
  it('a claim that never binds: "Choose another claim" returns to idle, and another claim can be chosen', async () => {
    render(<Harness />);
    await pick('stuck-bucket');
    expect(await screen.findByText(/Waiting for the claim to be Bound/)).toBeTruthy();
    // The picker stays usable while waiting.
    expect(picker()).toBeTruthy();
    const lists = () => api.gets.filter(p => p.endsWith('/objectbucketclaims')).length;
    const before = lists();
    fireEvent.click(screen.getByRole('button', { name: 'Choose another claim' }));
    await waitFor(() => expect(screen.queryByText(/Waiting for the claim/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Choose another claim' })).toBeNull();
    // Idle: no claim chosen, nothing read, the claims listed again.
    expect(seen.form).toMatchObject({ s3Url: '', bucket: '' });
    await waitFor(() => expect(lists()).toBe(before + 1));
    await pick('good-bucket');
    expect(await screen.findByText(/Bound: address read, keys copied/)).toBeTruthy();
    expect(seen.form).toMatchObject({ s3Url: 'http://good-bucket.rgw.svc', bucket: 'good-bucket-bkt', bucketClass: 'ceph-bucket' });
    expect(seen.keys).toBe('AK');
  });

  it('while one claim is waited for, choosing another one switches to it', async () => {
    render(<Harness />);
    await pick('stuck-bucket');
    await screen.findByText(/Waiting for the claim to be Bound/);
    await pick('good-bucket');
    expect(await screen.findByText(/Bound: address read/)).toBeTruthy();
    expect(seen.form?.bucket).toBe('good-bucket-bkt');
  });

  it('a claim that failed: the error, then back to idle', async () => {
    render(<Harness />);
    await pick('bad-bucket');
    expect(await screen.findByText('The bucket claim failed: see its events.')).toBeTruthy();
    expect(picker()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose another claim' }));
    await waitFor(() => expect(screen.queryByText(/The bucket claim failed/)).toBeNull());
  });

  it('a bound claim left: its address and copied keys are dropped', async () => {
    render(<Harness />);
    await pick('good-bucket');
    await screen.findByText(/Bound: address read/);
    expect(seen.keys).toBe('AK');
    fireEvent.click(screen.getByRole('button', { name: 'Choose another claim' }));
    await waitFor(() => expect(seen.form).toMatchObject({ s3Url: '', bucket: '', region: '' }));
    expect(seen.keys).toBe('');
    expect(picker()).toBeTruthy();
  });

  it('an answer for a claim that was left is dropped', async () => {
    render(<Harness />);
    await pick('stuck-bucket');
    await screen.findByText(/Waiting for the claim to be Bound/);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another claim' }));
    // The claim binds after it was left: nothing of it reaches the form.
    api.phases['stuck-bucket'] = 'Bound';
    await act(async () => {
      await new Promise(r => setTimeout(r, 3200));
    });
    expect(seen.form).toMatchObject({ s3Url: '', bucket: '' });
    expect(screen.queryByText(/Bound: address read/)).toBeNull();
  }, 10_000);
});
