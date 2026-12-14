/*
 * The tabs of a backup's page: what it holds, its volumes, hooks, item
 * operations, log, warnings and errors, and its YAML. Files Velero keeps
 * in the storage location are read with src/api/artifacts.ts; what is in
 * the cluster (transfers, status) needs no file.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import yaml from 'js-yaml';
import React from 'react';
import { ArtifactState, saveFile, useArtifact } from '../../api/artifacts';
import { useNow } from '../../api/derived';
import { readItems, useVelero } from '../../api/velero';
import { problemCount, Problems, resourceListOf, ResourceRow, resourceRows, resultsOf, VolumeHow, VolumeRow, volumesFromDescribe, volumesFromInfos } from '../../model/artifacts';
import { volumeCounts } from '../../model/durability';
import { bytes, dateTime, percent, upperFirst } from '../../model/format';
import { labelValue } from '../../model/names';
import { isBackupFinal, transferPhase } from '../../model/phase';
import { Backup, LABELS, Obj } from '../../model/types';
import { METHOD_WORDS } from '../../model/volumes';
import { ArtifactGate, ViaNote } from '../../ui/ArtifactState';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, KV, Mono, Notice, Panel, Progress, Toolbar } from '../../ui/kit';
import { LogViewer } from '../../ui/LogViewer';
import { Glyph, StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { artifactContext } from './actions';

function NoFiles({ b }: { b: Backup }) {
  if (b.status?.phase === 'FailedValidation')
    return (
      <Notice tone="err" title="Velero refused this backup before starting it">
        It has no files: nothing was saved. {(b.status.validationErrors ?? []).join(' ')}
      </Notice>
    );
  return <Notice tone="move" title="Still running">Its files are written when it finishes.</Notice>;
}

/* --------------------------------------------------------------- contents */

export function ContentsTab({ b, list, readable }: { b: Backup; list: ArtifactState; readable: boolean }) {
  const t = useTokens();
  const [ns, setNs] = React.useState('');
  const [q, setQ] = React.useState('');
  if (!readable) return <NoFiles b={b} />;
  return (
    <ArtifactGate state={list} what="the resource list">
      {a => {
        const rows = resourceRows(resourceListOf(a.json));
        const namespaces = [...new Set(rows.map(r => r.namespace))].sort();
        const ql = q.trim().toLowerCase();
        const shown = rows.filter(r => (!ns || r.namespace === (ns === '-' ? '' : ns)) && (!ql || `${r.kind} ${r.namespace} ${r.name}`.toLowerCase().includes(ql)));
        const cols: Column<ResourceRow>[] = [
          { id: 'kind', header: 'Kind', sort: r => r.kind, cell: r => r.kind },
          { id: 'ns', header: 'Namespace', sort: r => r.namespace, cell: r => (r.namespace ? <Mono>{r.namespace}</Mono> : <Box component="span" sx={{ color: t.muted }}>cluster</Box>) },
          { id: 'name', header: 'Name', sort: r => r.name, cell: r => <Mono>{r.name}</Mono>, width: 420 },
          { id: 'gvk', header: 'API', sort: r => r.gvk, cell: r => <Mono muted>{r.gvk.split('/').slice(0, -1).join('/')}</Mono>, minWidth: 820 },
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
              <Box sx={{ fontSize: t.type.small, color: t.muted }}>{rows.length} items</Box>
            </Toolbar>
            <DataTable label="Resources in the backup" rows={shown} columns={cols} rowKey={r => `${r.gvk}/${r.namespace}/${r.name}`} initialSort={{ id: 'ns', dir: 'asc' }} empty={<Empty icon="mdi:package-variant" title="Nothing here" />} />
            <Box sx={{ px: 2, py: 1 }}>
              <ViaNote a={a} />
            </Box>
          </Panel>
        );
      }}
    </ArtifactGate>
  );
}

/* ---------------------------------------------------------------- volumes */

