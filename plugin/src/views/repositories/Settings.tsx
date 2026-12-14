/*
 * The two repository ConfigMaps: maintenance Jobs (--repo-maintenance-job-configmap:
 * "global" and per-repository keys, each JSON) and repository settings
 * (--backup-repository-configmap: a key per repository type, kopia, with
 * cacheLimitMB and fullMaintenanceInterval). Velero's server reads both at
 * start and refuses to start with a missing one or a key that is not JSON
 * of the right types: Cellar checks before Save.
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import React from 'react';
import { useVelero } from '../../api/velero';
import { NodeAgentConfig, PodResources } from '../../model/nodeAgentConfig';
import {
  DEFAULT_CACHE_LIMIT_MB,
  DEFAULT_KEEP_JOBS,
  entriesData,
  FULL_INTERVALS,
  GLOBAL_KEY,
  GLOBAL_ONLY,
  JobConfigs,
  parseMaintenance,
  parseRepoSettings,
  repoKey,
  RepoSettings,
} from '../../model/repoConfig';
import { BackupRepository, Obj } from '../../model/types';
import { hrefFor } from '../../shell/nav';
import { DetailsSwitch, Field, FormSection, KeyValueInput, NumberInput, SelectInput, TextInput, YamlInput } from '../../ui/form';
import { Action, IconAction, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { ADMIN, asConfigMap, Checks, newConfigMap, RawText, useConfigMapRights, writeConfigMap } from '../server/cm';
import { useFresh } from '../server/fresh';
import { FlagNote } from '../server/owner';

type Kind = 'maintenance' | 'settings';

const META: Record<Kind, { title: string; flag: string; intro: string; key: (v: ReturnType<typeof useVelero>) => string | undefined }> = {
  maintenance: {
    title: 'Maintenance settings',
    flag: 'repo-maintenance-job-configmap',
    intro: 'The Jobs that maintain each repository (garbage collection of deleted data): how many finished Jobs to keep, their resources, where they run.',
    key: v => v.server.configMaps.repoMaintenance,
  },
  settings: {
    title: 'Repository settings',
    flag: 'backup-repository-configmap',
    intro: 'Settings Velero gives each new Kopia repository: its local cache size and how often a full maintenance runs.',
    key: v => v.server.configMaps.backupRepository,
  },
};

/** The text per data key, from a ConfigMap or the defaults Cellar suggests. */
function textsOf(cm: Obj | null, kind: Kind): Record<string, string> {
  if (cm?.data && Object.keys(cm.data).length) return { ...cm.data };
  return kind === 'maintenance' ? entriesData({ [GLOBAL_KEY]: { keepLatestMaintenanceJobs: DEFAULT_KEEP_JOBS } }) : entriesData({ kopia: { cacheLimitMB: DEFAULT_CACHE_LIMIT_MB, fullMaintenanceInterval: 'normalGC' } });
}

