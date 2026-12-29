/*
 * A restore's page. The band is the mapping (where each namespace went)
 * with what Velero did in each (created, updated, skipped, failed, from
 * the restore's resource list), the result in words, and what is true of
 * the volumes: a restore from snapshots completes before their data is
 * there (each claim is filled when a pod first mounts it), so the page
 * says where each claim stands now. Tabs: warnings and errors, objects,
 * volumes, item operations, log, YAML. Delete removes the record and its
 * files in the location, never what it restored.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import yaml from 'js-yaml';
import React from 'react';
import { ArtifactState, saveFile, useArtifact } from '../../api/artifacts';
import { useNow } from '../../api/derived';
import { useVelero, VeleroData } from '../../api/velero';
import { problemCount, Problems, resourceListOf, resultsOf } from '../../model/artifacts';
import { bytes, count, dateTime, ms, percent, relative, spanShort } from '../../model/format';
import { labelValue } from '../../model/names';
import { isRestoreFinal, restorePhase, transferPhase } from '../../model/phase';
import { outcomesByNamespace, RestoredItem, restoredItems, RestoredVolume, restoredVolumes, RestoreOperation,restoreOperations } from '../../model/restoreFiles';
import { mappingRows, mappingWords, namespacesInList, restoreSource, sourceNamespaces } from '../../model/restoreSpec';
import { LABELS, Obj, Restore } from '../../model/types';
import { backupHref, hrefFor, useNav } from '../../shell/nav';
import { ArtifactGate, ViaNote } from '../../ui/ArtifactState';
import { previewChange } from '../../ui/ChangeDialog';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, KV, LinkAction, Mono, Notice, Page, Panel, Progress, RLink, Toolbar } from '../../ui/kit';
import { LogViewer } from '../../ui/LogViewer';
import { Glyph, StateLabel } from '../../ui/Mark';
import { RESTORE_REASON } from '../../ui/reasons';
import { bandButton, STATE } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { artifactContext } from '../backups/actions';
import { MappingBand, outcomeNote, targetNote } from './MappingBand';
import { RestoreWaiting, waitingNow, waitsOf } from './Waiting';

export const TABS = [
  { id: 'problems', label: 'Warnings and errors' },
  { id: 'objects', label: 'Objects' },
  { id: 'volumes', label: 'Volumes' },
  { id: 'operations', label: 'Item operations' },
  { id: 'logs', label: 'Log' },
  { id: 'yaml', label: 'YAML' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** A restore's page; one named like a route word ("new", "modifiers") always carries its tab. */
export function restoreLink(name: string, tab?: string): string {
  return hrefFor('restores', name, tab ?? (['new', 'modifiers'].includes(name) ? 'problems' : undefined));
}

/** The context to read a restore's files: its backup's location. */
function restoreContext(v: VeleroData, r: Restore) {
  const b = restoreSource(r.spec, v.backups.items) ?? (r.spec?.backupName ? ({ metadata: { name: r.spec.backupName }, spec: {} } as any) : null);
  return b ? artifactContext(v, b) : null;
}

const readableOf = (r: Restore) => isRestoreFinal(r) && r.status?.phase !== 'FailedValidation';

/* ------------------------------------------------------------ volumes now */

interface VolumeNow {
  v: RestoredVolume;
  pvc: Obj | null | undefined;
  transfer?: Obj;
}

/** Where a restored volume stands now, honestly: a claim from a snapshot fills when a pod mounts it. */
function volumeState(x: VolumeNow): { tone: 'ok' | 'warn' | 'err' | 'move' | 'idle'; text: string } {
  const phase = x.pvc?.status?.phase;
  if (x.transfer) {
    const p = transferPhase(x.transfer);
    if (x.transfer.status?.phase !== 'Completed') return { tone: p.tone, text: `Copying back: ${p.word.toLowerCase()}` };
  }
  if (x.pvc === null) return { tone: 'idle', text: 'Its claim is not in the cluster any more' };
  if (x.pvc === undefined) return { tone: 'idle', text: 'Cannot tell' };
  if (phase === 'Bound') return { tone: 'ok', text: x.v.how === 'snapshot' ? 'Created from the snapshot: the data is there' : 'Bound: the data is there' };
  if (phase === 'Pending')
    return x.v.how === 'snapshot'
      ? { tone: 'warn', text: 'Waiting for a pod to use it: the volume is created from the snapshot then' }
      : { tone: 'warn', text: 'Waiting for a pod to use it' };
  return { tone: 'err', text: phase ? `Claim ${phase}` : 'Cannot tell' };
}