const HOW_WORDS: Record<VolumeHow, string> = { ...METHOD_WORDS, snapshot: 'Snapshot only', native: 'Provider snapshot', skipped: 'Skipped' } as Record<VolumeHow, string>;

function Transfers({ title, list, who }: { title: string; list: Obj[]; who: (o: Obj) => React.ReactNode }) {
  const now = useNow(10_000);
  if (!list.length) return null;
  const cols: Column<Obj>[] = [
    { id: 'who', header: 'Volume', sort: o => String(o.spec?.sourcePVC ?? o.spec?.volume ?? ''), cell: who, width: 320 },
    { id: 'phase', header: 'State', sort: o => o.status?.phase ?? '', cell: o => <StateLabel tone={transferPhase(o).tone}>{transferPhase(o).word}</StateLabel> },
    {
      id: 'progress',
      header: 'Copied',
      sort: o => o.status?.progress?.bytesDone ?? 0,
      cell: o => {
        const p = o.status?.progress ?? {};
        const pct = percent(p.bytesDone, p.totalBytes);
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Progress pct={o.status?.phase === 'Completed' ? 100 : pct} width={80} tone={o.status?.phase === 'Completed' ? 'ok' : o.status?.phase === 'Failed' ? 'err' : 'move'} label="Copied" />
            <span>
              {bytes(p.bytesDone)} of {bytes(p.totalBytes)}
            </span>
          </Box>
        );
      },
    },
    { id: 'node', header: 'Node', sort: o => o.status?.node ?? o.spec?.node ?? '', cell: o => <Mono>{o.status?.node ?? o.spec?.node ?? '—'}</Mono>, minWidth: 820 },
    { id: 'done', header: 'Finished', sort: o => o.status?.completionTimestamp ?? '', cell: o => (o.status?.completionTimestamp ? dateTime(Date.parse(o.status.completionTimestamp), now) : '—'), minWidth: 960 },
  ];
  return (
    <Panel title={title} dense>
      <DataTable label={title} rows={list} columns={cols} rowKey={o => o.metadata.name} />
      {list.some(o => o.status?.message && o.status?.phase === 'Failed') && (
        <Box sx={{ p: 1.5 }}>
          {list
            .filter(o => o.status?.phase === 'Failed')
            .map(o => (
              <Notice key={o.metadata.name} tone="err" title={`${o.metadata.name} failed`}>
                {o.status?.message}
              </Notice>
            ))}
        </Box>
      )}
    </Panel>
  );
}

