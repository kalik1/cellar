/*
 * Needs attention: every problem Cellar sees (src/model/attention.ts),
 * worst first, each with the action that fixes it.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { attention } from '../../model/attention';
import { Rack } from '../../model/rack';
import { hrefFor } from '../../shell/nav';
import { LinkAction, Panel } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { waitingNow } from '../restores/Waiting';

export function Attention({ rack, now }: { rack: Rack; now: number }) {
  const t = useTokens();
  const v = useVelero();
  const places = usePlaces();
  const items = React.useMemo(
    () =>
      attention({
        now,
        server: v.server,
        nodeAgents: v.nodeAgents,
        backups: v.backups.items,
        schedules: v.schedules.items,
        locations: v.locations.items,
        rows: rack.rows,
        namespaces: v.namespaces.items,
        pvcs: v.pvcs.items,
        pvs: v.pvs.items,
        storageClasses: v.storageClasses.items,
        snapshotClasses: v.snapshotClasses.items,
        csiDrivers: v.csiDrivers.items,
        snapshotApi: v.capabilities.snapshots === true,
        veleroNamespace: v.ns,
        whereOf: name => places.get(name)?.where ?? 'unknown',
        waiting: waitingNow(v),
      }),
    [now, v, rack.rows, places]
  );
  return (
    <Panel title={items.length ? `Needs attention (${items.length})` : 'Needs attention'} dense>
      {!items.length ? (
        <Box sx={{ px: 2, py: 2, color: t.muted, fontSize: t.type.body, display: 'flex', gap: 1, alignItems: 'center' }}>
          <Glyph tone="ok" size={10} /> Nothing needs attention.
        </Box>
      ) : (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map((a, i) => (
            <Box
              component="li"
              key={a.key}
              sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', px: 2, py: 1.25, borderTop: i ? `1px solid ${t.rule}` : 'none', flexWrap: { xs: 'wrap', sm: 'nowrap' } }}
            >
              <Box sx={{ pt: 0.5 }}>
                <Glyph tone={a.tone} size={10} />
              </Box>
              {/* On a phone the fix goes under the text: beside it, it squeezed the text into a narrow column. */}
              <Box sx={{ flex: 1, minWidth: { xs: 'calc(100% - 24px)', sm: 0 } }}>
                <Box sx={{ fontSize: t.type.body, fontWeight: 600 }}>{a.title}</Box>
                {a.detail && <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 0.25, overflowWrap: 'anywhere', maxWidth: '75ch' }}>{a.detail}</Box>}
              </Box>
              {a.fix && (
                <LinkAction to={hrefFor(a.fix.view, a.fix.a, a.fix.b, undefined, a.fix.query)} sx={{ flex: 'none', ml: { xs: '22px', sm: 0 } }}>
                  {a.fix.label}
                </LinkAction>
              )}
            </Box>
          ))}
        </Box>
      )}
    </Panel>
  );
}
