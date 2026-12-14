/*
 * Add storage location (/backup/locations/new): by provider, in plain
 * words, then every field and the YAML.
 *
 * - S3-compatible (MinIO, Ceph RGW outside the cluster, other): endpoint,
 *   bucket, prefix, region, access key; path style and no checksum written
 *   out.
 * - Amazon S3: bucket, region, access key.
 * - This cluster's Ceph object store, when Rook's ObjectBucketClaim API is
 *   served: Cellar creates a bucket claim in Velero's namespace, waits for
 *   it to be Bound, reads its ConfigMap for the address, and copies the
 *   keys of its Secret into Velero's credentials Secret (cellar-admin may
 *   get a Secret by name in Velero's namespace; without that right it gives
 *   the command). The keys never reach the screen. It says clearly that
 *   this store is inside the cluster.
 *
 * The verdict (inside or outside this cluster) is computed while typing.
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import React from 'react';
import { kget } from '../../api/client';
import { useApiGroupServed } from '../../api/discovery';
import { useVelero } from '../../api/velero';
import { addedLocationPlace, WHERE_MEANING, WHERE_WORDS } from '../../model/durability';
import { bucketClaim, claimChoices, fromBucketClaim, isBucketClass, Kind, locationProblems, newLocation } from '../../model/locationSpec';
import { BackupStorageLocation, Obj } from '../../model/types';
import { hrefFor, useNav } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DetailsSwitch, Field, RadioRows, SelectInput, Step, TextInput, YamlInput } from '../../ui/form';
import { Action, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { useTokens } from '../../ui/useTokens';
import { manageReason, secretsReason } from './actions';
import { LocationForm, NO_TYPED, Typed } from './LocationForm';
import { saveLocation } from './save';

interface Simple {
  kind: Kind;
  name: string;
  s3Url: string;
  publicUrl: string;
  bucket: string;
  prefix: string;
  region: string;
  /** Ceph: the bucket claim's storage class. */
  bucketClass: string;
}

/**
 * The bucket claim step: create it, wait for Bound, read its address; copy its keys when the role may.
 * An existing claim can be chosen instead, and another one chosen while one is waited for or failed:
 * "Choose another claim" drops the claim, what was read from it, and returns the step to idle.
 */