function useVolumesNow(r: Restore, vols: RestoredVolume[] | null): VolumeNow[] {
  const v = useVelero();
  return React.useMemo(() => {
    if (!vols) return [];
    const pvcs = v.pvcs.loaded && !v.pvcs.error ? v.pvcs.items : null;
    const name = labelValue(r.metadata.name);
    const dds = v.dataDownloads.items.filter(d => d.metadata.labels?.[LABELS.restoreName] === name);
    const pvrs = v.podVolumeRestores.items.filter(d => d.metadata.labels?.[LABELS.restoreName] === name);
    return vols.map(x => ({
      v: x,
      pvc: pvcs ? pvcs.find(p => p.metadata.namespace === x.namespace && p.metadata.name === x.pvc) ?? null : undefined,
      transfer:
        x.how === 'data-mover'
          ? dds.find(d => d.spec?.targetVolume?.namespace === x.namespace && d.spec?.targetVolume?.pvc === x.pvc)
          : x.how === 'file-copy'
          ? pvrs.find(p => p.spec?.pod?.namespace === x.namespace && (p.spec?.volume === x.pvc || p.spec?.pod?.name === x.detail))
          : undefined,
    }));
  }, [vols, v.pvcs, v.dataDownloads.items, v.podVolumeRestores.items, r.metadata.name]);
}

/* -------------------------------------------------------------------- band */

