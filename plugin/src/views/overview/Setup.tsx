/*
 * The setup checklist of an empty overview (DESIGN.md "Words"): where to
 * keep backups, what to protect and how often, try a restore. Each step
 * is ticked by what exists, and links to where it is done.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useVelero } from '../../api/velero';
import { hrefFor, newBackupHref } from '../../shell/nav';
import { LinkAction, Panel } from '../../ui/kit';
import { STATE } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

export function useSetupDone() {
  const v = useVelero();
  const location = v.locations.items.some(l => l.status?.phase === 'Available');
  const plan = v.schedules.items.length > 0 || v.backups.items.length > 0;
  const restore = v.restores.items.some(r => ['Completed', 'PartiallyFailed'].includes(r.status?.phase ?? ''));
  return { location, plan, restore, all: location && plan && restore };
}

export function Setup() {
  const t = useTokens();
  const done = useSetupDone();
  const steps = [
    {
      done: done.location,
      title: 'Where to keep backups',
      text: 'A storage location is an S3 bucket. Put it outside this cluster, so backups survive losing it.',
      action: (
        <LinkAction to={hrefFor('locations', 'new')} variant="contained" icon="mdi:database-plus-outline">
          Add storage location
        </LinkAction>
      ),
    },
    {
      done: done.plan,
      title: 'What to protect, and how often',
      text: 'A protection plan backs up the namespaces you choose on a schedule and keeps each backup for as long as you say. You can also back up once, now.',
      action: (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <LinkAction to={hrefFor('schedules', 'new')} variant="contained" icon="mdi:calendar-clock">
            Create a protection plan
          </LinkAction>
          <LinkAction to={newBackupHref()} icon="mdi:archive-arrow-down-outline">
            Back up now
          </LinkAction>
        </Box>
      ),
    },
    {
      done: done.restore,
      title: 'Try a restore',
      text: 'A backup you have never restored is a hope. Restore one into a new namespace and look at it.',
      action: (
        <LinkAction to={hrefFor('restores', 'new')} icon="mdi:backup-restore">
          Restore…
        </LinkAction>
      ),
    },
  ];
  return (
    <Panel title="Set up backups in three steps">
      <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {steps.map((s, i) => (
          <Box component="li" key={s.title} sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
            <Box
              aria-hidden
              sx={{
                flex: 'none',
                width: 24,
                height: 24,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: t.type.small,
                fontWeight: 700,
                border: `1.5px solid ${s.done ? STATE.ok : t.rule}`,
                color: s.done ? STATE.ok : t.muted,
              }}
            >
              {s.done ? <Icon icon="mdi:check" width={14} /> : i + 1}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="h3" sx={{ fontSize: t.type.body, fontWeight: 600 }}>
                {s.title}
                {s.done && (
                  <Box component="span" sx={{ fontWeight: 400, color: t.muted }}>
                    {' '}
                    (done)
                  </Box>
                )}
              </Typography>
              <Typography sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '65ch', mb: s.done ? 0 : 1 }}>{s.text}</Typography>
              {!s.done && s.action}
            </Box>
          </Box>
        ))}
      </Box>
    </Panel>
  );
}