export function CephBucket({ s, set, onRead, typed, setTyped }: { s: Simple; set: (p: Partial<Simple>) => void; onRead: (r: { s3Url: string; bucket: string; region: string }) => void; typed: Typed; setTyped: (t: Typed) => void }) {
  const t = useTokens();
  const v = useVelero();
  // A claim made here is named after the location; an existing one (made before, also by a page that was reloaded) is chosen.
  const [existing, setExisting] = React.useState('');
  const claimName = existing || `${s.name || 'velero'}-bucket`;
  const [claims, setClaims] = React.useState<Obj[]>([]);
  // Bumped to list the claims again (after going back, a claim this page made is among them).
  const [listed, setListed] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    kget<{ items?: Obj[] }>(`/apis/objectbucket.io/v1alpha1/namespaces/${v.ns}/objectbucketclaims`)
      .then(l => alive && setClaims(l.items ?? []))
      .catch(() => alive && setClaims([]));
    return () => {
      alive = false;
    };
  }, [v.ns, listed]);
  const [claim, setClaim] = React.useState<Obj | null>(null);
  const [state, setState] = React.useState<'idle' | 'waiting' | 'bound' | 'error'>('idle');
  const [message, setMessage] = React.useState('');
  const canReadSecrets = v.permissions.readSecrets;
  const classes = v.storageClasses.items.filter(isBucketClass).map(c => c.metadata.name);
  const choices = claimChoices(claims, classes);
  // Poll the claim until Bound, then read its ConfigMap (address) and, when allowed, its Secret (keys).
  // Every answer is dropped once the claim was left (another one chosen, or Choose another claim).
  React.useEffect(() => {
    if (state !== 'waiting') return;
    let alive = true;
    const tick = async () => {
      try {
        const c = await kget<Obj>(`/apis/objectbucket.io/v1alpha1/namespaces/${v.ns}/objectbucketclaims/${claimName}`);
        if (!alive) return;
        setClaim(c);
        if (c.status?.phase === 'Bound') {
          const cm = await kget<Obj>(`/api/v1/namespaces/${v.ns}/configmaps/${claimName}`);
          if (!alive) return;
          const r = fromBucketClaim(cm.data);
          if (!r) throw new Error("The bucket claim's ConfigMap has no BUCKET_HOST or BUCKET_NAME.");
          let keys: { accessKeyId: string; secretAccessKey: string } | null = null;
          if (canReadSecrets) {
            const sec = await kget<Obj>(`/api/v1/namespaces/${v.ns}/secrets/${claimName}`);
            if (!alive) return;
            const dec = (x?: string) => (x ? atob(x) : '');
            keys = { accessKeyId: dec(sec.data?.AWS_ACCESS_KEY_ID), secretAccessKey: dec(sec.data?.AWS_SECRET_ACCESS_KEY) };
          }
          onRead(r);
          // Kept in the form's memory only, never rendered: written into Velero's credentials Secret with the location.
          if (keys) setTyped({ ...typed, ...keys });
          setState('bound');
          return;
        }
        if (c.status?.phase === 'Failed') {
          setState('error');
          setMessage('The bucket claim failed: see its events.');
          return;
        }
      } catch (e) {
        if (!alive) return;
        if ((e as { status?: number }).status !== 404) {
          setState('error');
          setMessage((e as Error).message);
          return;
        }
      }
      if (alive) window.setTimeout(tick, 3000);
    };
    tick();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, claimName, v.ns]);
  /** Leaves the claim: nothing read from it stays (address, keys), the step is idle again and the claims are listed again. */
  const leave = () => {
    setExisting('');
    setClaim(null);
    setMessage('');
    setState('idle');
    onRead({ s3Url: '', bucket: '', region: '' });
    setTyped({ ...typed, accessKeyId: '', secretAccessKey: '' });
    setListed(n => n + 1);
  };
  /** Another existing claim: the last one left first (one update of the form: its address cleared, the claim's class set), then this one waited for. */
  const choose = (name: string, storageClass: string) => {
    leave();
    set({ s3Url: '', bucket: '', region: '', bucketClass: storageClass });
    setExisting(name);
    setState('waiting');
  };
  const create = () =>
    previewChange({
      title: `Create the bucket ${claimName}`,
      op: 'create',
      after: bucketClaim(claimName, v.ns, s.bucketClass),
      action: 'Create bucket',
      consequences: [
        "Rook creates a bucket in this cluster's Ceph object store, a user for it, and a ConfigMap and a Secret named like the claim with its address and keys.",
        'Inside this cluster: backups there protect from mistakes, not from losing the cluster.',
      ],
      note: "Rook's bucket provisioner acts on it.",
      onDone: () => setState('waiting'),
    });
  const cmd = `kubectl -n ${v.ns} create secret generic ${s.name || 'LOCATION'}-credentials --from-literal=cloud="$(printf '[default]\\naws_access_key_id=%s\\naws_secret_access_key=%s\\n' \\
  "$(kubectl -n ${v.ns} get secret ${claimName} -o jsonpath='{.data.AWS_ACCESS_KEY_ID}' | base64 -d)" \\
  "$(kubectl -n ${v.ns} get secret ${claimName} -o jsonpath='{.data.AWS_SECRET_ACCESS_KEY}' | base64 -d)")"`;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Notice tone="warn" title="Inside this cluster">
        A bucket in this cluster&apos;s own Ceph object store is fast and needs nothing outside, but it is lost with the cluster: it protects from mistakes, not from losing the
        cluster. Add a location outside it too.
      </Notice>
      <Field label="Bucket class" help="A StorageClass of Rook's bucket provisioner.">
        <SelectInput value={s.bucketClass} onChange={x => set({ bucketClass: x ?? '' })} options={classes.map(c => ({ value: c, label: c }))} empty={classes.length ? 'Choose one' : 'None in this cluster'} />
      </Field>
      {state !== 'bound' && choices.length > 0 && (
        <Field label="Or an existing claim" help="A bucket claim already in Velero's namespace, for example one made before this page was reloaded: Cellar reads its address and keys.">
          <SelectInput
            value={existing}
            onChange={x => {
              const c = choices.find(o => o.value === x);
              if (c) choose(c.value, c.storageClass);
            }}
            options={choices.map(o => ({ value: o.value, label: o.label }))}
            empty="Choose one"
          />
        </Field>
      )}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Action variant="contained" onClick={create} reason={
            !s.name
              ? 'Name the location first'
              : !s.bucketClass
              ? 'Choose a bucket class'
              : state !== 'idle'
              ? existing
                ? `Using the claim ${existing}`
                : 'Created'
              : v.permissions.manageBucketClaims === false
              ? "Your role cannot make bucket claims in Velero's namespace (cellar-admin)"
              : null
          }>
          Create the bucket
        </Action>
        {state === 'waiting' && <StateLabel tone="move">Waiting for the claim to be Bound{claim?.status?.phase ? ` (${claim.status.phase})` : ''}…</StateLabel>}
        {state === 'bound' && <StateLabel tone="ok">Bound: address read{typed.accessKeyId ? ', keys copied (not shown)' : ''}.</StateLabel>}
        {state === 'error' && <StateLabel tone="err">{message}</StateLabel>}
        {state !== 'idle' && (
          <Action variant="text" onClick={leave}>
            Choose another claim
          </Action>
        )}
      </Box>
      {state === 'bound' && !typed.accessKeyId && (
        <Notice tone="idle" title="Copy its keys into Velero's credentials">
          <p>
            Copying the bucket&apos;s keys needs to read its Secret in Velero&apos;s namespace (cellar-admin), which your role cannot. A backup administrator can make Velero&apos;s
            credentials Secret with:
          </p>
          <Box component="pre" sx={{ m: 0, p: 1, fontFamily: t.font.mono, fontSize: t.type.small, background: t.sunken, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
            {cmd}
          </Box>
          <p>then add the location without typing an access key: it names that Secret.</p>
        </Notice>
      )}
    </Box>
  );
}

