/*
 * The app-bar badge on every Headlamp page: the worst state of the last
 * runs and of the storage locations (src/model/badge.ts), from two lists
 * polled once a minute (Backups and BackupStorageLocations, every
 * namespace). Nothing is asked of a cluster that does not serve Velero's
 * API (discovery, cached for the session), and the badge hides when there
 * is nothing to say or the role cannot list them. A click opens Cellar.
 */

import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Tooltip from '@mui/material/Tooltip';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { currentCluster } from '../api/client';
import { useApiGroupServed } from '../api/discovery';
import { Backup, BackupStorageLocation } from '../api/resources';
import { summarize } from '../model/badge';
import { ArchMark } from '../ui/Mark';
import { hrefFor } from './nav';

function items(res: any): any[] | null {
  const list: any[] | null = res?.items ?? res?.[0] ?? null;
  return list ? list.map(i => i?.jsonData ?? i) : null;
}

function Badge() {
  const history = useHistory();
  const backups = items((Backup as any).useList({ refetchInterval: 60_000 }));
  const locations = items((BackupStorageLocation as any).useList({ refetchInterval: 60_000 }));
  if (!backups || !locations) return null;
  const s = summarize(backups, locations, Date.now());
  if (s.empty) return null;
  const tip = (
    <Box sx={{ fontSize: '0.8125rem', lineHeight: 1.5, maxWidth: 360 }}>
      <Box sx={{ fontWeight: 600 }}>{s.text}</Box>
      {s.lines.length > 1 && s.lines.map(l => <Box key={l}>{l}</Box>)}
      <Box sx={{ mt: 0.5, opacity: 0.8 }}>Click to open Cellar.</Box>
    </Box>
  );
  return (
    <Tooltip title={tip}>
      <ButtonBase
        onClick={() => history.push(hrefFor('overview'))}
        aria-label={`Backups: ${s.text}. Open Cellar`}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1,
          py: 0.5,
          mx: 0.5,
          borderRadius: '4px',
          fontSize: '0.875rem',
          fontWeight: 500,
          color: 'inherit',
          whiteSpace: 'nowrap',
          '&:hover': { background: 'rgba(127,127,127,0.12)' },
          '&:focus-visible': { outline: '2px solid currentColor' },
        }}
      >
        <ArchMark size={18} tone={s.tone} stroke="currentColor" />
        <Box component="span" sx={{ display: { xs: 'none', lg: 'inline' } }}>
          {s.text}
        </Box>
      </ButtonBase>
    </Tooltip>
  );
}

function WhenServed() {
  const served = useApiGroupServed('velero.io');
  return served === true ? <Badge /> : null;
}

export function AppBadge() {
  if (!currentCluster()) return null;
  return <WhenServed key={currentCluster()} />;
}
