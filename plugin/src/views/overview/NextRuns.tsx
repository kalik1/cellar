/* The next runs of every schedule, soonest first; paused and invalid ones say so. */

import Box from '@mui/material/Box';
import React from 'react';
import { useVelero } from '../../api/velero';
import { dateTime, relative } from '../../model/format';
import { schedulePhase } from '../../model/phase';
import { scheduleRuns, scheduleTtl } from '../../model/runs';
import { hrefFor, scheduleHref } from '../../shell/nav';
import { LinkAction, Mono, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

export function NextRuns({ now }: { now: number }) {
  const t = useTokens();
  const v = useVelero();
  const rows = v.schedules.items
    .map(s => {
      const r = scheduleRuns(s, v.backups.items, { from: now, now, until: now + 30 * 86_400_000, ttlMs: scheduleTtl(s, v.server.defaults.backupTTLms) });
      return { s, next: r.next[0] ?? null, due: r.due, phase: schedulePhase(s) };
    })
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
  return (
    <Panel title="Next runs" dense actions={<RLink to={hrefFor('schedules')}>All schedules</RLink>}>
      {!rows.length ? (
        <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>
          <p style={{ marginTop: 0 }}>No schedule: nothing is backed up on its own.</p>
          <LinkAction to={hrefFor('schedules', 'new')}>Create a protection plan</LinkAction>
        </Box>
      ) : (
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: t.type.body, ...tabular }}>
          <tbody>
            {rows.map(({ s, next, due, phase }, i) => (
              <Box component="tr" key={s.metadata.name} sx={{ borderTop: i ? `1px solid ${t.rule}` : 'none', '& td': { px: 2, py: 0.9, verticalAlign: 'top' } }}>
                <td>
                  <RLink to={scheduleHref(s.metadata.name)}>
                    <Mono>{s.metadata.name}</Mono>
                  </RLink>
                </td>
                <Box component="td" sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {next !== null ? (
                    <span title={dateTime(next, now)}>{relative(next, now)}</span>
                  ) : phase.tone === 'ok' && due !== null && due <= now ? (
                    <StateLabel tone="move">due now</StateLabel>
                  ) : (
                    <StateLabel tone={phase.tone}>{phase.word}</StateLabel>
                  )}
                </Box>
              </Box>
            ))}
          </tbody>
        </Box>
      )}
    </Panel>
  );
}
