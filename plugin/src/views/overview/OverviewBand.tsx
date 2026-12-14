/*
 * The overview's band: the verdict in sentences, then the rack (src/ui/Rack.tsx)
 * with its window and grouping.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useRack } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { RackGroup, RackWindow } from '../../model/rack';
import { newBackupHref, useNav } from '../../shell/nav';
import { useSettings } from '../../shell/settings';
import { Band, LinkAction } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { BandToggle, RackView } from '../../ui/Rack';
import { BACKUP_REASON } from '../../ui/reasons';
import { bandPrimaryButton } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { useRackWindow } from './useWindow';

export function OverviewBand({ now }: { now: number }) {
  const t = useTokens();
  const nav = useNav();
  const v = useVelero();
  const [settings, update] = useSettings();
  const win = useRackWindow(now);
  const rack = useRack(win, settings.rackGroup, now);
  const [first, ...rest] = rack.verdict.sentences;
  return (
    <Band label="Recovery points">
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ alignSelf: 'center' }}>
          <Glyph tone={rack.verdict.tone} size={14} title={rack.verdict.tone === 'ok' ? 'Protected' : 'Needs attention'} />
        </Box>
        <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, maxWidth: '75ch', flex: 1, minWidth: 240 }}>
          {first}
          {rest.length > 0 && (
            <Box component="span" sx={{ color: t.vaultMuted }}>
              {' '}
              {rest.join(' ')}
            </Box>
          )}
        </Typography>
      </Box>
      <RackView
        rack={rack}
        label={settings.rackGroup === 'schedule' ? 'Recovery points by schedule' : 'Recovery points by namespace'}
        onOpen={name => nav.go('backups', name)}
        controls={
          <>
            <LinkAction
              to={newBackupHref()}
              variant="contained"
              icon="mdi:archive-arrow-down-outline"
              reason={v.permissions.createBackup === false ? BACKUP_REASON : null}
              sx={bandPrimaryButton(t)}
            >
              Back up now
            </LinkAction>
            {/* A spacer, not a margin on the button: a disabled button sits in a tooltip wrapper. */}
            <Box sx={{ flex: 1 }} />
            <BandToggle<RackGroup>
              label="Rows"
              value={settings.rackGroup}
              onChange={v => update({ rackGroup: v })}
              options={[
                { value: 'schedule', label: 'By schedule' },
                { value: 'namespace', label: 'By namespace' },
              ]}
            />
            <BandToggle<RackWindow>
              label="Time window"
              value={win}
              onChange={v => update({ rackWindow: v })}
              options={[
                { value: '24h', label: '24 hours' },
                { value: '7d', label: '7 days' },
                { value: '30d', label: '30 days' },
              ]}
            />
          </>
        }
      />
    </Band>
  );
}