function RestoreBand({ r, items, vols }: { r: Restore; items: RestoredItem[] | null; vols: VolumeNow[] }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const now = useNow(15_000);
  const p = restorePhase(r);
  const b = restoreSource(r.spec, v.backups.items);
  const list = useArtifact(b ? artifactContext(v, b) : null, 'BackupResourceList', b?.metadata.name ?? '', !!b && readableOf(r));
  const counts = React.useMemo(() => (list.data?.json ? namespacesInList(resourceListOf(list.data.json)) : null), [list.data]);
  const sources = sourceNamespaces(b, counts);
  const clusterNs = v.namespaces.items.map(n => n.metadata.name);
  const rows = mappingRows(sources.names, counts, r.spec, clusterNs);
  const outcomes = items ? outcomesByNamespace(items) : null;
  const start = ms(r.status?.startTimestamp);
  const end = ms(r.status?.completionTimestamp);
  const waiting = vols.filter(x => volumeState(x).tone === 'warn' || volumeState(x).tone === 'move');
  // Copies back that wait for a pod to use their claim: the restore does not move until one does.
  const held = waitsOf(r, waitingNow(v));
  const headline = held.length
    ? `${p.word}: waiting for something to use ${count(held.length, 'volume')}`
    : r.status?.phase === 'Completed' && waiting.length
      ? `Completed: objects restored, ${count(waiting.length, 'volume')} not filled yet`
      : r.status?.phase === 'Completed'
      ? 'Completed'
      : p.word;
  const lines: React.ReactNode[] = [
    <>
      From{' '}
      {r.spec?.backupName ? (
        <RLink to={backupHref(r.spec.backupName)}>
          <Box component="span" sx={{ color: t.vaultText }}>
            <Mono>{r.spec.backupName}</Mono>
          </Box>
        </RLink>
      ) : (
        `the newest backup of ${r.spec?.scheduleName}`
      )}
      {start ? `, started ${dateTime(start, now)} (${relative(start, now)})` : ''}
      {end && start ? `, took ${spanShort(end - start)}` : ''}. {mappingWords(r.spec, sources.known ? sources.names : undefined)}.
    </>,
    r.status?.warnings || r.status?.errors ? `${count(r.status?.errors ?? 0, 'error')}, ${count(r.status?.warnings ?? 0, 'warning')}: see Warnings and errors.` : '',
    waiting.length ? `A restore from snapshots completes before the data is there: each volume is created when a pod first mounts its claim.` : '',
    (r.status?.validationErrors ?? []).length ? <Box component="span" sx={{ color: '#F3A6AD' }}>{r.status!.validationErrors!.join(' ')}</Box> : '',
    r.status?.failureReason ? <Box component="span" sx={{ color: '#F3A6AD' }}>{r.status.failureReason}</Box> : '',
  ];
  const delReason = v.permissions.deleteRestores === false ? 'Your role cannot delete restore records (cellar-admin)' : r.metadata.deletionTimestamp ? 'Velero is deleting it' : null;
  return (
    <MappingBand
      label={`Restore ${r.metadata.name}`}
      title={r.metadata.name}
      headline={headline}
      tone={held.length || (r.status?.phase === 'Completed' && waiting.length) ? 'warn' : p.tone}
      lines={lines}
      rows={rows}
      known={sources.known}
      notes={row => (outcomes && row.restored ? outcomeNote(outcomes.get(row.target)) ?? targetNote(row, r.spec?.existingResourcePolicy) : row.restored ? { tone: 'idle', text: isRestoreFinal(r) ? 'nothing listed' : 'not yet' } : targetNote(row, r.spec?.existingResourcePolicy))}
      actions={
        <>
          {b && (
            <LinkAction to={hrefFor('restores', 'new', undefined, undefined, { backup: b.metadata.name })} icon="mdi:backup-restore" sx={bandButton(t)} reason={v.permissions.createRestore === false ? RESTORE_REASON : null}>
              Restore again…
            </LinkAction>
          )}
          <Tooltip title={delReason ?? ''}>
            <span>
              <Button
                size="small"
                variant="outlined"
                disabled={!!delReason}
                startIcon={<Icon icon="mdi:delete-outline" width={17} />}
                onClick={() => deleteRestore(v, r, () => nav.go('restores'))}
                sx={{ textTransform: 'none', fontWeight: 600, ...bandButton(t), '&:hover': { borderColor: STATE.err, background: 'rgba(211,66,79,0.12)' } }}
              >
                Delete record
              </Button>
            </span>
          </Tooltip>
        </>
      }
      footer={!items && readableOf(r) ? 'What Velero did in each namespace shows once the restore’s object list is read (Objects tab).' : undefined}
    />
  );
}

export function deleteRestore(v: VeleroData, r: Restore, onDone?: () => void) {
  return previewChange({
    title: `Delete restore record ${r.metadata.name}`,
    op: 'delete',
    before: r,
    danger: true,
    action: 'Delete record',
    consequences: [
      'What it restored stays: namespaces, objects and volumes are not touched.',
      'Velero deletes its files in the storage location (its log, warnings and errors) before the record goes; if the location is unavailable, the record waits until it is reachable.',
    ],
    note: "Velero's server deletes the restore's files, then the record.",
    until: { type: 'gone', kind: 'Restore', namespace: v.ns, name: r.metadata.name },
    onDone: () => onDone?.(),
  });
}

/* -------------------------------------------------------------------- tabs */

function NoFiles({ r }: { r: Restore }) {
  if (r.status?.phase === 'FailedValidation')
    return (
      <Notice tone="err" title="Velero refused this restore before starting it">
        It changed nothing and has no files. {(r.status.validationErrors ?? []).join(' ')}
      </Notice>
    );
  return (
    <Notice tone="move" title="Still running">
      Its files are written when it finishes.
    </Notice>
  );
}