export function AddLocation() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const obc = useApiGroupServed('objectbucket.io');
  const bucketClasses = v.storageClasses.items.filter(isBucketClass);
  // The first location becomes the default: only when the list answered and is empty (not while it loads).
  const first = v.locations.loaded && !v.locations.error && !v.locations.items.length;
  const [s, setS] = React.useState<Simple>({ kind: 's3-compatible', name: first ? 'default' : '', s3Url: '', publicUrl: '', bucket: '', prefix: '', region: '', bucketClass: '' });
  const [typed, setTyped] = React.useState<Typed>(NO_TYPED);
  const [step, setStep] = React.useState<'simple' | 'full'>('simple');
  const [draft, setDraft] = React.useState<BackupStorageLocation | null>(null);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  const set = (p: Partial<Simple>) => setS({ ...s, ...p });
  const secret = `${s.name || 'location'}-credentials`;
  const built = (): BackupStorageLocation => {
    const l = newLocation({ name: s.name, namespace: v.ns, kind: s.kind, bucket: s.bucket, prefix: s.prefix || undefined, s3Url: s.s3Url || undefined, region: s.region || undefined, secret, isFirst: first });
    if (s.publicUrl) l.spec!.config = { ...l.spec!.config, publicUrl: s.publicUrl };
    return l;
  };
  const current = step === 'full' && draft ? draft : built();
  const net = { services: v.services.items, ingresses: v.ingresses.items, nodes: v.nodes.items };
  const place = addedLocationPlace(s.kind, current, net, v.ns);
  const problems = locationProblems(current, v.locations.items.map(l => l.metadata.name), v.locations.items);
  const problem = (f: string) => problems.find(p => p.field === f)?.text ?? null;
  const keysOk = (typed.accessKeyId.trim() && typed.secretAccessKey.trim()) || s.kind === 'ceph';
  const reason = manageReason(v) ?? secretsReason(v) ?? (problems.length ? problems[0].text : !keysOk ? 'Type the access key' : null);
  const create = () => saveLocation(v, null, current, typed, { where: place.where, reason: place.reason }, l => nav.go('locations', l.metadata.name, ['new', 'vsl'].includes(l.metadata.name) ? 'route' : undefined));

  // An S3-compatible store without its endpoint yet is no AWS bucket: no verdict until the address is typed.
  const noAddress = step !== 'full' && s.kind === 's3-compatible' && !s.s3Url.trim();
  const verdict = noAddress ? (
    <Box sx={{ mt: 1.5, fontSize: t.type.small, color: t.muted }}>Type the endpoint: Cellar then says whether the store is inside or outside this cluster.</Box>
  ) : (
    <Box sx={{ mt: 1.5 }}>
      <StateLabel tone={WHERE_TONE[place.where]}>
        {WHERE_WORDS[place.where]}: {place.where === 'unknown' ? place.reason : WHERE_MEANING[place.where]}
      </StateLabel>
      {place.where === 'unknown' && (
        <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 0.5, pl: 2.25 }}>
          Cellar cannot tell from the address. You can say it with the annotation <Mono>cellar.magesgate.com/location: inside|outside</Mono> on the location.
        </Box>
      )}
    </Box>
  );

  return (
    <Page title="Add storage location" subtitle="Where Velero keeps backups: a bucket in an S3 store. Outside this cluster, a backup survives losing it; inside, it protects from mistakes only.">
      {step === 'simple' ? (
        <Panel>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <Step n={1} title="Which store">
              <RadioRows<Kind>
                name="loc-kind"
                label="Which store"
                value={s.kind}
                onChange={k => set({ kind: k, region: k === 'aws' ? '' : s.region })}
                choices={[
                  { value: 's3-compatible', title: 'S3-compatible', text: 'MinIO, Ceph RGW outside this cluster, a NAS or a provider with an S3 endpoint.' },
                  { value: 'aws', title: 'Amazon S3', text: 'A bucket of an AWS account: outside this cluster.' },
                  {
                    value: 'ceph',
                    title: "This cluster's Ceph object store",
                    text: 'A new bucket in the Ceph object store of this cluster (Rook). Fast, nothing to set up outside; lost with the cluster.',
                    reason: obc === false ? "Rook's bucket claims (objectbucket.io) are not served on this cluster." : !bucketClasses.length ? "No StorageClass of Rook's bucket provisioner." : null,
                  },
                ]}
              />
            </Step>
            <Step n={2} title="Its name">
              <Field label="Name" field="metadata.name" problem={problem('metadata.name')} help={first ? 'The first location: it becomes the default (the name Velero looks for by default is "default").' : undefined}>
                <TextInput id="loc-name" value={s.name} onChange={x => set({ name: (x ?? '').trim() })} mono width={320} placeholder="offsite" />
              </Field>
            </Step>
            <Step n={3} title="The bucket">
              {s.kind === 'ceph' ? (
                <CephBucket s={s} set={set} onRead={r => set({ s3Url: r.s3Url, bucket: r.bucket, region: r.region })} typed={typed} setTyped={setTyped} />
              ) : (
                <>
                  {s.kind === 's3-compatible' && (
                    <Field label="Endpoint" field="spec.config.s3Url" help="As the Velero server reaches it: http(s)://host:port, no path." problem={problem('spec.config.s3Url')}>
                      <TextInput id="loc-s3url" value={s.s3Url} onChange={x => set({ s3Url: x ?? '' })} mono width={420} placeholder="https://s3.example.org" />
                    </Field>
                  )}
                  <Field label="Bucket" field="spec.objectStorage.bucket" problem={problem('spec.objectStorage.bucket')}>
                    <TextInput id="loc-bucket" value={s.bucket} onChange={x => set({ bucket: x ?? '' })} mono width={320} />
                  </Field>
                  <Field label="Prefix" field="spec.objectStorage.prefix" help="A folder in the bucket: give each cluster or location its own." problem={problem('spec.objectStorage.prefix')}>
                    <TextInput id="loc-prefix" value={s.prefix} onChange={x => set({ prefix: x ?? '' })} mono width={320} placeholder="none" />
                  </Field>
                  <Field label="Region" field="spec.config.region" help={s.kind === 'aws' ? 'The bucket’s AWS region.' : 'Any name for MinIO (minio), the zonegroup for Ceph RGW; the plugin needs one.'} problem={problem('spec.config.region')}>
                    <TextInput id="loc-region" value={s.region} onChange={x => set({ region: x ?? '' })} mono width={240} placeholder={s.kind === 'aws' ? 'eu-west-1' : 'minio'} />
                  </Field>
                  <Field label="Access key" field="spec.credential" help={`Written in the Secret ${secret}, in the AWS credentials file format. Cellar never shows it back.`}>
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                      <TextField size="small" label="Access key ID" value={typed.accessKeyId} onChange={e => setTyped({ ...typed, accessKeyId: e.target.value })} autoComplete="off" inputProps={{ spellCheck: false, id: 'loc-ak' }} />
                      <TextField size="small" label="Secret access key" type="password" value={typed.secretAccessKey} onChange={e => setTyped({ ...typed, secretAccessKey: e.target.value })} autoComplete="new-password" inputProps={{ spellCheck: false, id: 'loc-sk' }} />
                    </Box>
                  </Field>
                  {s.kind === 's3-compatible' && (
                    <Field
                      label="Public address"
                      field="spec.config.publicUrl"
                      help="Optional. To read logs and results in this browser when the endpoint is a name only the cluster knows: an address this browser reaches. The bucket must also allow Headlamp's address (CORS); the location page shows the rule."
                      problem={problem('spec.config.publicUrl')}
                    >
                      <TextInput id="loc-public" value={s.publicUrl} onChange={x => set({ publicUrl: x ?? '' })} mono width={420} placeholder="https://s3.example.org" />
                    </Field>
                  )}
                </>
              )}
              {verdict}
            </Step>
            <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, pt: 2 }}>
              <LinkAction to={hrefFor('locations')} variant="text">
                Cancel
              </LinkAction>
              <Action
                variant="contained"
                onClick={() => {
                  setDraft(built());
                  setStep('full');
                }}
                reason={!s.name ? 'Name it' : !s.bucket ? 'Name the bucket' : null}
              >
                Review every setting
              </Action>
            </Box>
          </Box>
        </Panel>
      ) : (
        draft && (
          <Panel dense title="Every setting" actions={<DetailsSwitch />}>
            <Box sx={{ px: 2, pt: 1 }}>
              <Field label="Name" field="metadata.name" problem={problem('metadata.name')}>
                <TextInput value={draft.metadata.name} onChange={x => setDraft({ ...draft, metadata: { ...draft.metadata, name: (x ?? '').trim() } })} mono width={320} />
              </Field>
              {verdict}
            </Box>
            <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, mt: 1, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
              <Tab value="form" label="Form" />
              <Tab value="yaml" label="YAML" />
            </Tabs>
            <Box sx={{ px: 2, pb: 2 }}>
              {tab === 'form' ? (
                <LocationForm value={draft} onChange={setDraft} typed={typed} setTyped={setTyped} isNew problem={problem} />
              ) : (
                <Box sx={{ pt: 2 }}>
                  <YamlInput label="The location as YAML" rows={20} value={draft} onChange={x => x && typeof x === 'object' && (x as BackupStorageLocation).metadata && setDraft(x as BackupStorageLocation)} />
                  <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 1 }}>The credentials typed in the form are not shown here: they go in a Secret of their own.</Box>
                </Box>
              )}
            </Box>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, px: 2, py: 1.5 }}>
              {problems.length > 0 && (
                <Box sx={{ flex: '1 1 300px', fontSize: t.type.small }}>
                  {problems.map(p => (
                    <Box key={p.field + p.text}>
                      <StateLabel tone="err">{p.text}</StateLabel>
                    </Box>
                  ))}
                </Box>
              )}
              <Box sx={{ flex: 1 }} />
              <Action onClick={() => setStep('simple')}>Back to the questions</Action>
              <Action variant="contained" icon="mdi:database-plus-outline" onClick={create} reason={reason}>
                Add location
              </Action>
            </Box>
          </Panel>
        )
      )}
    </Page>
  );
}
