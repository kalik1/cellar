/*
 * Activity: every operation Cellar started in this browser (src/api/tasks.ts),
 * newest first, with Velero's or the API server's answer: what was asked,
 * on what, the outcome, how long it took, the API call. Filters in the URL
 * (?status=failed&kind=Backup); "Clear finished" empties the history.
 * Kept per cluster in this browser only (localStorage): other people's
 * operations are on the objects themselves.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useNow } from '../../api/derived';
import { useTasks } from '../../api/tasks';
import { dateTime, spanShort } from '../../model/format';
import { Task, tasks, TaskStatus } from '../../model/tasks';
import { backupHref, hrefFor, locationHref, scheduleHref, useNav, View, ViewProps } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, Mono, Page, Panel, Progress, RLink, Toolbar } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';

const STATUS: Record<TaskStatus, { tone: 'ok' | 'warn' | 'err' | 'move'; word: string }> = {
  running: { tone: 'move', word: 'Running' },
  done: { tone: 'ok', word: 'Done' },
  warning: { tone: 'warn', word: 'Check it' },
  failed: { tone: 'err', word: 'Failed' },
};

/** Where a task's target lives in Cellar, when it has a page. */
function targetHref(task: Task): string | null {
  const g = task.target;
  if (!g?.name || g.name.endsWith('-')) return null;
  const by: Record<string, () => string> = {
    Backup: () => backupHref(g.name),
    Schedule: () => scheduleHref(g.name),
    BackupStorageLocation: () => locationHref(g.name),
    Restore: () => hrefFor('restores', g.name),
    BackupRepository: () => hrefFor('repositories', g.name),
    DataUpload: () => hrefFor('movement', 'DataUpload', g.name),
    DataDownload: () => hrefFor('movement', 'DataDownload', g.name),
    PodVolumeBackup: () => hrefFor('movement', 'PodVolumeBackup', g.name),
    PodVolumeRestore: () => hrefFor('movement', 'PodVolumeRestore', g.name),
    DaemonSet: () => hrefFor('movement', 'settings'),
    VolumeSnapshotClass: () => hrefFor('volumes'),
  };
  return by[g.kind]?.() ?? null;
}

export default function ActivityView({ query }: ViewProps) {
  const t = useTokens();
  const nav = useNav();
  const list = useTasks();
  const now = useNow(5_000);
  const status = (query.get('status') ?? '') as TaskStatus | '';
  const kind = query.get('kind') ?? '';
  const [q, setQ] = React.useState(query.get('q') ?? '');
  const setFilter = (k: string, val: string) => nav.go('activity' as View, undefined, undefined, undefined, { status, kind, q, [k]: val });
  const kinds = [...new Set(list.map(x => x.target?.kind).filter((x): x is string => !!x))].sort();
  const ql = q.trim().toLowerCase();
  const shown = list.filter(x => (!status || x.status === status) && (!kind || x.target?.kind === kind) && (!ql || `${x.title} ${x.message ?? ''} ${x.detail ?? ''} ${x.target?.name ?? ''}`.toLowerCase().includes(ql)));
  const cols: Column<Task>[] = [
    {
      id: 'status',
      header: 'Outcome',
      sort: x => x.status,
      cell: x => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <StateLabel tone={STATUS[x.status].tone}>{STATUS[x.status].word}</StateLabel>
          {x.status === 'running' && x.progress !== undefined && <Progress pct={x.progress} width={60} label="Progress" />}
        </Box>
      ),
    },
    { id: 'title', header: 'What', sort: x => x.title, cell: x => <Box component="span" sx={{ fontWeight: 500 }}>{x.title}</Box>, width: 360 },
    {
      id: 'target',
      header: 'On',
      sort: x => `${x.target?.kind ?? ''}/${x.target?.name ?? ''}`,
      cell: x => {
        if (!x.target) return '—';
        const href = targetHref(x);
        const label = (
          <>
            {x.target.kind} <Mono>{x.target.name}</Mono>
          </>
        );
        return href ? <RLink to={href}>{label}</RLink> : label;
      },
      minWidth: 820,
    },
    {
      id: 'message',
      header: 'Answer',
      sort: x => x.message ?? '',
      cell: x => <Box component="span" sx={{ display: 'inline-block', minWidth: 220, whiteSpace: 'normal', overflowWrap: 'anywhere', color: x.status === 'failed' ? 'error.main' : undefined }}>{x.message ?? ''}</Box>,
      width: 420,
    },
    { id: 'started', header: 'Started', sort: x => x.started, cell: x => dateTime(x.started, now) },
    { id: 'took', header: 'Took', sort: x => (x.finished ?? now) - x.started, cell: x => (x.finished ? spanShort(x.finished - x.started) : `${spanShort(now - x.started)} so far`), minWidth: 1000 },
    { id: 'call', header: 'API call', sort: x => x.detail ?? '', cell: x => <Mono muted>{x.detail ?? ''}</Mono>, minWidth: 1300 },
  ];
  return (
    <Page title="Activity" subtitle="Every operation started from Cellar in this browser, with Velero's or the API server's answer. Other people's operations are not here: they are on the objects.">
      <Panel dense>
        <Toolbar sx={{ gap: 1.5, py: 1.25 }}>
          <TextField select size="small" label="Outcome" value={status} onChange={e => setFilter('status', e.target.value)} sx={{ minWidth: 160 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">All</MenuItem>
            {(Object.keys(STATUS) as TaskStatus[]).map(s => (
              <MenuItem key={s} value={s}>
                {STATUS[s].word}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Kind" value={kind} onChange={e => setFilter('kind', e.target.value)} sx={{ minWidth: 200 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">All kinds</MenuItem>
            {kinds.map(k => (
              <MenuItem key={k} value={k}>
                {k}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Search" value={q} onChange={e => setQ(e.target.value)} inputProps={{ spellCheck: false }} />
          <Box sx={{ flex: 1 }} />
          <Box sx={{ fontSize: t.type.small, color: t.muted }}>{shown.length === 1 ? '1 operation' : `${shown.length} operations`}</Box>
          <Action icon="mdi:broom" onClick={() => tasks.clearFinished()} reason={!list.some(x => x.status !== 'running') ? 'Nothing finished' : null}>
            Clear finished
          </Action>
        </Toolbar>
        <DataTable
          label="Operations started from Cellar"
          rows={shown}
          columns={cols}
          rowKey={x => x.id}
          initialSort={{ id: 'started', dir: 'desc' }}
          empty={<Empty icon="mdi:history" title={list.length ? 'Nothing matches' : 'Nothing yet'}>Backups started, schedules changed, policies saved, transfers canceled: each shows here with its outcome.</Empty>}
        />
      </Panel>
    </Page>
  );
}