function ProblemList({ title, p, tone }: { title: string; p: Problems; tone: 'err' | 'warn' }) {
  const t = useTokens();
  const groups: [string, string[]][] = [['Velero', p.velero], ['Cluster objects', p.cluster], ...Object.entries(p.namespaces).map(([k, l]) => [`Namespace ${k}`, l] as [string, string[]])];
  const n = problemCount(p);
  return (
    <Panel title={`${title} (${n})`}>
      {!n && <Box sx={{ color: t.muted, fontSize: t.type.body }}>None.</Box>}
      {groups
        .filter(([, l]) => l.length)
        .map(([g, l]) => (
          <Box key={g} sx={{ mb: 1.5 }}>
            <Box sx={{ fontSize: t.type.body, fontWeight: 600, mb: 0.5 }}>{g}</Box>
            <Box component="ul" sx={{ m: 0, pl: 0, listStyle: 'none' }}>
              {l.map((x, i) => (
                <Box component="li" key={i} sx={{ display: 'flex', gap: 1, fontSize: t.type.body, py: 0.25, overflowWrap: 'anywhere' }}>
                  <Box sx={{ pt: 0.25 }}>
                    <Glyph tone={tone} size={9} />
                  </Box>
                  <span>{x}</span>
                </Box>
              ))}
            </Box>
          </Box>
        ))}
    </Panel>
  );
}

function ProblemsTab({ r }: { r: Restore }) {
  const v = useVelero();
  const readable = readableOf(r);
  const res = useArtifact(restoreContext(v, r), 'RestoreResults', r.metadata.name, readable);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {(r.status?.validationErrors?.length ?? 0) > 0 && (
        <Notice tone="err" title="Velero refused the restore">
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {r.status!.validationErrors!.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </Box>
        </Notice>
      )}
      {r.status?.failureReason && <Notice tone="err" title="Why it failed">{r.status.failureReason}</Notice>}
      {readable ? (
        <ArtifactGate state={res} what="the warnings and errors">
          {a => {
            const x = resultsOf(a.json);
            return (
              <>
                <ProblemList title="Errors" p={x.errors} tone="err" />
                <ProblemList title="Warnings" p={x.warnings} tone="warn" />
                <ViaNote a={a} />
              </>
            );
          }}
        </ArtifactGate>
      ) : (
        !r.status?.validationErrors?.length && <NoFiles r={r} />
      )}
    </Box>
  );
}

const OUTCOME_TONE = { created: 'ok', updated: 'ok', skipped: 'warn', failed: 'err', unknown: 'idle' } as const;