export function VolumesTab({ b }: { b: Backup }) {
  const t = useTokens();
  const v = useVelero();
  const name = b.metadata.name;
  const mine = (l: Obj[]) => l.filter(o => o.metadata.labels?.[LABELS.backupName] === labelValue(name));
  const ups = mine(v.dataUploads.items);
  const pvbs = mine(v.podVolumeBackups.items);
  const readable = isBackupFinal(b) && b.status?.phase !== 'FailedValidation';
  const ctx = artifactContext(v, b);
  const infos = useArtifact(ctx, 'BackupVolumeInfos', name, readable);
  const st = b.status ?? {};
  // A backup listed from its location has no DataUploads in this cluster: its status counts them.
  const copied = volumeCounts(b, { dataUploads: readItems(v.dataUploads), podVolumeBackups: readItems(v.podVolumeBackups) }).copied;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Panel title="Volumes in this backup">
        <KV
          rows={[
            ['CSI snapshots', `${st.csiVolumeSnapshotsCompleted ?? 0} of ${st.csiVolumeSnapshotsAttempted ?? 0} taken`],
            ['Provider snapshots', `${st.volumeSnapshotsCompleted ?? 0} of ${st.volumeSnapshotsAttempted ?? 0} taken`],
            ['Copied out (data mover)', ups.length || !copied ? `${ups.length}` : `${copied}, from its status: this cluster keeps no record of the transfers`],
            ['Copied as files', `${pvbs.length}`],
          ]}
        />
        <Box sx={{ mt: 2 }}>
          {readable ? (
            <ArtifactGate state={infos} what="the volume details">
              {a => {
                const rows = a.shape === 'describe' ? volumesFromDescribe(a.json) : volumesFromInfos(a.json);
                const cols: Column<VolumeRow>[] = [
                  { id: 'pvc', header: 'Volume', sort: r => `${r.namespace}/${r.pvc}`, cell: r => <Mono>{r.namespace ? `${r.namespace}/${r.pvc}` : r.pvc}</Mono>, width: 320 },
                  { id: 'how', header: 'Saved as', sort: r => r.how, cell: r => HOW_WORDS[r.how] },
                  { id: 'result', header: 'Result', sort: r => r.result ?? '', cell: r => (r.result ? <StateLabel tone={/succeed|complet/i.test(r.result) ? 'ok' : /fail/i.test(r.result) ? 'err' : 'idle'}>{upperFirst(r.result)}</StateLabel> : '—') },
                  { id: 'size', header: 'Size', sort: r => r.bytes ?? 0, cell: r => bytes(r.bytes), align: 'right' },
                  { id: 'detail', header: 'Detail', sort: r => r.detail ?? '', cell: r => <Mono muted>{r.detail ?? ''}</Mono>, minWidth: 900 },
                ];
                return rows.length ? (
                  <>
                    <DataTable label="Volumes" rows={rows} columns={cols} rowKey={r => `${r.namespace}/${r.pvc}/${r.how}`} />
                    <Box sx={{ mt: 1 }}>
                      <ViaNote a={a} />
                    </Box>
                  </>
                ) : (
                  <Box sx={{ color: t.muted, fontSize: t.type.body }}>No volume data: the backup holds resources only.</Box>
                );
              }}
            </ArtifactGate>
          ) : (
            <NoFiles b={b} />
          )}
        </Box>
      </Panel>
      <Transfers title="Copied out with the data mover" list={ups} who={o => <Mono>{`${o.spec?.sourceNamespace}/${o.spec?.sourcePVC}`}</Mono>} />
      <Transfers title="Copied as files" list={pvbs} who={o => <Mono>{`${o.spec?.pod?.namespace}/${o.spec?.pod?.name}, volume ${o.spec?.volume}`}</Mono>} />
    </Box>
  );
}

/* ------------------------------------------------------------------ hooks */

export function HooksTab({ b }: { b: Backup }) {
  const t = useTokens();
  const hooks = b.spec?.hooks?.resources ?? [];
  const st = b.status?.hookStatus ?? {};
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Panel title="Hooks">
        <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '75ch', mb: 1.5 }}>
          Hooks run commands in pods before and after their volumes are saved, to quiesce an app (a database flush, a guest freeze). They come from this
          backup&apos;s spec and from annotations on the pods (<Mono>pre.hook.backup.velero.io/command</Mono>; KubeVirt sets them to freeze virtual machines).
        </Box>
        <KV
          rows={[
            ['Ran', `${st.hooksAttempted ?? 0}`],
            ['Failed', st.hooksFailed ? <StateLabel tone="err">{st.hooksFailed}</StateLabel> : '0'],
          ]}
        />
      </Panel>
      {hooks.map(h => (
        <Panel key={h.name} title={<Mono>{h.name}</Mono>}>
          <KV
            rows={[
              ['Namespaces', (h.includedNamespaces ?? ['*']).join(', ') + (h.excludedNamespaces?.length ? `, but not ${h.excludedNamespaces.join(', ')}` : '')],
              ['Resources', (h.includedResources ?? ['*']).join(', ') + (h.excludedResources?.length ? `, but not ${h.excludedResources.join(', ')}` : '')],
              ['Pods labelled', Object.entries(h.labelSelector?.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'any'],
              ...(['pre', 'post'] as const).flatMap(when =>
                (h[when] ?? []).map(
                  (x, i) =>
                    [
                      `${when === 'pre' ? 'Before' : 'After'}${(h[when] ?? []).length > 1 ? ` ${i + 1}` : ''}`,
                      <Box key={i}>
                        <Mono>{(x.exec.command ?? []).join(' ')}</Mono>
                        <Box sx={{ fontSize: t.type.small, color: t.muted }}>
                          in container {x.exec.container || 'the first one'}, {x.exec.onError === 'Fail' ? 'a failure fails the backup' : 'a failure is a warning'}, timeout {x.exec.timeout || '30s'}
                        </Box>
                      </Box>,
                    ] as [React.ReactNode, React.ReactNode]
                )
              ),
            ]}
          />
        </Panel>
      ))}
      {!hooks.length && <Box sx={{ color: t.muted, fontSize: t.type.body }}>This backup names no hook in its spec.</Box>}
    </Box>
  );
}

