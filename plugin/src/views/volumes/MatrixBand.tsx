/*
 * The Volumes band (DESIGN.md §5): the method matrix. Every StorageClass by
 * Snapshot and copy, Snapshot only and File copy, each cell ready or why
 * not, with the fix where Cellar can make it (mark a snapshot class for
 * Velero). The verdict says how many classes in use can be copied out of
 * the cluster.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useVelero } from '../../api/velero';
import { Cell, ClassRow, matrixVerdict } from '../../model/matrix';
import { Tone } from '../../model/phase';
import { METHOD_WORDS } from '../../model/volumes';
import { Action, Band, Mono } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { bandButton, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

const CELL_TONE: Record<Cell['state'], Tone> = { ready: 'ok', fix: 'warn', no: 'idle' };
const CELL_WORD: Record<Cell['state'], string> = { ready: 'Ready', fix: 'Needs a fix', no: 'Not possible' };
const METHODS = ['snapshot-and-copy', 'snapshot', 'file-copy'] as const;

export function MatrixBand({ rows, onMark, markReason }: { rows: ClassRow[]; onMark: (driver: string, className: string) => void; markReason: string | null }) {
  const t = useTokens();
  const v = useVelero();
  const verdict = matrixVerdict(rows);
  const agents = v.nodeAgents;
  const facts = [
    v.capabilities.snapshots === false ? 'No snapshot API' : 'Snapshot API served',
    v.server.csiEnabled ? 'EnableCSI on' : 'EnableCSI off',
    agents.present ? `node agents ready on ${agents.ready} of ${agents.desired} nodes` : 'no node agent',
  ];
  return (
    <Band label="How each StorageClass can be saved">
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ alignSelf: 'center' }}>
          <Glyph tone={verdict.tone} size={14} title={verdict.tone === 'ok' ? 'Every class can be copied out' : 'Needs attention'} />
        </Box>
        <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 240, maxWidth: '75ch' }}>
          {verdict.sentence}{' '}
          <Box component="span" sx={{ color: t.vaultMuted }}>
            {facts.join(', ')}.
          </Box>
        </Typography>
      </Box>
      <Box role="table" aria-label="Methods by StorageClass" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(170px, 1.1fr) repeat(3, minmax(0, 1fr))' }, borderTop: `1px solid ${t.vaultEdge}` }}>
        <Box role="row" sx={{ display: { xs: 'none', md: 'contents' } }}>
          <Box role="columnheader" sx={{ py: 1, pr: 2, color: t.vaultMuted, fontSize: t.type.small }}>
            StorageClass
          </Box>
          {METHODS.map(m => (
            <Box key={m} role="columnheader" sx={{ py: 1, px: 1.5, color: t.vaultMuted, fontSize: t.type.small, borderLeft: `1px solid ${t.vaultEdge}` }}>
              {METHOD_WORDS[m]}
            </Box>
          ))}
        </Box>
        {rows.map(r => (
          <Box role="row" key={r.name} sx={{ display: 'contents' }}>
            <Box role="rowheader" sx={{ py: 1.25, pr: 2, borderTop: `1px solid ${t.vaultEdge}`, minWidth: 0 }}>
              <Box sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                <Mono>{r.name}</Mono>
              </Box>
              <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, ...tabular }}>
                {r.provisioner || 'no provisioner'}
                <br />
                {r.volumes === 1 ? '1 volume' : `${r.volumes} volumes`}
                {r.isDefault ? ', the default class' : ''}
              </Box>
            </Box>
            {r.cells.map(c => (
              <Box
                role="cell"
                key={c.method}
                sx={{ py: 1.25, px: { xs: 0, md: 1.5 }, borderTop: { xs: 'none', md: `1px solid ${t.vaultEdge}` }, borderLeft: { md: `1px solid ${t.vaultEdge}` }, minWidth: 0 }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, fontSize: t.type.body, fontWeight: 600 }}>
                  <Glyph tone={CELL_TONE[c.state]} size={10} />
                  <Box component="span" sx={{ display: { md: 'none' }, color: t.vaultMuted, fontWeight: 400 }}>
                    {METHOD_WORDS[c.method]}:
                  </Box>
                  {CELL_WORD[c.state]}
                </Box>
                <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, mt: 0.25, overflowWrap: 'anywhere' }}>{c.words}</Box>
                {c.mark ? (
                  <Action
                    sx={{ mt: 0.75, ...bandButton(t) }}
                    icon="mdi:tag-plus-outline"
                    onClick={() => c.mark && onMark(c.mark.driver, c.mark.className)}
                    reason={markReason}
                  >
                    Mark {c.mark.className} for Velero
                  </Action>
                ) : c.fix && c.state !== 'ready' ? (
                  <Box sx={{ fontSize: t.type.small, color: t.vaultText, mt: 0.25 }}>{c.fix}.</Box>
                ) : null}
              </Box>
            ))}
          </Box>
        ))}
      </Box>
    </Band>
  );
}
