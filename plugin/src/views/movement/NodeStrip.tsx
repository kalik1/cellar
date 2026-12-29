/*
 * The Data movement band (DESIGN.md §5): the node strip. One lane per
 * node: its node agent (ready or not), how many transfers it copies at
 * once, and the transfers in flight with bytes done of total and speed.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useVelero } from '../../api/velero';
import { bytes, percent } from '../../model/format';
import { NodeLane, speedOf, Transfer, TRANSFER_WORDS } from '../../model/transfers';
import { hrefFor } from '../../shell/nav';
import { Band, Mono } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { STATE, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { Movement } from './shared';

const rate = (bps: number) => `${bytes(bps)}/s`;

export function NodeStrip({ m }: { m: Movement }) {
  const t = useTokens();
  const v = useVelero();
  const active = m.transfers.filter(x => x.running);
  const copying = active.filter(x => x.phase === 'InProgress');
  const waiting = m.transfers.filter(x => !x.final && x.phase !== 'InProgress');
  const lanes = m.lanes;
  const agentsWord = v.nodeAgents.present ? `Node agents ready on ${lanes.filter(l => l.agent === 'ready').length} of ${lanes.length} nodes` : 'No node agent runs';
  const sentence = copying.length
    ? `${copying.length === 1 ? 'One transfer is copying' : `${copying.length} transfers are copying`}${waiting.length ? `, ${waiting.length} waiting` : ''}.`
    : waiting.length
    ? `${waiting.length === 1 ? 'One transfer waits' : `${waiting.length} transfers wait`}, none is copying.`
    : 'Nothing is moving now.';
  const tone = !v.nodeAgents.present || lanes.some(l => l.agent === 'not-ready') ? 'warn' : copying.length || waiting.length ? 'move' : 'ok';
  return (
    <Band label="Node agents and transfers in flight">
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ alignSelf: 'center' }}>
          <Glyph tone={tone} size={14} title={tone === 'warn' ? 'Needs attention' : tone === 'move' ? 'Moving' : 'Idle'} />
        </Box>
        <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 240, maxWidth: '75ch' }}>
          {sentence}{' '}
          <Box component="span" sx={{ color: t.vaultMuted }}>
            {agentsWord}; {m.prepareQueue} prepared at a time.
          </Box>
        </Typography>
      </Box>
      {!lanes.length ? (
        <Box sx={{ color: t.vaultMuted, fontSize: t.type.body }}>No node to show.</Box>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', borderTop: `1px solid ${t.vaultEdge}` }}>
          {lanes.map(l => (
            <Lane key={l.node} lane={l} m={m} now={m.now} />
          ))}
        </Box>
      )}
    </Band>
  );
}

/** Where a transfer that does not copy yet stands. */
function standsWord(x: Transfer, m: Movement): string {
  if (x.kind === 'DataDownload' && m.waiting.some(w => w.name === x.name)) return 'Waiting for something to use it';
  if (x.kind === 'DataDownload' && m.held.has(x.name)) return 'Held up by a download that waits';
  return x.phase === 'Accepted' ? 'Being prepared' : x.phase === 'Prepared' ? 'Ready, waiting for a slot' : x.phase;
}

function Lane({ lane, m, now }: { lane: NodeLane; m: Movement; now: number }) {
  const t = useTokens();
  const agentTone = lane.agent === 'ready' ? 'ok' : lane.agent === 'not-ready' ? 'err' : 'idle';
  const agentWord = lane.agent === 'ready' ? 'Node agent ready' : lane.agent === 'not-ready' ? 'Node agent not ready' : 'No node agent';
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(180px, 240px) minmax(0, 1fr)' }, gap: 2, py: 1.25, borderBottom: `1px solid ${t.vaultEdge}` }}>
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          <Mono>{lane.node}</Mono>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, fontSize: t.type.small, color: t.vaultMuted, mt: 0.25 }}>
          <Glyph tone={agentTone} size={8} />
          {agentWord}
        </Box>
        <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, ...tabular }}>
          {lane.copying.length} of {lane.slots} copying
          {lane.speed > 0 ? `, ${rate(lane.speed)}` : ''}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, minWidth: 0, justifyContent: 'center' }}>
        {lane.active.length ? (
          lane.active.map(x => <Flight key={`${x.kind}/${x.name}`} x={x} m={m} now={now} />)
        ) : (
          <Box sx={{ fontSize: t.type.small, color: t.vaultMuted }}>Idle</Box>
        )}
      </Box>
    </Box>
  );
}

function Flight({ x, m, now }: { x: Transfer; m: Movement; now: number }) {
  const t = useTokens();
  const pct = percent(x.bytesDone, x.totalBytes);
  const sp = speedOf(x, now);
  const copying = x.phase === 'InProgress';
  return (
    <Box
      component={RouterLink}
      to={hrefFor('movement', x.kind, x.name)}
      sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 2fr) minmax(120px, 3fr)' }, gap: 1, alignItems: 'center', color: 'inherit', textDecoration: 'none', '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 2 }, '&:hover .flight-name': { textDecoration: 'underline' } }}
    >
      <Box sx={{ minWidth: 0, fontSize: t.type.small }}>
        <Box component="span" sx={{ color: t.vaultMuted }}>{TRANSFER_WORDS[x.kind].noun} </Box>
        <Box component="span" className="flight-name" sx={{ fontFamily: t.font.mono, overflowWrap: 'anywhere' }}>
          {x.target}
        </Box>
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Box
          role="progressbar"
          aria-label={`${x.target} copied`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct === null ? undefined : Math.round(pct)}
          sx={{ height: 6, borderRadius: 1, background: 'rgba(255,255,255,0.10)', overflow: 'hidden' }}
        >
          <Box
            sx={{
              height: '100%',
              width: pct === null ? '18%' : `${pct}%`,
              background: STATE.move,
              opacity: copying ? 1 : 0.45,
              animation: copying ? undefined : 'none',
            }}
          />
        </Box>
        <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, mt: 0.25, ...tabular }}>
          {copying ? `${bytes(x.bytesDone ?? 0)} of ${bytes(x.totalBytes)}${sp ? `, ${rate(sp)}` : ''}` : standsWord(x, m)}
        </Box>
      </Box>
    </Box>
  );
}