function ObjectsTab({ r, state }: { r: Restore; state: ArtifactState }) {
  const t = useTokens();
  const [ns, setNs] = React.useState('');
  const [q, setQ] = React.useState('');
  if (!readableOf(r)) return <NoFiles r={r} />;
  return (
    <ArtifactGate state={state} what="the restored objects">
      {a => {
        const rows = restoredItems(a.json);
        const namespaces = [...new Set(rows.map(x => x.namespace))].sort();
        const ql = q.trim().toLowerCase();
        const shown = rows.filter(x => (!ns || x.namespace === (ns === '-' ? '' : ns)) && (!ql || `${x.kind} ${x.namespace} ${x.name} ${x.outcome}`.toLowerCase().includes(ql)));
        const cols: Column<RestoredItem>[] = [
          { id: 'kind', header: 'Kind', sort: x => x.kind, cell: x => x.kind },
          { id: 'ns', header: 'Namespace', sort: x => x.namespace, cell: x => (x.namespace ? <Mono>{x.namespace}</Mono> : <Box component="span" sx={{ color: t.muted }}>cluster</Box>) },
          { id: 'name', header: 'Name', sort: x => x.name, cell: x => <Mono>{x.name}</Mono>, width: 380 },
          { id: 'outcome', header: 'Velero', sort: x => x.outcome, cell: x => <StateLabel tone={OUTCOME_TONE[x.outcome]}>{x.outcome}</StateLabel> },
        ];
        return (
          <Panel dense>
            <Toolbar sx={{ gap: 1.5, py: 1.25 }}>
              <TextField select size="small" label="Namespace" value={ns} onChange={e => setNs(e.target.value)} sx={{ minWidth: 180 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                <MenuItem value="">All</MenuItem>
                {namespaces.map(n => (
                  <MenuItem key={n || '-'} value={n || '-'}>
                    {n || 'Cluster objects'}
                  </MenuItem>
                ))}
              </TextField>
              <TextField size="small" label="Search" value={q} onChange={e => setQ(e.target.value)} inputProps={{ spellCheck: false }} />
              <Box sx={{ flex: 1 }} />
              <ViaNote a={a} />
              <Box sx={{ fontSize: t.type.small, color: t.muted }}>{rows.length} objects</Box>
            </Toolbar>
            <Box sx={{ px: 2, py: 1, fontSize: t.type.small, color: t.muted }}>Skipped: it existed and was left as it is (or Velero never restores that kind).</Box>
            <DataTable label="Restored objects" rows={shown} columns={cols} rowKey={x => `${x.gvk}/${x.namespace}/${x.name}`} initialSort={{ id: 'ns', dir: 'asc' }} empty={<Empty icon="mdi:package-variant" title="Nothing here" />} />
          </Panel>
        );
      }}
    </ArtifactGate>
  );
}

const HOW_WORDS = { snapshot: 'From a snapshot', 'data-mover': 'Copied back (data mover)', 'file-copy': 'Copied back as files', native: 'From a provider snapshot', unknown: 'Unknown' } as const;

function VolumesTab({ r, state, now: vols }: { r: Restore; state: ArtifactState; now: VolumeNow[] }) {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(10_000);
  const name = labelValue(r.metadata.name);
  const dds = v.dataDownloads.items.filter(d => d.metadata.labels?.[LABELS.restoreName] === name);
  const pvrs = v.podVolumeRestores.items.filter(d => d.metadata.labels?.[LABELS.restoreName] === name);
  const transfers = [...dds, ...pvrs];
  const tcols: Column<Obj>[] = [
    { id: 'kind', header: 'How', sort: o => o.kind ?? '', cell: o => (o.kind === 'DataDownload' ? 'Data mover' : 'File copy') },
    {
      id: 'who',
      header: 'Volume',
      sort: o => String(o.spec?.targetVolume?.pvc ?? o.spec?.volume ?? ''),
      cell: o => <Mono>{o.kind === 'DataDownload' ? `${o.spec?.targetVolume?.namespace}/${o.spec?.targetVolume?.pvc}` : `${o.spec?.pod?.namespace}/${o.spec?.pod?.name}, volume ${o.spec?.volume}`}</Mono>,
      width: 340,
    },
    { id: 'phase', header: 'State', sort: o => o.status?.phase ?? '', cell: o => <StateLabel tone={transferPhase(o).tone}>{transferPhase(o).word}</StateLabel> },
    {
      id: 'progress',
      header: 'Copied',
      sort: o => o.status?.progress?.bytesDone ?? 0,
      cell: o => {
        const pr = o.status?.progress ?? {};
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Progress pct={o.status?.phase === 'Completed' ? 100 : percent(pr.bytesDone, pr.totalBytes)} width={80} tone={o.status?.phase === 'Completed' ? 'ok' : o.status?.phase === 'Failed' ? 'err' : 'move'} label="Copied" />
            <span>
              {bytes(pr.bytesDone)} of {bytes(pr.totalBytes)}
            </span>
          </Box>
        );
      },
    },
    { id: 'done', header: 'Finished', sort: o => o.status?.completionTimestamp ?? '', cell: o => (o.status?.completionTimestamp ? dateTime(Date.parse(o.status.completionTimestamp), now) : '—'), minWidth: 900 },
  ];
  const vcols: Column<VolumeNow>[] = [
    { id: 'pvc', header: 'Claim', sort: x => `${x.v.namespace}/${x.v.pvc}`, cell: x => <Mono>{`${x.v.namespace}/${x.v.pvc}`}</Mono>, width: 320 },
    { id: 'how', header: 'Restored', sort: x => x.v.how, cell: x => HOW_WORDS[x.v.how] },
    { id: 'now', header: 'Now', sort: x => volumeState(x).text, cell: x => <StateLabel tone={volumeState(x).tone}>{volumeState(x).text}</StateLabel>, width: 420 },
    { id: 'size', header: 'Size', sort: x => x.v.bytes ?? 0, cell: x => bytes(x.v.bytes), align: 'right', minWidth: 900 },
  ];
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Panel title="Volumes it restored">
        <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '80ch', mb: 1.5 }}>
          A volume restored from a snapshot is created when a pod first mounts its claim: until then the claim waits, and the restore is already Completed. Copies back
          (data mover, files) end before the restore does.
        </Box>
        {readableOf(r) ? (
          <ArtifactGate state={state} what="the volume details">
            {a => (
              <>
                {vols.length ? <DataTable label="Volumes it restored" rows={vols} columns={vcols} rowKey={x => `${x.v.namespace}/${x.v.pvc}/${x.v.how}`} /> : <Box sx={{ color: t.muted, fontSize: t.type.body }}>No volume data: objects only.</Box>}
                <Box sx={{ mt: 1 }}>
                  <ViaNote a={a} />
                </Box>
              </>
            )}
          </ArtifactGate>
        ) : (
          <NoFiles r={r} />
        )}
      </Panel>
      {transfers.length > 0 && (
        <Panel title="Copies back" dense>
          <DataTable label="Copies back" rows={transfers} columns={tcols} rowKey={o => `${o.kind}/${o.metadata.name}`} />
        </Panel>
      )}
    </Box>
  );
}

