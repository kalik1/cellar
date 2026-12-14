/*
 * Backup repositories (Kopia): one per namespace, storage location and
 * type, where file copies and copied snapshots keep their data. Each with
 * its phase, location, last maintenance and its result, the maintenance
 * Jobs Velero ran for it, and the settings it runs with; the maintenance
 * settings and repository settings ConfigMaps (repositories/maintenance,
 * repositories/settings); a repository's page (repositories/<name>) edits
 * its maintenance frequency.
 *
 * "Run maintenance now": Velero 1.19 has no safe trigger. Its
 * repo-maintenance command is internal ("not intended to be run directly
 * by users"); the server starts a maintenance Job when the last one is
 * older than spec.maintenanceFrequency, checking every 5 minutes and when
 * the spec changes. Cellar says so, and offers the frequency.
 */

import { K8s } from '@kinvolk/headlamp-plugin/lib';
import Box from '@mui/material/Box';
import React from 'react';
import { useNow } from '../../api/derived';
import { readItems, useListState, useVelero } from '../../api/velero';
import { dateTime, goDurationWords, ms, parseGoDuration, relative, spanShort } from '../../model/format';
import { labelValue } from '../../model/names';
import { repositoryPhase } from '../../model/phase';
import { effectiveJobConfig, parseMaintenance, parseRepoSettings, repoKey } from '../../model/repoConfig';
import { BackupRepository, Obj } from '../../model/types';
import { hrefFor, locationHref, useNav, ViewProps } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { Column, DataTable } from '../../ui/DataTable';
import { DurationInput, Field } from '../../ui/form';
import { Action, Empty, KV, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { Footnote } from '../server/cm';
import { noteWrite, useFresh } from '../server/fresh';
import { FlagNote } from '../server/owner';
import { RepoConfigEditor } from './Settings';

const REPO_LABEL = 'velero.io/repo-name';
const EDIT_ROLE = 'Your role cannot change repositories (cellar-admin)';

/** The maintenance Jobs of Velero's namespace (label velero.io/repo-name). */
function useJobs(): { jobs: Obj[] | null; forbidden: boolean } {
  const v = useVelero();
  const l = useListState((K8s.ResourceClasses as any).Job, { namespace: v.ns, labelSelector: REPO_LABEL, refetchInterval: 60_000 });
  return { jobs: readItems(l), forbidden: l.forbidden };
}

function jobState(j: Obj): { tone: 'ok' | 'err' | 'move' | 'idle'; word: string } {
  const s = j.status ?? {};
  if ((s.conditions ?? []).some((c: any) => c.type === 'Complete' && c.status === 'True') || s.succeeded) return { tone: 'ok', word: 'Succeeded' };
  if ((s.conditions ?? []).some((c: any) => c.type === 'Failed' && c.status === 'True') || s.failed) return { tone: 'err', word: 'Failed' };
  if (s.active) return { tone: 'move', word: 'Running' };
  return { tone: 'idle', word: 'Waiting' };
}

const lastRun = (r: BackupRepository) => {
  const h = r.status?.recentMaintenance ?? [];
  return h[h.length - 1];
};

export default function RepositoriesView({ a }: ViewProps) {
  if (a === 'maintenance') return <RepoConfigEditor kind="maintenance" />;
  if (a === 'settings') return <RepoConfigEditor kind="settings" />;
  if (a) return <RepositoryPage name={a} />;
  return <Repositories />;
}

function Repositories() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const now = useNow(30_000);
  const repos = (useFresh('BackupRepository', v.repositories) ?? []) as BackupRepository[];
  const cms = useFresh('ConfigMap', v.configMaps);
  const maint = v.server.configMaps.repoMaintenance;
  const settings = v.server.configMaps.backupRepository;
  const maintCm = maint ? cms?.find(c => c.metadata.name === maint) : undefined;
  const setCm = settings ? cms?.find(c => c.metadata.name === settings) : undefined;
  const cols: Column<BackupRepository>[] = [
    { id: 'ns', header: 'Volumes of', sort: r => r.spec?.volumeNamespace ?? '', cell: r => <Mono>{r.spec?.volumeNamespace ?? '—'}</Mono>, width: 220 },
    { id: 'loc', header: 'Location', sort: r => r.spec?.backupStorageLocation ?? '', cell: r => <RLink to={locationHref(r.spec?.backupStorageLocation ?? '')}>{r.spec?.backupStorageLocation}</RLink> },
    {
      id: 'phase',
      header: 'State',
      sort: r => r.status?.phase ?? '',
      cell: r => (
        <Box sx={{ whiteSpace: 'normal' }}>
          <StateLabel tone={repositoryPhase(r).tone}>{repositoryPhase(r).word}</StateLabel>
          {r.status?.phase === 'NotReady' && r.status?.message && <Box sx={{ fontSize: t.type.small, color: 'error.main', maxWidth: 360, overflowWrap: 'anywhere' }}>{r.status.message.slice(0, 200)}</Box>}
        </Box>
      ),
    },
    { id: 'last', header: 'Last maintenance', sort: r => ms(r.status?.lastMaintenanceTime) ?? 0, cell: r => relative(ms(r.status?.lastMaintenanceTime), now) },
    {
      id: 'result',
      header: 'Its result',
      sort: r => lastRun(r)?.result ?? '',
      cell: r => {
        const l = lastRun(r);
        return l ? <StateLabel tone={l.result === 'Failed' ? 'err' : 'ok'} title={l.message}>{l.result}</StateLabel> : <Box component="span" sx={{ color: t.muted }}>none yet</Box>;
      },
    },
    { id: 'freq', header: 'Every', sort: r => parseGoDuration(r.spec?.maintenanceFrequency) ?? 0, cell: r => goDurationWords(r.spec?.maintenanceFrequency), minWidth: 900 },
    {
      id: 'next',
      header: 'Next due',
      sort: r => (ms(r.status?.lastMaintenanceTime) ?? 0) + (parseGoDuration(r.spec?.maintenanceFrequency) ?? 0),
      cell: r => {
        const last = ms(r.status?.lastMaintenanceTime);
        const f = parseGoDuration(r.spec?.maintenanceFrequency);
        if (last === null || f === null) return '—';
        const due = last + f;
        return due <= now ? 'now (within 5 minutes)' : relative(due, now);
      },
      minWidth: 1000,
    },
    { id: 'type', header: 'Type', sort: r => r.spec?.repositoryType ?? '', cell: r => r.spec?.repositoryType ?? '—', minWidth: 1100 },
  ];
  return (
    <Page title="Repositories" subtitle="Where file copies and copied snapshots keep their data in a storage location: one Kopia repository per namespace and location. Maintenance frees the space of deleted backups.">
      <Panel title="Repositories" icon="mdi:database-lock-outline" dense>
        <DataTable
          label="Backup repositories"
          rows={repos}
          columns={cols}
          rowKey={r => r.metadata.name}
          onOpen={r => nav.go('repositories', r.metadata.name)}
          initialSort={{ id: 'ns', dir: 'asc' }}
          empty={<Empty icon="mdi:database-off-outline" title={v.repositories.loaded ? 'No repository yet' : 'Loading'}>Velero makes one the first time a backup copies a volume of a namespace to a location.</Empty>}
        />
        <Footnote>
          Velero 1.19 has no command to run maintenance now: its repo-maintenance command is internal. A Job starts when the last maintenance is older than the repository&apos;s
          frequency (the server looks every 5 minutes); shorten the frequency on a repository&apos;s page to bring it forward.
        </Footnote>
      </Panel>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
        <ConfigPanel title="Maintenance settings" to={hrefFor('repositories', 'maintenance')} flag="repo-maintenance-job-configmap" name={maint} cm={maintCm} problems={maintCm ? parseMaintenance(maintCm).problems : []} />
        <ConfigPanel title="Repository settings" to={hrefFor('repositories', 'settings')} flag="backup-repository-configmap" name={settings} cm={setCm} problems={setCm ? parseRepoSettings(setCm).problems : []} />
      </Box>
    </Page>
  );
}

