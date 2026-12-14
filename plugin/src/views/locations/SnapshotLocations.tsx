/*
 * Volume snapshot locations: where a provider's own volume snapshots are
 * taken (the AWS plugin's EBS snapshots, a cloud's disk snapshots). CSI
 * snapshots need none: they use the cluster's VolumeSnapshotClasses. The
 * list, and an editor for each (provider, settings, credentials).
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useVelero, VeleroData } from '../../api/velero';
import { prune } from '../../model/backupSpec';
import { snapshotLocationPhase } from '../../model/phase';
import { VolumeSnapshotLocation } from '../../model/types';
import { hrefFor, useNav } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DetailsSwitch, Field, FormSection, KeyValueInput, TextInput, YamlInput } from '../../ui/form';
import { Action, Empty, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';

const AWS_VSL_KEYS: [string, string][] = [
  ['region', 'The AWS region of the volumes.'],
  ['profile', 'The profile of the credentials file (default: default).'],
  ['enableSharedConfig', '"true" to read the credentials as a shared config file.'],
  ['ebsKmsKeyId', 'A KMS key for the snapshots.'],
];

const manageReason = (v: VeleroData) => (v.permissions.manageSnapshotLocations === false ? 'Your role cannot change snapshot locations (cellar-admin)' : null);

export function SnapshotLocationsPanel() {
  const t = useTokens();
  const v = useVelero();
  const list = v.snapshotLocations.items;
  return (
    <Panel title="Volume snapshot locations" dense actions={<LinkAction to={hrefFor('locations', 'vsl', 'new')} reason={manageReason(v)}>Add snapshot location</LinkAction>}>
      <Box sx={{ px: 2, py: 1.25, fontSize: t.type.body, color: t.muted, maxWidth: '85ch', borderBottom: list.length ? `1px solid ${t.rule}` : 'none' }}>
        For a provider&apos;s own volume snapshots (Amazon EBS, a cloud&apos;s disks), named by a backup&apos;s volumeSnapshotLocations. CSI snapshots need none: they use the
        cluster&apos;s snapshot classes (see Volumes).
      </Box>
      {list.map((l, i) => {
        const p = snapshotLocationPhase(l);
        return (
          <Box key={l.metadata.name} sx={{ px: 2, py: 1.1, borderTop: i ? `1px solid ${t.rule}` : 'none', display: 'flex', gap: 2, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <RLink to={hrefFor('locations', 'vsl', l.metadata.name)}>
              <Mono>{l.metadata.name}</Mono>
            </RLink>
            <Box sx={{ fontSize: t.type.body, color: t.muted }}>
              <Mono>{l.spec?.provider}</Mono>
              {l.spec?.config?.region ? `, ${l.spec.config.region}` : ''}
            </Box>
            <Box sx={{ flex: 1 }} />
            <StateLabel tone={p.tone}>{p.word}</StateLabel>
          </Box>
        );
      })}
      {!list.length && <Box sx={{ px: 2, pb: 1.5, fontSize: t.type.small, color: t.muted }}>None: most clusters need none.</Box>}
    </Panel>
  );
}

export function SnapshotLocationEditor({ name }: { name: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const isNew = name === 'new';
  const live = isNew ? null : v.snapshotLocations.items.find(l => l.metadata.name === name) ?? null;
  const [draft, setDraft] = React.useState<VolumeSnapshotLocation | null>(() =>
    isNew ? { apiVersion: 'velero.io/v1', kind: 'VolumeSnapshotLocation', metadata: { name: '', namespace: v.ns }, spec: { provider: 'aws', config: { region: '' } } } : live ? JSON.parse(JSON.stringify(live)) : null
  );
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  React.useEffect(() => {
    if (!draft && live) setDraft(JSON.parse(JSON.stringify(live)));
  }, [draft, live]);
  if (!isNew && !live)
    return v.snapshotLocations.loaded ? (
      <Page>
        <Empty icon="mdi:camera-off-outline" title={`No snapshot location ${name}`} action={<LinkAction to={hrefFor('locations')}>All locations</LinkAction>} />
      </Page>
    ) : (
      <Page>{null}</Page>
    );
  if (!draft) return <Page>{null}</Page>;
  const spec = draft.spec ?? {};
  const isAws = ['aws', 'velero.io/aws'].includes(spec.provider ?? '');
  const badName = isNew && !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(draft.metadata.name) ? 'Lower case letters, digits and "-".' : isNew && v.snapshotLocations.items.some(l => l.metadata.name === draft.metadata.name) ? 'It exists.' : null;
  const unknown = isAws ? Object.keys(spec.config ?? {}).filter(k => !AWS_VSL_KEYS.some(([x]) => x === k) && k !== 'credentialsFile') : [];
  const usedBy = v.backups.items.filter(b => (b.spec?.volumeSnapshotLocations ?? []).includes(draft.metadata.name)).length;
  const save = () => {
    const obj = prune({ ...draft, metadata: { ...draft.metadata, namespace: v.ns } }) as VolumeSnapshotLocation;
    previewChange({
      title: isNew ? `Add snapshot location ${obj.metadata.name}` : `Change snapshot location ${obj.metadata.name}`,
      op: isNew ? 'create' : 'update',
      before: live,
      after: obj,
      action: isNew ? 'Add' : 'Save',
      consequences: ["Backups that name it take their provider snapshots there; CSI snapshots are not affected."],
      onDone: () => {
        v.refresh();
        nav.go('locations', 'vsl', obj.metadata.name);
      },
    });
  };
  const del = () =>
    live &&
    previewChange({
      title: `Delete snapshot location ${name}`,
      op: 'delete',
      before: live,
      danger: true,
      typeToConfirm: name,
      action: 'Delete',
      consequences: ['No snapshot is deleted.', usedBy ? `${usedBy} backups name it: restoring their provider snapshots needs it back.` : 'No backup names it.'],
      until: { type: 'gone', kind: 'VolumeSnapshotLocation', namespace: v.ns, name },
      onDone: () => {
        v.refresh();
        nav.go('locations');
      },
    });
  return (
    <Page title={isNew ? 'Add snapshot location' : `Snapshot location ${name}`} subtitle="For a provider's own volume snapshots. CSI snapshots need none." actions={!isNew ? <Action icon="mdi:delete-outline" onClick={del} reason={manageReason(v)}>Delete</Action> : undefined}>
      <Panel dense actions={<DetailsSwitch />}>
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="yaml" label="YAML" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'form' ? (
            <>
              <FormSection title="Snapshot location">
                {isNew && (
                  <Field label="Name" field="metadata.name" problem={badName}>
                    <TextInput value={draft.metadata.name} onChange={x => setDraft({ ...draft, metadata: { ...draft.metadata, name: (x ?? '').trim() } })} mono />
                  </Field>
                )}
                <Field label="Provider" field="spec.provider" help="The plugin that takes the snapshots: aws for Amazon EBS.">
                  <TextInput value={spec.provider} onChange={x => setDraft({ ...draft, spec: { ...spec, provider: x } })} mono width={240} />
                </Field>
                <Field
                  label="Settings"
                  field="spec.config"
                  help={isAws ? <>The AWS plugin reads {AWS_VSL_KEYS.map(([k, h]) => `${k} (${h.toLowerCase().replace(/\.$/, '')})`).join('; ')}.</> : "The settings of the provider's plugin."}
                  problem={unknown.length ? `The AWS plugin does not know ${unknown.join(', ')}: it refuses the location.` : null}
                >
                  <KeyValueInput value={spec.config} onChange={x => setDraft({ ...draft, spec: { ...spec, config: x } })} />
                </Field>
                <Field label="Credentials" field="spec.credential" help="A Secret in Velero's namespace (name and key), in the plugin's format. Empty: the server's own credentials.">
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <TextField size="small" label="Secret" value={spec.credential?.name ?? ''} onChange={e => setDraft({ ...draft, spec: { ...spec, credential: e.target.value ? { key: spec.credential?.key ?? 'cloud', name: e.target.value } : undefined } })} inputProps={{ spellCheck: false }} />
                    <TextField size="small" label="Key" value={spec.credential?.key ?? ''} disabled={!spec.credential} onChange={e => setDraft({ ...draft, spec: { ...spec, credential: { ...spec.credential!, key: e.target.value } } })} inputProps={{ spellCheck: false }} />
                  </Box>
                </Field>
              </FormSection>
              {usedBy > 0 && <Notice tone="idle">{usedBy} backups name it.</Notice>}
            </>
          ) : (
            <Box sx={{ pt: 2 }}>
              <YamlInput label="The snapshot location as YAML" rows={14} value={draft} onChange={x => x && typeof x === 'object' && (x as VolumeSnapshotLocation).metadata && setDraft(x as VolumeSnapshotLocation)} />
            </Box>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', borderTop: `1px solid ${t.rule}`, px: 2, py: 1.5 }}>
          <LinkAction to={hrefFor('locations')} variant="text">
            Cancel
          </LinkAction>
          <Action variant="contained" onClick={save} reason={manageReason(v) ?? badName ?? (!spec.provider ? 'Name the provider' : null)}>
            {isNew ? 'Add' : 'Save'}
          </Action>
        </Box>
      </Panel>
    </Page>
  );
}
