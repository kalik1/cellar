/*
 * A storage location's page. The band: its route from this cluster to the
 * bucket, inside or outside the cluster's outline, the verdict (survives
 * losing the cluster or not), Velero's last check and its message; Make
 * default, Edit, Replace credentials, Delete. Below: its settings, its
 * backups, reading logs in a browser (publicUrl and the CORS rule, which
 * Cellar shows and never sets), YAML. Also the edit form.
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import yaml from 'js-yaml';
import React from 'react';
import { saveFile } from '../../api/artifacts';
import { useNow, usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { browserBlock } from '../../model/artifacts';
import { clip, dateTime, relative } from '../../model/format';
import { AWS_PROVIDERS, corsCommand, corsRule, dependents, locationProblems } from '../../model/locationSpec';
import { isRestorable, locationPhase } from '../../model/phase';
import { BackupStorageLocation } from '../../model/types';
import { hrefFor, useNav } from '../../shell/nav';
import { DetailsSwitch, Field, YamlInput } from '../../ui/form';
import { Action, Band, Empty, KV, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { Glyph, StateLabel } from '../../ui/Mark';
import { bandButton, STATE } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { deleteLocation, locationLink, makeDefault, manageReason, replaceCredentials, secretsReason } from './actions';
import { LocationForm, NO_TYPED, Typed } from './LocationForm';
import { RouteVerdict, RouteView } from './Route';
import { saveLocation } from './save';

function LocationBand({ l, now }: { l: BackupStorageLocation; now: number }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const places = usePlaces();
  const place = places.get(l.metadata.name);
  const p = locationPhase(l);
  const reason = manageReason(v);
  const headline =
    l.status?.phase === 'Unavailable'
      ? 'Unavailable: Velero cannot reach the bucket'
      : l.status?.phase === 'Available'
      ? `Available${l.spec?.default ? ', the default location' : ''}`
      : 'Not checked yet';
  return (
    <Band label={`Storage location ${l.metadata.name}`}>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 260 }}>
          <Typography sx={{ fontFamily: t.font.mono, fontSize: t.type.section, color: t.vaultMuted, overflowWrap: 'anywhere' }}>{l.metadata.name}</Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mt: 0.5 }}>
            <Glyph tone={p.tone} size={14} />
            <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.3 }}>
              {headline}
            </Typography>
          </Box>
          {l.status?.phase === 'Unavailable' && l.status.message && (
            <Box title={l.status.message} sx={{ mt: 1, fontSize: t.type.body, color: '#F3A6AD', maxWidth: '85ch', overflowWrap: 'anywhere' }}>
              {clip(l.status.message, 400)}
            </Box>
          )}
          {l.spec?.accessMode === 'ReadOnly' && <Box sx={{ mt: 0.75, fontSize: t.type.body, color: t.vaultMuted }}>Read only: Velero restores from it and writes nothing there.</Box>}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          {!l.spec?.default && (
            <Action onClick={() => makeDefault(v, l)} reason={reason ?? (l.spec?.accessMode === 'ReadOnly' ? 'A read-only location cannot take new backups' : null)} sx={bandButton(t)}>
              Make default
            </Action>
          )}
          <LinkAction to={locationLink(l.metadata.name, 'edit')} icon="mdi:pencil-outline" reason={reason} sx={bandButton(t)}>
            Edit
          </LinkAction>
          {AWS_PROVIDERS.includes(l.spec?.provider ?? '') && (
            <Action icon="mdi:key-outline" onClick={() => replaceCredentials(v, l)} reason={reason ?? secretsReason(v)} sx={bandButton(t)}>
              Replace credentials
            </Action>
          )}
          <Action
            icon="mdi:delete-outline"
            onClick={() => deleteLocation(v, l, () => nav.go('locations'))}
            reason={reason}
            sx={{ ...bandButton(t), '&:hover': { borderColor: STATE.err, background: 'rgba(211,66,79,0.12)' } }}
          >
            Delete
          </Action>
        </Box>
      </Box>
      <Box sx={{ mt: 2.5, display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(260px, 1fr)' }, gap: 2.5, alignItems: 'center' }}>
        <RouteView l={l} place={place} now={now} />
        <RouteVerdict l={l} place={place} now={now} />
      </Box>
    </Band>
  );
}

function SettingsPanel({ l, now }: { l: BackupStorageLocation; now: number }) {
  const c = l.spec?.config ?? {};
  const rows: ([React.ReactNode, React.ReactNode] | null)[] = [
    ['Provider', <Mono key="p">{l.spec?.provider}</Mono>],
    ['Bucket', <Mono key="b">{l.spec?.objectStorage?.bucket}</Mono>],
    l.spec?.objectStorage?.prefix ? ['Prefix', <Mono key="x">{l.spec.objectStorage.prefix}</Mono>] : null,
    ...Object.entries(c).map(([k, x]) => [<Mono key={k}>{k}</Mono>, x === '' ? <span key={`v${k}`}>&quot;&quot; (none)</span> : <Mono key={`v${k}`}>{x}</Mono>] as [React.ReactNode, React.ReactNode]),
    ['Credentials', l.spec?.credential ? <span key="c">Secret <Mono>{l.spec.credential.name}</Mono>, key <Mono>{l.spec.credential.key}</Mono> (never shown)</span> : "the server's (cloud-credentials)"],
    l.spec?.objectStorage?.caCertRef ? ['CA certificate', <span key="ca">Secret <Mono>{l.spec.objectStorage.caCertRef.name}</Mono>, key <Mono>{l.spec.objectStorage.caCertRef.key}</Mono></span>] : null,
    ['Access', l.spec?.accessMode === 'ReadOnly' ? 'read only' : 'read and write'],
    ['Checked every', l.spec?.validationFrequency ?? "the server's default (1 minute)"],
    ['Lists new backups every', l.spec?.backupSyncPeriod ?? "the server's default (1 minute)"],
    ['Last check', l.status?.lastValidationTime ? `${dateTime(Date.parse(l.status.lastValidationTime), now)} (${relative(Date.parse(l.status.lastValidationTime), now)})` : 'not yet'],
    ['Last listed', l.status?.lastSyncedTime ? `${dateTime(Date.parse(l.status.lastSyncedTime), now)} (${relative(Date.parse(l.status.lastSyncedTime), now)})` : 'not yet'],
  ];
  return (
    <Panel title="Settings">
      <KV rows={rows} labelWidth={190} />
    </Panel>
  );
}

function BackupsHere({ l }: { l: BackupStorageLocation }) {
  const t = useTokens();
  const v = useVelero();
  const d = dependents(l.metadata.name, { backups: v.backups.items, schedules: v.schedules.items, locations: v.locations.items, snapshotLocations: v.snapshotLocations.items });
  const restorable = d.backups.filter(b => isRestorable(b)).length;
  return (
    <Panel title="What uses it">
      <KV
        rows={[
          ['Backups', d.backups.length ? <RLink key="b" to={hrefFor('backups', undefined, undefined, undefined, { location: l.metadata.name })}>{`${d.backups.length}, ${restorable} restorable`}</RLink> : 'none'],
          ['Schedules', d.schedules.length ? d.schedules.map(s => s.metadata.name).join(', ') : l.spec?.default ? 'every schedule that names no location' : 'none'],
          ['Its Secret also used by', d.secretShared.length ? d.secretShared.join(', ') : 'no other location'],
        ]}
      />
      <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 1.5 }}>Velero lists the backups it finds in the bucket every sync period, made here or by another cluster with the same bucket and prefix.</Box>
    </Panel>
  );
}

function BrowserPanel({ l }: { l: BackupStorageLocation }) {
  const t = useTokens();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://headlamp.example.org';
  const block = browserBlock(l, typeof window !== 'undefined' ? window.location.protocol : 'https:');
  const c = l.spec?.config ?? {};
  const bucket = l.spec?.objectStorage?.bucket ?? 'BUCKET';
  return (
    <Panel title="Reading logs in this browser">
      <Box sx={{ fontSize: t.type.body, maxWidth: '85ch', display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box>
          Logs, results and contents live in the bucket. This browser reads them through links Velero signs for the public address (publicUrl), else the endpoint:{' '}
          <Mono>{c.publicUrl || c.s3Url || 'Amazon S3'}</Mono>.
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline' }}>
          <Glyph tone={block ? 'warn' : 'ok'} size={9} />
          <span>{block ?? "This browser may reach it: the bucket must still allow Headlamp's address (CORS)."}</span>
        </Box>
        <Box>
          The bucket needs a CORS rule that lets <Mono>{origin}</Mono> GET objects. Cellar changes nothing on a bucket; whoever manages it can set the rule (MinIO allows any origin by
          default; Ceph RGW and Amazon S3 need it):
        </Box>
        <Box component="pre" tabIndex={0} sx={{ m: 0, p: 1.25, fontFamily: t.font.mono, fontSize: t.type.small, background: t.sunken, border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {corsCommand(bucket, c.s3Url || undefined, origin)}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Action icon="mdi:content-copy" onClick={() => navigator.clipboard?.writeText(corsCommand(bucket, c.s3Url || undefined, origin))}>
            Copy the command
          </Action>
          <Action icon="mdi:tray-arrow-down" onClick={() => saveFile(`${bucket}-cors.json`, JSON.stringify(corsRule(origin), null, 2), 'application/json')}>
            Save the rule
          </Action>
        </Box>
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>Without it, Cellar reads the files with the Velero CLI in the server pod, when the endpoint is reachable from the cluster (cellar-admin).</Box>
      </Box>
    </Panel>
  );
}

function YamlPanel({ l }: { l: BackupStorageLocation }) {
  const t = useTokens();
  const text = React.useMemo(() => {
    const c = JSON.parse(JSON.stringify(l));
    if (c.metadata) delete c.metadata.managedFields;
    return yaml.dump(c, { noRefs: true, lineWidth: 120 });
  }, [l]);
  return (
    <Panel title="The BackupStorageLocation object" dense actions={<Action icon="mdi:content-copy" onClick={() => navigator.clipboard?.writeText(text)}>Copy</Action>}>
      <Box component="pre" tabIndex={0} aria-label="Location YAML" sx={{ m: 0, p: 2, overflow: 'auto', maxHeight: '50vh', fontFamily: t.font.mono, fontSize: t.type.small, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
        {text}
      </Box>
    </Panel>
  );
}

export function LocationMissing({ name }: { name: string }) {
  return (
    <Page>
      <Empty icon="mdi:database-off-outline" title={`No storage location ${name}`} action={<LinkAction to={hrefFor('locations')}>All locations</LinkAction>}>
        It was deleted, or it is in another namespace. Backups that name it stay listed until a location of that name exists again.
      </Empty>
    </Page>
  );
}

export function LocationPage({ name }: { name: string }) {
  const v = useVelero();
  const now = useNow(15_000);
  const l = v.locations.items.find(x => x.metadata.name === name);
  if (!l) return v.locations.loaded ? <LocationMissing name={name} /> : <Page>{null}</Page>;
  return (
    <Page>
      <LocationBand l={l} now={now} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1fr)' }, gap: 2, alignItems: 'start' }}>
        <SettingsPanel l={l} now={now} />
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <BackupsHere l={l} />
          <BrowserPanel l={l} />
        </Box>
      </Box>
      <YamlPanel l={l} />
    </Page>
  );
}

export function EditLocation({ name }: { name: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const places = usePlaces();
  const live = v.locations.items.find(x => x.metadata.name === name) ?? null;
  const [draft, setDraft] = React.useState<BackupStorageLocation | null>(live ? JSON.parse(JSON.stringify(live)) : null);
  const [typed, setTyped] = React.useState<Typed>(NO_TYPED);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  React.useEffect(() => {
    if (!draft && live) setDraft(JSON.parse(JSON.stringify(live)));
  }, [draft, live]);
  if (!live) return v.locations.loaded ? <LocationMissing name={name} /> : <Page>{null}</Page>;
  if (!draft) return <Page>{null}</Page>;
  const problems = locationProblems(draft, [], v.locations.items);
  const problem = (f: string) => problems.find(p => p.field === f)?.text ?? null;
  const place = places.get(name);
  const save = () => saveLocation(v, live, draft, typed, place ? { where: place.where, reason: place.reason } : null, () => nav.go('locations', name, ['new', 'vsl'].includes(name) ? 'route' : undefined));
  return (
    <Page title={`Edit storage location ${name}`} subtitle="Every field of the location and every setting of its plugin. Typed credentials are written in a Secret, never shown again.">
      <Panel dense actions={<DetailsSwitch />} title={<Mono>{name}</Mono>}>
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="yaml" label="YAML" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'form' ? (
            <LocationForm value={draft} onChange={setDraft} typed={typed} setTyped={setTyped} isNew={false} problem={problem} />
          ) : (
            <Box sx={{ pt: 2 }}>
              <Field label="YAML">
                <YamlInput label="The location as YAML" rows={20} value={draft} onChange={x => x && typeof x === 'object' && (x as BackupStorageLocation).metadata && setDraft(x as BackupStorageLocation)} />
              </Field>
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
          <LinkAction to={locationLink(name)} variant="text">
            Cancel
          </LinkAction>
          <Action variant="contained" onClick={save} reason={manageReason(v) ?? (typed.accessKeyId ? secretsReason(v) : null) ?? (problems.length ? 'Fix the problems first' : null)}>
            Save
          </Action>
        </Box>
      </Panel>
      {live.spec?.default && !draft.spec?.default && <Notice tone="warn">Without a default location, backups and schedules that name no location fail.</Notice>}
    </Page>
  );
}