/* -------------------------------------------------------- item operations */

interface Operation {
  id: string;
  resource: string;
  action: string;
  phase: string;
  done?: number;
  total?: number;
  units?: string;
  description?: string;
  error?: string;
}

function operationsOf(json: any): Operation[] {
  return (Array.isArray(json) ? json : []).map((o: any) => {
    const r = o.spec?.resourceIdentifier ?? {};
    return {
      id: o.spec?.operationID ?? '',
      resource: `${r.Group || r.group ? `${r.Group ?? r.group}/` : ''}${r.Resource ?? r.resource ?? ''} ${r.Namespace ?? r.namespace ? `${r.Namespace ?? r.namespace}/` : ''}${r.Name ?? r.name ?? ''}`.trim(),
      action: o.spec?.backupItemAction ?? o.spec?.restoreItemAction ?? '',
      phase: o.status?.phase ?? '',
      done: o.status?.nCompleted,
      total: o.status?.nTotal,
      units: o.status?.operationUnits,
      description: o.status?.description,
      error: o.status?.error,
    };
  });
}

export function OperationsTab({ b }: { b: Backup }) {
  const t = useTokens();
  const v = useVelero();
  const st = b.status ?? {};
  const readable = isBackupFinal(b) && b.status?.phase !== 'FailedValidation' && (st.backupItemOperationsAttempted ?? 0) > 0;
  const ops = useArtifact(artifactContext(v, b), 'BackupItemOperations', b.metadata.name, readable);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Panel title="Item operations">
        <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '75ch', mb: 1.5 }}>
          Work a plugin goes on with after the backup&apos;s resources are saved: snapshots becoming ready, volume data being copied out. The backup completes when they end.
        </Box>
        <KV
          rows={[
            ['Started', `${st.backupItemOperationsAttempted ?? 0}`],
            ['Completed', `${st.backupItemOperationsCompleted ?? 0}`],
            ['Failed', st.backupItemOperationsFailed ? <StateLabel tone="err">{st.backupItemOperationsFailed}</StateLabel> : '0'],
          ]}
        />
      </Panel>
      {readable && (
        <ArtifactGate state={ops} what="the item operations">
          {a => {
            const rows = operationsOf(a.json);
            const cols: Column<Operation>[] = [
              { id: 'resource', header: 'Item', sort: r => r.resource, cell: r => <Mono>{r.resource}</Mono>, width: 360 },
              { id: 'action', header: 'Plugin action', sort: r => r.action, cell: r => <Mono muted>{r.action}</Mono>, minWidth: 900 },
              { id: 'phase', header: 'State', sort: r => r.phase, cell: r => <StateLabel tone={r.phase === 'Completed' ? 'ok' : r.phase === 'Failed' ? 'err' : 'move'}>{r.phase || 'Unknown'}</StateLabel> },
              { id: 'progress', header: 'Progress', sort: r => r.done ?? 0, cell: r => (r.total ? `${r.done ?? 0} of ${r.total}${r.units ? ` ${r.units}` : ''}` : '—') },
              { id: 'msg', header: 'Detail', sort: r => r.error ?? r.description ?? '', cell: r => <span title={r.error ?? r.description}>{r.error ?? r.description ?? ''}</span>, minWidth: 1100 },
            ];
            return (
              <Panel dense title="Operations">
                <DataTable label="Item operations" rows={rows} columns={cols} rowKey={r => r.id} />
                <Box sx={{ px: 2, py: 1 }}>
                  <ViaNote a={a} />
                </Box>
              </Panel>
            );
          }}
        </ArtifactGate>
      )}
    </Box>
  );
}

