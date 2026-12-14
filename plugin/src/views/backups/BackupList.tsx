/*
 * Backups: every backup with its result, when, how long it took, until
 * when it is kept, its schedule, location and scope, and how its volumes
 * were saved. Filters (result, schedule, location, namespace, method,
 * words) live in the URL. Enter or a click opens the backup.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { useNow, usePlaces } from '../../api/derived';
import { readItems, useVelero } from '../../api/velero';
import { BackupRow, backupRow, filterRows, Filters, filtersFrom, filtersQuery, isFiltered, NO_FILTERS, PHASE_FILTERS } from '../../model/backupList';
import { volumeCounts } from '../../model/durability';
import { count, dateTime, relative, spanShort } from '../../model/format';
import { METHOD_WORDS } from '../../model/volumes';
import { ListProblem } from '../../shell/Gate';
import { backupHref, hrefFor, newBackupHref, ViewProps } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, LinkAction, Mono, Page, Panel, Toolbar } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { useTokens } from '../../ui/useTokens';

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <TextField select size="small" label={label} value={value} onChange={e => onChange(e.target.value)} sx={{ minWidth: 150 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
      {options.map(o => (
        <MenuItem key={o.value} value={o.value}>
          {o.label}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function BackupList({ query }: ViewProps) {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(15_000);
  const history = useHistory();
  const places = usePlaces();
  const f = filtersFrom(query);
  const set = (p: Partial<Filters>) => history.replace(hrefFor('backups', undefined, undefined, undefined, filtersQuery({ ...f, ...p })));
  const rows = React.useMemo(() => {
    const src = { dataUploads: readItems(v.dataUploads), podVolumeBackups: readItems(v.podVolumeBackups) };
    return v.backups.items.map(b => backupRow(b, v.server.defaults, volumeCounts(b, src)));
  }, [v.backups.items, v.server.defaults, v.dataUploads, v.podVolumeBackups]);
  const shown = filterRows(rows, f);
  const schedules = [...new Set(rows.map(r => r.schedule).filter((s): s is string => !!s))].sort();
  const locations = v.locations.items.map(l => l.metadata.name).sort();
  const namespaces = v.namespaces.items.map(n => n.metadata.name).sort();
  const canCreate = v.permissions.createBackup !== false;

  const columns: Column<BackupRow>[] = [
    { id: 'name', header: 'Backup', sort: r => r.name, cell: r => <Mono>{r.name}</Mono>, width: 300 },
    { id: 'result', header: 'Result', sort: r => r.phase.word, cell: r => <StateLabel tone={r.phase.tone}>{r.phase.word}</StateLabel> },
    { id: 'at', header: 'Taken', sort: r => r.at, cell: r => <span title={new Date(r.at).toLocaleString()}>{dateTime(r.at, now)}</span> },
    { id: 'took', header: 'Took', sort: r => r.took ?? -1, cell: r => (r.took === null ? '—' : spanShort(r.took)), align: 'right', minWidth: 1360 },
    {
      id: 'expires',
      header: 'Kept until',
      sort: r => r.expires ?? 0,
      cell: r => (r.expires === null ? '—' : r.expires < now ? <span title={dateTime(r.expires, now)}>expired</span> : <span title={dateTime(r.expires, now)}>{relative(r.expires, now)}</span>),
      minWidth: 760,
    },
    { id: 'schedule', header: 'Made by', sort: r => r.schedule ?? '', cell: r => (r.schedule ? <Mono>{r.schedule}</Mono> : <Box component="span" sx={{ color: t.muted }}>by hand</Box>), minWidth: 680 },
    { id: 'scope', header: 'What', sort: r => r.scope, cell: r => <span title={r.scope}>{r.scope}</span>, minWidth: 1040, width: 220 },
    {
      id: 'method',
      header: 'Volumes',
      sort: r => r.saved.join(),
      cell: r => (r.saved.length ? r.saved.map(m => METHOD_WORDS[m]).join(', ') : <Box component="span" sx={{ color: t.muted }}>no volume data</Box>),
      minWidth: 1180,
    },
    {
      id: 'location',
      header: 'Location',
      sort: r => r.location,
      cell: r => {
        const p = places.get(r.location);
        const where = p?.where ?? 'unknown';
        return (
          <StateLabel tone={WHERE_TONE[where]} title={p ? `${r.location}: ${p.reason}` : undefined}>
            <Mono>{r.location}</Mono>
            <Box component="span" sx={{ color: t.muted }}>
              {' '}
              {where === 'inside' ? 'inside' : where === 'outside' ? 'outside' : ''}
            </Box>
          </StateLabel>
        );
      },
      minWidth: 560,
    },
    {
      id: 'problems',
      header: 'Problems',
      sort: r => r.errors * 1000 + r.warnings,
      cell: r => [r.errors ? count(r.errors, 'error') : '', r.warnings ? count(r.warnings, 'warning') : ''].filter(Boolean).join(', ') || '—',
      minWidth: 1500,
    },
  ];

  return (
    <Page
      title="Backups"
      subtitle="Every backup Velero keeps, newest first. A backup is a copy of what you chose (namespaces, apps, the whole cluster), from which a restore brings it back."
      actions={
        <>
          <LinkAction to={newBackupHref({ mode: 'full' })} reason={canCreate ? null : 'Your role cannot create backups (cellar-operator)'}>
            Create backup
          </LinkAction>
          <LinkAction to={newBackupHref()} variant="contained" icon="mdi:archive-arrow-down-outline" reason={canCreate ? null : 'Your role cannot create backups (cellar-operator)'}>
            Back up now
          </LinkAction>
        </>
      }
    >
      <ListProblem list={v.backups} what="backups" />
      <Panel dense>
        <Toolbar sx={{ gap: 1.5, py: 1.5 }}>
          <FilterSelect label="Result" value={f.phase} onChange={x => set({ phase: x as Filters['phase'] })} options={PHASE_FILTERS} />
          <FilterSelect label="Made by" value={f.schedule} onChange={x => set({ schedule: x })} options={[{ value: '', label: 'Any' }, { value: '-', label: 'By hand' }, ...schedules.map(s => ({ value: s, label: s }))]} />
          <FilterSelect label="Location" value={f.location} onChange={x => set({ location: x })} options={[{ value: '', label: 'Any' }, ...locations.map(s => ({ value: s, label: s }))]} />
          <FilterSelect label="Holds namespace" value={f.namespace} onChange={x => set({ namespace: x })} options={[{ value: '', label: 'Any' }, ...namespaces.map(s => ({ value: s, label: s }))]} />
          <FilterSelect
            label="Volumes"
            value={f.method}
            onChange={x => set({ method: x as Filters['method'] })}
            options={[{ value: '', label: 'Any' }, ...(Object.keys(METHOD_WORDS) as (keyof typeof METHOD_WORDS)[]).map(m => ({ value: m, label: METHOD_WORDS[m] }))]}
          />
          <TextField size="small" label="Search" value={f.q} onChange={e => set({ q: e.target.value })} sx={{ minWidth: 200, flex: 1, maxWidth: 320 }} inputProps={{ spellCheck: false }} />
          {isFiltered(f) && <Action onClick={() => set(NO_FILTERS)}>Clear filters</Action>}
          <Box sx={{ flex: 1 }} />
          <Box sx={{ fontSize: t.type.small, color: t.muted }}>
            {shown.length === rows.length ? `${rows.length} backups` : `${shown.length} of ${rows.length} backups`}
          </Box>
        </Toolbar>
        <DataTable
          label="Backups"
          rows={shown}
          columns={columns}
          rowKey={r => r.name}
          initialSort={{ id: 'at', dir: 'desc' }}
          onOpen={r => history.push(backupHref(r.name))}
          empty={
            v.backups.loaded ? (
              rows.length ? (
                <Empty icon="mdi:filter-off-outline" title="No backup matches these filters" action={<Action onClick={() => set(NO_FILTERS)}>Clear filters</Action>} />
              ) : (
                <Empty
                  icon="mdi:archive-outline"
                  title="No backup yet"
                  action={
                    canCreate ? (
                      <LinkAction to={newBackupHref()} variant="contained">
                        Back up now
                      </LinkAction>
                    ) : undefined
                  }
                >
                  A backup copies what you choose into a storage location, so a restore can bring it back.
                </Empty>
              )
            ) : null
          }
        />
      </Panel>
    </Page>
  );
}
