/*
 * Overview: the rack with the verdict on the band; below it what needs
 * attention (each with its fix), the storage locations, the next runs,
 * and the setup checklist until the three steps are done.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useNow, useRack } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { Page } from '../../ui/kit';
import { Attention } from './Attention';
import { LocationsSummary } from './Locations';
import { NextRuns } from './NextRuns';
import { OverviewBand } from './OverviewBand';
import { Setup, useSetupDone } from './Setup';
import { useRackWindow } from './useWindow';

export default function OverviewView() {
  const v = useVelero();
  const now = useNow(30_000);
  const rack = useRack(useRackWindow(now), 'schedule', now);
  const setup = useSetupDone();
  const loading = !v.backups.loaded || !v.locations.loaded || !v.schedules.loaded;
  const empty = !v.backups.items.length && !v.schedules.items.length;
  return (
    <Page>
      {!loading && <OverviewBand now={now} />}
      {!loading && !setup.all && empty && <Setup />}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(320px, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <Attention rack={rack} now={now} />
          {!loading && !setup.all && !empty && <Setup />}
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <LocationsSummary now={now} />
          <NextRuns now={now} />
        </Box>
      </Box>
    </Page>
  );
}