export function RepoConfigEditor({ kind }: { kind: Kind }) {
  const t = useTokens();
  const v = useVelero();
  const meta = META[kind];
  const flagName = meta.key(v);
  const cms = useFresh('ConfigMap', v.configMaps);
  const rights = useConfigMapRights();
  const [name, setNameRaw] = React.useState(flagName ?? '');
  const [touched, setTouched] = React.useState(false);
  const setName = (x: string) => {
    setTouched(true);
    setNameRaw(x);
  };
  // The Deployment may be read after the first render: take the flag's name once it is known.
  React.useEffect(() => {
    if (!touched && flagName) setNameRaw(flagName);
  }, [flagName, touched]);
  const live = name ? cms?.find(c => c.metadata.name === name) ?? null : null;
  const [texts, setTexts] = React.useState<Record<string, string> | null>(null);
  React.useEffect(() => {
    if (cms) setTexts(textsOf(live, kind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, !!cms, live?.metadata.resourceVersion]);
  const [tab, setTab] = React.useState<'form' | 'json'>('form');
  if (!texts) return <Page title={meta.title}>{null}</Page>;
  const draftCm = { metadata: { name }, data: texts } as Obj;
  const parsed = kind === 'maintenance' ? parseMaintenance(draftCm) : parseRepoSettings(draftCm);
  const dirty = !live || JSON.stringify(live.data ?? {}) !== JSON.stringify(texts);
  const read = !!name && name === flagName;
  const setEntry = (k: string, value: object | undefined) => {
    const next = { ...texts };
    if (value === undefined) delete next[k];
    else next[k] = entriesData({ [k]: value })[k];
    setTexts(next);
  };
  const save = () =>
    writeConfigMap({
      title: `${live ? 'Save' : 'Create'} the ${meta.title.toLowerCase()} ${name}`,
      before: live,
      after: live ? asConfigMap({ ...live, data: texts }) : newConfigMap(name, v.ns, texts),
      consequences: [
        ...(kind === 'maintenance'
          ? ['Velero reads it each time it starts a maintenance Job: the next Jobs run with it.']
          : ['Velero copies it into each repository it creates from now on (spec.repositoryConfig); existing repositories keep what they got.']),
        read ? 'Velero checks it at its next start too; Cellar checked it as Velero does, so the server will start.' : `Velero does not read it until its --${meta.flag} flag names it.`,
      ],
      refresh: v.refresh,
    });
  const problems = [...parsed.problems, ...(Object.keys(texts).length ? [] : ['No data: Velero does not start with an empty ConfigMap'])];
  return (
    <Page
      title={meta.title}
      subtitle={
        <>
          {meta.intro} <FlagNote flag={meta.flag} value={flagName} />
        </>
      }
      actions={
        <LinkAction to={hrefFor('repositories')} variant="text">
          Back to Repositories
        </LinkAction>
      }
    >
      {!flagName && (
        <Notice tone="idle" title="Velero reads no such ConfigMap">
          {kind === 'maintenance' ? 'Maintenance Jobs run with Velero’s defaults (3 finished Jobs kept, no resource limits).' : 'New repositories get Kopia’s defaults (a 5000 MB cache, full maintenance every 24 hours).'} You can
          prepare a ConfigMap here; Velero reads it once its flag names it.
        </Notice>
      )}
      {flagName && cms && !cms.some(c => c.metadata.name === flagName) && (
        <Notice tone="err" title={`The ConfigMap ${flagName} does not exist`}>
          The server flag names it, so Velero does not start until it exists. Create it here.
        </Notice>
      )}
      <Panel dense title="Settings" actions={<DetailsSwitch />}>
        <Box sx={{ px: 2, pt: 1 }}>
          <Field label="ConfigMap" field="metadata.name" help={read ? 'The one Velero reads.' : flagName ? `Velero reads ${flagName}, not this one.` : undefined}>
            <TextInput value={name || undefined} onChange={x => setName(x ?? '')} mono width={360} placeholder={kind === 'maintenance' ? 'velero-repo-maintenance' : 'velero-backup-repository'} />
          </Field>
        </Box>
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or JSON" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="json" label="JSON" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'json' ? (
            <JsonKeys texts={texts} setTexts={setTexts} />
          ) : kind === 'maintenance' ? (
            <MaintenanceForm texts={texts} entries={parsed.entries as Record<string, JobConfigs>} setEntry={setEntry} />
          ) : (
            <SettingsForm texts={texts} entries={parsed.entries as Record<string, RepoSettings>} setEntry={setEntry} />
          )}
        </Box>
        <Box sx={{ px: 2, py: 1.5, borderTop: `1px solid ${t.rule}`, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          <Checks problems={problems} notes={parsed.notes} ok="Velero starts with these settings." />
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Action onClick={() => setTexts(textsOf(live, kind))} reason={!dirty ? 'Nothing changed' : null}>
              Discard changes
            </Action>
            <Action
              variant="contained"
              icon="mdi:content-save-outline"
              onClick={save}
              reason={rights[live ? 'update' : 'create'] === false ? ADMIN : !name ? 'Name the ConfigMap' : problems.length ? 'Velero would not start: fix the problems first' : !dirty ? 'Nothing changed' : null}
            >
              {live ? 'Save' : 'Create'}
            </Action>
          </Box>
        </Box>
      </Panel>
    </Page>
  );
}

function JsonKeys({ texts, setTexts }: { texts: Record<string, string>; setTexts: (x: Record<string, string>) => void }) {
  const t = useTokens();
  const [newKey, setNewKey] = React.useState<string | undefined>();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}>
      {Object.entries(texts).map(([k, val]) => (
        <Box key={k}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ fontWeight: 600, flex: 1 }}>
              <Mono>{k}</Mono>
            </Box>
            <IconAction
              icon="mdi:close"
              label={`Remove ${k}`}
              onClick={() => {
                const n = { ...texts };
                delete n[k];
                setTexts(n);
              }}
            />
          </Box>
          <RawText value={val} onChange={x => setTexts({ ...texts, [k]: x })} label={`The JSON of ${k}`} rows={6} />
        </Box>
      ))}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        <TextInput value={newKey} onChange={setNewKey} placeholder="New key" mono width={300} />
        <Action icon="mdi:plus" onClick={() => newKey && (setTexts({ ...texts, [newKey]: '{}' }), setNewKey(undefined))} reason={!newKey ? 'Name the key' : newKey in texts ? 'That key exists' : null}>
          Add key
        </Action>
      </Box>
      <Box sx={{ fontSize: t.type.small, color: t.muted }}>Each key holds one JSON object.</Box>
    </Box>
  );
}