function OperationsTab({ r }: { r: Restore }) {
  const t = useTokens();
  const v = useVelero();
  const st = r.status ?? {};
  const readable = readableOf(r) && (st.restoreItemOperationsAttempted ?? 0) > 0;
  const ops = useArtifact(restoreContext(v, r), 'RestoreItemOperations', r.metadata.name, readable);
  const cols: Column<RestoreOperation>[] = [
    { id: 'resource', header: 'Item', sort: x => x.resource, cell: x => <Mono>{x.resource}</Mono>, width: 360 },
    { id: 'action', header: 'Plugin action', sort: x => x.action, cell: x => <Mono muted>{x.action}</Mono>, minWidth: 900 },
    { id: 'phase', header: 'State', sort: x => x.phase, cell: x => <StateLabel tone={x.phase === 'Completed' ? 'ok' : x.phase === 'Failed' ? 'err' : 'move'}>{x.phase || 'Unknown'}</StateLabel> },
    { id: 'progress', header: 'Progress', sort: x => x.done ?? 0, cell: x => (x.total ? `${x.units === 'Bytes' ? `${bytes(x.done)} of ${bytes(x.total)}` : `${x.done ?? 0} of ${x.total}${x.units ? ` ${x.units}` : ''}`}` : '—') },
    { id: 'msg', header: 'Detail', sort: x => x.error ?? x.description ?? '', cell: x => <span title={x.error ?? x.description}>{x.error ?? x.description ?? ''}</span>, minWidth: 1100 },
  ];
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Panel title="Item operations">
        <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '75ch', mb: 1.5 }}>
          Work a plugin goes on with after the objects are created: volume data copied back. The restore completes when they end.
        </Box>
        <KV
          rows={[
            ['Started', `${st.restoreItemOperationsAttempted ?? 0}`],
            ['Completed', `${st.restoreItemOperationsCompleted ?? 0}`],
            ['Failed', st.restoreItemOperationsFailed ? <StateLabel tone="err">{st.restoreItemOperationsFailed}</StateLabel> : '0'],
          ]}
        />
      </Panel>
      {readable && (
        <ArtifactGate state={ops} what="the item operations">
          {a => (
            <Panel dense title="Operations">
              <DataTable label="Item operations" rows={restoreOperations(a.json)} columns={cols} rowKey={x => x.id} />
              <Box sx={{ px: 2, py: 1 }}>
                <ViaNote a={a} />
              </Box>
            </Panel>
          )}
        </ArtifactGate>
      )}
    </Box>
  );
}

