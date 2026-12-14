/*
 * Storage locations: the band holds every location's route from this
 * cluster to its bucket, inside or outside the cluster's outline, with
 * Velero's last check; below, the locations as a table and the volume
 * snapshot locations.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { useNow, usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { WHERE_WORDS } from '../../model/durability';
import { relative } from '../../model/format';
import { locationPhase } from '../../model/phase';
import { BackupStorageLocation } from '../../model/types';
import { ListProblem } from '../../shell/Gate';
import { hrefFor } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Band, Empty, LinkAction, Mono, Page, Panel } from '../../ui/kit';
import { Glyph, StateLabel } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { useTokens } from '../../ui/useTokens';
import { locationLink, manageReason } from './actions';
import { endpointOf, RouteView } from './Route';
import { SnapshotLocationsPanel } from './SnapshotLocations';

export function LocationList() {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(15_000);
  const places = usePlaces();
  const history = useHistory();
  const list = [...v.locations.items].sort((a, b) => Number(!!b.spec?.default) - Number(!!a.spec?.default) || a.metadata.name.localeCompare(b.metadata.name));
  const outside = list.filter(l => places.get(l.metadata.name)?.where === 'outside' && l.status?.phase === 'Available');
  const broken = list.filter(l => l.status?.phase === 'Unavailable');
  const verdict = !list.length
    ? 'No storage location: Velero has nowhere to keep backups.'
    : outside.length
    ? `${outside.length === 1 ? `${outside[0].metadata.name} is` : `${outside.length} locations are`} outside this cluster: backups there survive losing it.`
    : 'No location is known to be outside this cluster: backups protect from mistakes, not from losing the cluster.';
  const tone = !list.length || broken.length ? 'err' : outside.length ? 'ok' : 'warn';
  const reason = manageReason(v);
  const cols: Column<BackupStorageLocation>[] = [
    {
      id: 'name',
      header: 'Location',
      sort: l => l.metadata.name,
      cell: l => (
        <span>
          <Mono>{l.metadata.name}</Mono>
          {l.spec?.default && <Box component="span" sx={{ color: t.muted, fontSize: t.type.small, ml: 1 }}>default</Box>}
          {l.spec?.accessMode === 'ReadOnly' && <Box component="span" sx={{ color: t.muted, fontSize: t.type.small, ml: 1 }}>read only</Box>}
        </span>
      ),
      width: 240,
    },
    { id: 'phase', header: 'State', sort: l => locationPhase(l).word, cell: l => <StateLabel tone={locationPhase(l).tone} title={l.status?.message}>{locationPhase(l).word}</StateLabel> },
    {
      id: 'where',
      header: 'Where',
      sort: l => places.get(l.metadata.name)?.where ?? '',
      cell: l => {
        const p = places.get(l.metadata.name);
        return <StateLabel tone={WHERE_TONE[p?.where ?? 'unknown']} title={p?.reason}>{WHERE_WORDS[p?.where ?? 'unknown']}</StateLabel>;
      },
    },
    { id: 'endpoint', header: 'Endpoint', sort: l => endpointOf(l).title, cell: l => <Mono>{endpointOf(l).title}</Mono>, minWidth: 760 },
    { id: 'bucket', header: 'Bucket', sort: l => l.spec?.objectStorage?.bucket ?? '', cell: l => <Mono>{[l.spec?.objectStorage?.bucket, l.spec?.objectStorage?.prefix].filter(Boolean).join('/')}</Mono>, minWidth: 900 },
    { id: 'backups', header: 'Backups', sort: l => v.backups.items.filter(b => b.spec?.storageLocation === l.metadata.name).length, cell: l => v.backups.items.filter(b => b.spec?.storageLocation === l.metadata.name).length, align: 'right', minWidth: 1040 },
    {
      id: 'checked',
      header: 'Checked',
      sort: l => l.status?.lastValidationTime ?? '',
      cell: l => (l.status?.lastValidationTime ? relative(Date.parse(l.status.lastValidationTime), now) : '—'),
      minWidth: 1180,
    },
  ];
  return (
    <Page
      title="Storage locations"
      subtitle="Where Velero keeps backups: buckets in S3 stores. A location outside this cluster is what makes a backup survive losing it."
      actions={
        <LinkAction to={hrefFor('locations', 'new')} variant="contained" icon="mdi:database-plus-outline" reason={reason}>
          Add storage location
        </LinkAction>
      }
    >
      <ListProblem list={v.locations} what="storage locations" />
      {v.locations.loaded && (
        <Band label="Routes from this cluster to each bucket">
          <Box sx={{ display: 'flex', gap: 1.25, alignItems: 'center', mb: 2 }}>
            <Glyph tone={tone} size={14} />
            <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, maxWidth: '75ch' }}>
              {verdict}
              {broken.length > 0 && (
                <Box component="span" sx={{ color: t.vaultMuted }}>
                  {' '}
                  {broken.map(l => l.metadata.name).join(', ')} {broken.length === 1 ? 'is' : 'are'} unavailable.
                </Box>
              )}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {list.map(l => (
              <Box key={l.metadata.name} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '160px minmax(0, 1fr)' }, gap: 1.5, alignItems: 'center' }}>
                <Box
                  component="a"
                  href={locationLink(l.metadata.name)}
                  onClick={(e: React.MouseEvent) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    history.push(locationLink(l.metadata.name));
                  }}
                  sx={{ fontFamily: t.font.mono, color: t.vaultText, textDecoration: 'none', overflowWrap: 'anywhere', '&:hover': { textDecoration: 'underline' }, '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 2 } }}
                >
                  {l.metadata.name}
                  {l.spec?.default && (
                    <Box component="span" sx={{ display: 'block', fontFamily: 'inherit', fontSize: t.type.small, color: t.vaultMuted }}>
                      default
                    </Box>
                  )}
                </Box>
                <RouteView l={l} place={places.get(l.metadata.name)} now={now} compact />
              </Box>
            ))}
          </Box>
        </Band>
      )}
      <Panel dense title="Every location">
        <DataTable
          label="Storage locations"
          rows={list}
          columns={cols}
          rowKey={l => l.metadata.name}
          onOpen={l => history.push(locationLink(l.metadata.name))}
          empty={
            v.locations.loaded ? (
              <Empty icon="mdi:database-off-outline" title="No storage location" action={!reason ? <LinkAction to={hrefFor('locations', 'new')} variant="contained">Add storage location</LinkAction> : undefined}>
                Velero needs one before it can back anything up.
              </Empty>
            ) : null
          }
        />
      </Panel>
      <SnapshotLocationsPanel />
    </Page>
  );
}