/* ---------------------------------------------------------- maintenance */

function MaintenanceForm({ texts, entries, setEntry }: { texts: Record<string, string>; entries: Record<string, JobConfigs>; setEntry: (k: string, v: object | undefined) => void }) {
  const t = useTokens();
  const v = useVelero();
  const repos = v.repositories.items as BackupRepository[];
  const [add, setAdd] = React.useState<string | undefined>();
  const keys = Object.keys(texts).sort((a, b) => (a === GLOBAL_KEY ? -1 : b === GLOBAL_KEY ? 1 : a.localeCompare(b)));
  return (
    <Box>
      {keys.map(k =>
        entries[k] ? (
          <JobEntry key={k} k={k} c={entries[k]} onChange={x => setEntry(k, x)} onRemove={() => setEntry(k, undefined)} repo={repos.find(r => repoKey(r) === k)} />
        ) : (
          <Notice key={k} tone="err" title={`${k} does not parse`} sx={{ my: 1 }}>
            Fix it in the JSON tab.
          </Notice>
        )
      )}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 1, flexWrap: 'wrap' }}>
        <SelectInput
          value={add}
          onChange={setAdd}
          options={[
            ...(texts[GLOBAL_KEY] ? [] : [{ value: GLOBAL_KEY, label: 'Every repository (global)' }]),
            ...repos.filter(r => !(repoKey(r) in texts)).map(r => ({ value: repoKey(r), label: `${r.spec?.volumeNamespace} in ${r.spec?.backupStorageLocation} (${repoKey(r)})` })),
          ]}
          empty="Settings for…"
        />
        <Action icon="mdi:plus" onClick={() => add && (setEntry(add, {}), setAdd(undefined))} reason={!add ? 'Choose what the settings are for' : null}>
          Add
        </Action>
      </Box>
      <Box sx={{ fontSize: t.type.small, color: t.muted, maxWidth: '80ch' }}>
        A repository&apos;s own settings win for kept Jobs, resources and where Jobs run; priority class, labels, annotations and tolerations come from the global settings only. The key
        of a repository is its volume namespace, storage location and type.
      </Box>
    </Box>
  );
}