function LogsTab({ r }: { r: Restore }) {
  const v = useVelero();
  const log = useArtifact(restoreContext(v, r), 'RestoreLog', r.metadata.name, readableOf(r));
  if (!readableOf(r)) return <NoFiles r={r} />;
  return (
    <ArtifactGate state={log} what="the log">
      {a => (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <LogViewer text={a.text ?? ''} fileName={`${r.metadata.name}-logs.txt`} />
          <ViaNote a={a} />
        </Box>
      )}
    </ArtifactGate>
  );
}

function YamlTab({ r }: { r: Restore }) {
  const t = useTokens();
  const text = React.useMemo(() => {
    const c = JSON.parse(JSON.stringify(r));
    if (c.metadata) delete c.metadata.managedFields;
    return yaml.dump(c, { noRefs: true, lineWidth: 120 });
  }, [r]);
  return (
    <Panel
      title="The Restore object"
      dense
      actions={
        <>
          <Action icon="mdi:content-copy" onClick={() => navigator.clipboard?.writeText(text)}>
            Copy
          </Action>
          <Action icon="mdi:tray-arrow-down" onClick={() => saveFile(`${r.metadata.name}.yaml`, text, 'application/yaml')}>
            Save
          </Action>
        </>
      }
    >
      <Box component="pre" tabIndex={0} aria-label="Restore YAML" sx={{ m: 0, p: 2, overflow: 'auto', maxHeight: '70vh', fontFamily: t.font.mono, fontSize: t.type.small, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
        {text}
      </Box>
    </Panel>
  );
}

export function RestorePage({ name, tab }: { name: string; tab?: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const r = v.restores.items.find(x => x.metadata.name === name) ?? null;
  const current: TabId = (TABS.find(x => x.id === tab)?.id ?? 'problems') as TabId;
  const ctx = r ? restoreContext(v, r) : null;
  const readable = !!r && readableOf(r);
  const objects = useArtifact(ctx, 'RestoreResourceList', name, readable);
  const volInfo = useArtifact(ctx, 'RestoreVolumeInfo', name, readable);
  const items = React.useMemo(() => (objects.data?.json ? restoredItems(objects.data.json) : null), [objects.data]);
  const vols = React.useMemo(() => (volInfo.data?.json ? restoredVolumes(volInfo.data.json) : null), [volInfo.data]);
  const now = useVolumesNow(r ?? ({ metadata: { name } } as Restore), vols);
  const clock = useNow(15_000);
  if (!r) {
    if (!v.restores.loaded) return <Page>{null}</Page>;
    return (
      <Page>
        <Empty icon="mdi:backup-restore" title={`No restore ${name}`} action={<LinkAction to={hrefFor('restores')}>All restores</LinkAction>}>
          Its record was deleted, or its backup was (Velero deletes a backup&apos;s restore records with it).
        </Empty>
      </Page>
    );
  }
  return (
    <Page>
      <RestoreBand r={r} items={items} vols={now} />
      <RestoreWaiting r={r} now={clock} />
      <Box sx={{ borderBottom: `1px solid ${t.rule}` }}>
        <Tabs
          value={current}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Restore details"
          sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontSize: t.type.body, px: 1.5, minWidth: 0 }, '& .MuiTab-root.Mui-focusVisible': { outline: `2px solid ${t.focus}`, outlineOffset: -2 } }}
        >
          {TABS.map(x => (
            <Tab
              key={x.id}
              value={x.id}
              label={x.label}
              component="a"
              href={restoreLink(name, x.id)}
              onClick={(e: React.MouseEvent) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                nav.go('restores', name, x.id);
              }}
            />
          ))}
        </Tabs>
      </Box>
      <Box role="tabpanel" aria-label={TABS.find(x => x.id === current)?.label}>
        {current === 'problems' && <ProblemsTab r={r} />}
        {current === 'objects' && <ObjectsTab r={r} state={objects} />}
        {current === 'volumes' && <VolumesTab r={r} state={volInfo} now={now} />}
        {current === 'operations' && <OperationsTab r={r} />}
        {current === 'logs' && <LogsTab r={r} />}
        {current === 'yaml' && <YamlTab r={r} />}
      </Box>
    </Page>
  );
}