function ConfigPanel({ title, to, flag, name, cm, problems }: { title: string; to: string; flag: string; name?: string; cm?: Obj; problems: string[] }) {
  const t = useTokens();
  return (
    <Panel title={title} icon="mdi:tune-variant" actions={<LinkAction to={to} icon="mdi:pencil-outline">{name ? 'Edit' : 'Prepare'}</LinkAction>}>
      <Box sx={{ fontSize: t.type.body, color: t.muted, mb: 1 }}>
        <FlagNote flag={flag} value={name} />
      </Box>
      {name && (
        <Box sx={{ fontSize: t.type.body }}>
          {!cm ? (
            <StateLabel tone="err">Missing: Velero does not start without it</StateLabel>
          ) : problems.length ? (
            <StateLabel tone="err">{problems[0]}</StateLabel>
          ) : (
            <StateLabel tone="ok">{`Valid: ${Object.keys(cm.data ?? {}).join(', ')}`}</StateLabel>
          )}
        </Box>
      )}
    </Panel>
  );
}

function RepositoryPage({ name }: { name: string }) {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(30_000);
  const repo = (useFresh('BackupRepository', v.repositories) ?? []).find(r => r.metadata.name === name) as BackupRepository | undefined;
  const { jobs, forbidden } = useJobs();
  const cms = useFresh('ConfigMap', v.configMaps);
  const [freq, setFreq] = React.useState<string | undefined>();
  if (!repo)
    return (
      <Page title={`Repository ${name}`}>
        <Notice tone={v.repositories.loaded ? 'err' : 'idle'} title={v.repositories.loaded ? `No repository ${name}` : 'Loading'} action={<LinkAction to={hrefFor('repositories')}>Back to Repositories</LinkAction>} />
      </Page>
    );
  const s = repo.status ?? {};
  const mine = (jobs ?? []).filter(j => j.metadata.labels?.[REPO_LABEL] === labelValue(repo.metadata.name)).sort((a, b) => (ms(b.metadata.creationTimestamp) ?? 0) - (ms(a.metadata.creationTimestamp) ?? 0));
  const maintName = v.server.configMaps.repoMaintenance;
  const maintCm = maintName ? cms?.find(c => c.metadata.name === maintName) : undefined;
  const eff = effectiveJobConfig(maintCm ? parseMaintenance(maintCm).entries : {}, repo);
  const last = ms(s.lastMaintenanceTime);
  const f = parseGoDuration(repo.spec?.maintenanceFrequency);
  const value = freq ?? repo.spec?.maintenanceFrequency;
  const valueMs = parseGoDuration(value);
  const changeFreq = () => {
    const before = { ...repo, apiVersion: 'velero.io/v1', kind: 'BackupRepository' };
    const after = { ...before, spec: { ...before.spec, maintenanceFrequency: value } };
    previewChange({
      title: `Maintain ${repo.metadata.name} every ${goDurationWords(value)}`,
      op: 'update',
      before,
      after,
      action: 'Change frequency',
      consequences: [
        last !== null && valueMs !== null && last + valueMs <= Date.now()
          ? 'The last maintenance is older than this: Velero starts a maintenance Job at once (it reacts to the change).'
          : `The next maintenance is due ${last !== null && valueMs !== null ? relative(last + valueMs, Date.now()) : 'after the first one'}.`,
        'Maintenance frees the space of deleted backups; it reads and rewrites repository indexes, so very frequent runs cost storage requests.',
      ],
      onDone: result => {
        if (result) noteWrite('BackupRepository', repo.metadata.namespace, repo.metadata.name, result);
        setFreq(undefined);
        v.refresh();
      },
    });
  };
  const jobCols: Column<Obj>[] = [
    { id: 'name', header: 'Job', sort: j => j.metadata.name, cell: j => <Mono>{j.metadata.name}</Mono>, width: 320 },
    { id: 'state', header: 'State', sort: j => jobState(j).word, cell: j => <StateLabel tone={jobState(j).tone}>{jobState(j).word}</StateLabel> },
    { id: 'start', header: 'Started', sort: j => ms(j.status?.startTime) ?? 0, cell: j => dateTime(ms(j.status?.startTime), now) },
    { id: 'took', header: 'Took', sort: j => (ms(j.status?.completionTime) ?? 0) - (ms(j.status?.startTime) ?? 0), cell: j => (ms(j.status?.completionTime) && ms(j.status?.startTime) ? spanShort((ms(j.status?.completionTime) as number) - (ms(j.status?.startTime) as number)) : '—') },
  ];
  return (
    <Page
      title={`Repository ${repo.metadata.name}`}
      subtitle={`The Kopia repository of the namespace ${repo.spec?.volumeNamespace} in the storage location ${repo.spec?.backupStorageLocation}.`}
      actions={
        <LinkAction to={hrefFor('repositories')} variant="text">
          Back to Repositories
        </LinkAction>
      }
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
        <Panel title="Repository">
          <KV
            labelWidth={200}
            rows={[
              ['State', <StateLabel key="s" tone={repositoryPhase(repo).tone}>{repositoryPhase(repo).word}</StateLabel>],
              s.message ? ['Message', <Box key="m" component="span" sx={{ overflowWrap: 'anywhere' }}>{s.message}</Box>] : null,
              ['Volumes of', <Mono key="n">{repo.spec?.volumeNamespace}</Mono>],
              ['Storage location', <RLink key="l" to={locationHref(repo.spec?.backupStorageLocation ?? '')}>{repo.spec?.backupStorageLocation}</RLink>],
              ['Type', repo.spec?.repositoryType ?? '—'],
              repo.spec?.resticIdentifier ? ['Restic identifier', `${repo.spec.resticIdentifier} (Restic is gone in Velero 1.19: this repository cannot be read)`] : null,
              ['Settings it got', Object.keys(repo.spec?.repositoryConfig ?? {}).length ? Object.entries(repo.spec?.repositoryConfig ?? {}).map(([a, b]) => `${a} ${b}`).join(', ') : 'Kopia’s defaults'],
              ['Last maintenance', last ? `${dateTime(last, now)} (${relative(last, now)})` : 'none yet'],
              ['Next due', last !== null && f !== null ? (last + f <= now ? 'now (within 5 minutes)' : `${dateTime(last + f, now)} (${relative(last + f, now)})`) : '—'],
            ]}
          />
        </Panel>
        <Panel title="Maintenance">
          <Field label="Every" field="spec.maintenanceFrequency" help="Velero starts a maintenance Job when the last one is older than this (1 hour for Kopia unless the server says otherwise).">
            <DurationInput value={value} onChange={setFreq} presets={[{ label: '1 hour', value: '1h0m0s' }, { label: '6 hours', value: '6h0m0s' }, { label: '1 day', value: '24h0m0s' }, { label: '7 days', value: '168h0m0s' }]} />
          </Field>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Action onClick={changeFreq} reason={v.permissions.editRepositories === false ? EDIT_ROLE : value === repo.spec?.maintenanceFrequency ? 'Nothing changed' : valueMs === null || valueMs <= 0 ? 'Not a duration' : null}>
              Change frequency
            </Action>
          </Box>
          <Box sx={{ mt: 1.5 }}>
            <KV
              labelWidth={200}
              rows={[
                ['Finished Jobs kept', `${eff.keepLatestMaintenanceJobs}${eff.from.keepLatestMaintenanceJobs === 'default' ? ' (Velero’s default)' : ` (${eff.from.keepLatestMaintenanceJobs} settings)`}`],
                ['Job resources', eff.podResources ? Object.entries(eff.podResources).map(([a, b]) => `${a} ${b}`).join(', ') : 'none set'],
                eff.priorityClassName ? ['Priority class', eff.priorityClassName] : null,
                ['Settings key', <Mono key="k">{repoKey(repo)}</Mono>],
              ]}
            />
          </Box>
        </Panel>
      </Box>
      <Panel title="Recent maintenance" dense>
        {(s.recentMaintenance ?? []).length ? (
          <DataTable
            label="Recent maintenance"
            rows={[...(s.recentMaintenance ?? [])].reverse()}
            rowKey={m => `${m.startTimestamp}`}
            columns={[
              { id: 'start', header: 'Started', sort: m => ms(m.startTimestamp) ?? 0, cell: m => dateTime(ms(m.startTimestamp), now) },
              { id: 'result', header: 'Result', sort: m => m.result ?? '', cell: m => <StateLabel tone={m.result === 'Failed' ? 'err' : 'ok'}>{m.result ?? '—'}</StateLabel> },
              { id: 'took', header: 'Took', sort: m => (ms(m.completeTimestamp) ?? 0) - (ms(m.startTimestamp) ?? 0), cell: m => (ms(m.completeTimestamp) ? spanShort((ms(m.completeTimestamp) as number) - (ms(m.startTimestamp) ?? 0)) : '—') },
              { id: 'msg', header: 'Message', sort: m => m.message ?? '', cell: m => <Box component="span" sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{m.message ?? ''}</Box>, width: 480 },
            ]}
          />
        ) : (
          <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>No maintenance yet.</Box>
        )}
      </Panel>
      <Panel title="Maintenance Jobs" dense>
        {forbidden ? (
          <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>Your role cannot list Jobs in {v.ns} (cellar-viewer reads them).</Box>
        ) : (
          <DataTable label="Maintenance Jobs" rows={mine} columns={jobCols} rowKey={j => j.metadata.name} empty={<Empty icon="mdi:briefcase-off-outline" title="No Job kept">Velero keeps the latest {eff.keepLatestMaintenanceJobs}.</Empty>} />
        )}
      </Panel>
    </Page>
  );
}