function JobEntry({ k, c, onChange, onRemove, repo }: { k: string; c: JobConfigs; onChange: (c: JobConfigs) => void; onRemove: () => void; repo?: BackupRepository }) {
  const t = useTokens();
  const global = k === GLOBAL_KEY;
  const set = (p: Partial<JobConfigs>) => onChange({ ...c, ...p });
  const res: PodResources = c.podResources ?? {};
  const aff = c.loadAffinity?.[0];
  return (
    <FormSection title={global ? 'Every repository (global)' : `Repository ${k}`} intro={!global && !repo ? 'No repository has this key now: it applies when Velero makes one.' : undefined}>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: -4 }}>
        <IconAction icon="mdi:close" label={`Remove the settings ${k}`} onClick={onRemove} />
      </Box>
      <Field label="Finished Jobs kept" field={`${k}.keepLatestMaintenanceJobs`} help={`Velero deletes older maintenance Jobs (${DEFAULT_KEEP_JOBS} by default).`}>
        <NumberInput value={c.keepLatestMaintenanceJobs} onChange={x => set({ keepLatestMaintenanceJobs: x })} min={0} />
      </Field>
      <Field label="Resources" field={`${k}.podResources`}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 180px))' }, gap: 1 }}>
          {(
            [
              ['cpuRequest', 'CPU request'],
              ['cpuLimit', 'CPU limit'],
              ['memoryRequest', 'Memory request'],
              ['memoryLimit', 'Memory limit'],
            ] as const
          ).map(([key, label]) => (
            <TextInput key={key} value={res[key]} onChange={x => set({ podResources: { ...res, [key]: x } })} placeholder={label} mono width={180} />
          ))}
        </Box>
      </Field>
      <Field label="Run on nodes with" field={`${k}.loadAffinity[0].nodeSelector.matchLabels`} help="Only the first rule is used.">
        <KeyValueInput value={aff?.nodeSelector?.matchLabels} onChange={x => set({ loadAffinity: x ? [{ ...(aff ?? {}), nodeSelector: { ...(aff?.nodeSelector ?? {}), matchLabels: x } }] as NodeAgentConfig['loadAffinity'] : undefined })} keyLabel="Label" valueLabel="Value" />
      </Field>
      {global ? (
        <>
          <Field label="Priority class" field={`${k}.priorityClassName`}>
            <TextInput value={c.priorityClassName} onChange={x => set({ priorityClassName: x })} mono width={280} />
          </Field>
          <Field label="Pod labels" field={`${k}.podLabels`}>
            <KeyValueInput value={c.podLabels} onChange={x => set({ podLabels: x })} />
          </Field>
          <Field label="Pod annotations" field={`${k}.podAnnotations`}>
            <KeyValueInput value={c.podAnnotations} onChange={x => set({ podAnnotations: x })} />
          </Field>
          <Field label="Tolerations" field={`${k}.tolerations`} help="As YAML: key, operator, value, effect.">
            <YamlInput label="Tolerations as YAML" rows={3} value={c.tolerations} onChange={x => set({ tolerations: Array.isArray(x) ? (x as JobConfigs['tolerations']) : undefined })} />
          </Field>
        </>
      ) : (
        GLOBAL_ONLY.some(g => c[g] !== undefined) && <Box sx={{ fontSize: t.type.small, color: 'warning.main' }}>Some keys here are read from the global settings only: see the notes below.</Box>
      )}
    </FormSection>
  );
}

/* ------------------------------------------------- repository settings */

function SettingsForm({ texts, entries, setEntry }: { texts: Record<string, string>; entries: Record<string, RepoSettings>; setEntry: (k: string, v: object | undefined) => void }) {
  const t = useTokens();
  const v = useVelero();
  const repos = v.repositories.items as BackupRepository[];
  const kopia = entries.kopia ?? {};
  return (
    <Box>
      {!('kopia' in texts) && (
        <Box sx={{ py: 1 }}>
          <Action icon="mdi:plus" onClick={() => setEntry('kopia', {})}>
            Add Kopia settings
          </Action>
        </Box>
      )}
      {'kopia' in texts && (
        <FormSection title="Kopia repositories" intro="Velero 1.19 makes only Kopia repositories.">
          <Field label="Cache limit (MB)" field="kopia.cacheLimitMB" help={`Local cache of each repository, per node agent and data mover (${DEFAULT_CACHE_LIMIT_MB} MB by default).`}>
            <NumberInput value={typeof kopia.cacheLimitMB === 'number' ? kopia.cacheLimitMB : undefined} onChange={x => setEntry('kopia', { ...kopia, cacheLimitMB: x })} min={0} />
          </Field>
          <Field label="Full maintenance" field="kopia.fullMaintenanceInterval" help="How often a full maintenance (which frees deleted data) may run. Written when the Kopia repository is first made.">
            <SelectInput
              value={typeof kopia.fullMaintenanceInterval === 'string' ? kopia.fullMaintenanceInterval : undefined}
              onChange={x => setEntry('kopia', { ...kopia, fullMaintenanceInterval: x })}
              options={FULL_INTERVALS.map(f => ({ value: f.value, label: f.words }))}
              empty="Kopia's default (24 hours)"
            />
          </Field>
        </FormSection>
      )}
      <FormSection title="What existing repositories got" intro="Velero copied these settings into each repository when it made it; changing the ConfigMap does not change them.">
        {repos.length ? (
          <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: t.type.body }}>
            {repos.map(r => (
              <li key={r.metadata.name}>
                <Mono>{r.metadata.name}</Mono>:{' '}
                {Object.keys(r.spec?.repositoryConfig ?? {}).length ? Object.entries(r.spec?.repositoryConfig ?? {}).map(([a, b]) => `${a} ${b}`).join(', ') : 'Kopia’s defaults'}
              </li>
            ))}
          </Box>
        ) : (
          <Box sx={{ fontSize: t.type.body, color: t.muted }}>No repository yet.</Box>
        )}
      </FormSection>
    </Box>
  );
}