/* ------------------------------------------------------------------- logs */

export function LogsTab({ b }: { b: Backup }) {
  const v = useVelero();
  const readable = isBackupFinal(b) && b.status?.phase !== 'FailedValidation';
  const log = useArtifact(artifactContext(v, b), 'BackupLog', b.metadata.name, readable);
  if (!readable) return <NoFiles b={b} />;
  return (
    <ArtifactGate state={log} what="the log">
      {a => (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <LogViewer text={a.text ?? ''} fileName={`${b.metadata.name}-logs.txt`} />
          <ViaNote a={a} />
        </Box>
      )}
    </ArtifactGate>
  );
}

/* --------------------------------------------------------------- problems */

function ProblemList({ title, p, tone }: { title: string; p: Problems; tone: 'err' | 'warn' }) {
  const t = useTokens();
  const groups: [string, string[]][] = [['Velero', p.velero], ['Cluster objects', p.cluster], ...Object.entries(p.namespaces).map(([k, v]) => [`Namespace ${k}`, v] as [string, string[]])];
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

export function ProblemsTab({ b }: { b: Backup }) {
  const v = useVelero();
  const st = b.status ?? {};
  const readable = isBackupFinal(b) && b.status?.phase !== 'FailedValidation';
  const res = useArtifact(artifactContext(v, b), 'BackupResults', b.metadata.name, readable);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {(st.validationErrors?.length ?? 0) > 0 && (
        <Notice tone="err" title="Velero refused the backup">
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {st.validationErrors!.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </Box>
        </Notice>
      )}
      {st.failureReason && <Notice tone="err" title="Why it failed">{st.failureReason}</Notice>}
      {readable ? (
        <ArtifactGate state={res} what="the warnings and errors">
          {a => {
            const r = resultsOf(a.json);
            return (
              <>
                <ProblemList title="Errors" p={r.errors} tone="err" />
                <ProblemList title="Warnings" p={r.warnings} tone="warn" />
                <ViaNote a={a} />
              </>
            );
          }}
        </ArtifactGate>
      ) : (
        !st.validationErrors?.length && <NoFiles b={b} />
      )}
    </Box>
  );
}

/* ------------------------------------------------------------------- yaml */

export function YamlTab({ b }: { b: Backup }) {
  const t = useTokens();
  const text = React.useMemo(() => {
    const c = JSON.parse(JSON.stringify(b));
    if (c.metadata) delete c.metadata.managedFields;
    return yaml.dump(c, { noRefs: true, lineWidth: 120 });
  }, [b]);
  return (
    <Panel
      title="The Backup object"
      dense
      actions={
        <>
          <Action icon="mdi:content-copy" onClick={() => navigator.clipboard?.writeText(text)}>
            Copy
          </Action>
          <Action icon="mdi:tray-arrow-down" onClick={() => saveFile(`${b.metadata.name}.yaml`, text, 'application/yaml')}>
            Save
          </Action>
        </>
      }
    >
      <Box component="pre" tabIndex={0} aria-label="Backup YAML" sx={{ m: 0, p: 2, overflow: 'auto', maxHeight: '70vh', fontFamily: t.font.mono, fontSize: t.type.small, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
        {text}
      </Box>
    </Panel>
  );
}
