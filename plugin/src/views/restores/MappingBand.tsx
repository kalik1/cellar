/*
 * The restore band (DESIGN.md §5): the mapping. Source namespaces of the
 * backup on the left, where they go on the right, a line between; renamed
 * namespaces say so on the line, namespaces left out are dashed, and each
 * target says whether it exists (what Velero then does with the objects
 * already there) or, once the restore ran, what Velero created, updated,
 * skipped and failed there.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { Tone } from '../../model/phase';
import { Outcome } from '../../model/restoreFiles';
import { MapRow } from '../../model/restoreSpec';
import { Band } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { STATE, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

export interface TargetNote {
  tone: Tone;
  text: string;
}

function Line({ dashed, label }: { dashed: boolean; label?: string }) {
  const t = useTokens();
  return (
    <Box sx={{ position: 'relative', height: 28, minWidth: 40 }} aria-hidden>
      <svg width="100%" height="28" preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible' }}>
        <line x1="0" y1="14" x2="100%" y2="14" stroke={dashed ? t.vaultMuted : t.vaultText} strokeWidth={dashed ? 1 : 1.5} strokeDasharray={dashed ? '3 4' : undefined} opacity={dashed ? 0.6 : 0.9} />
        {!dashed && <circle cx="100%" cy="14" r="3" fill={t.vaultText} />}
      </svg>
      {label && (
        <Box sx={{ position: 'absolute', top: -4, left: 0, right: 0, textAlign: 'center', fontSize: '0.6875rem', color: t.vaultMuted, lineHeight: 1 }}>
          <Box component="span" sx={{ background: t.vault, px: 0.5 }}>
            {label}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** What happens at a target before the restore runs. */
export function targetNote(r: MapRow, existing: 'none' | 'update' | string | undefined, found?: number): TargetNote {
  if (!r.restored) return { tone: 'idle', text: 'not restored' };
  if (!r.exists) return { tone: 'ok', text: 'a new namespace' };
  if (found === 0) return { tone: 'ok', text: 'exists, none of these objects are there' };
  const n = found ? `${found} ${found === 1 ? 'object exists' : 'objects exist'}` : 'exists';
  return { tone: 'warn', text: existing === 'update' ? `${n}: Velero updates them to match the backup` : `${n}: Velero skips them (it changes nothing there)` };
}

/** What happened at a target after the restore ran. */
export function outcomeNote(c: Record<Outcome, number> | undefined): TargetNote | null {
  if (!c) return null;
  const parts = [c.created ? `${c.created} created` : '', c.updated ? `${c.updated} updated` : '', c.skipped ? `${c.skipped} skipped` : '', c.failed ? `${c.failed} failed` : ''].filter(Boolean);
  return { tone: c.failed ? 'err' : c.skipped ? 'warn' : 'ok', text: `${parts.join(', ') || 'nothing'}${c.skipped ? ' (skipped: it existed, or Velero never restores it)' : ''}` };
}

export function MappingBand({
  title,
  headline,
  tone,
  lines,
  rows,
  notes,
  known,
  actions,
  footer,
  label,
}: {
  /** The object's name, above the headline (a restore's page). */
  title?: string;
  headline: React.ReactNode;
  tone: Tone;
  lines?: React.ReactNode[];
  rows: MapRow[];
  notes: (r: MapRow) => TargetNote;
  /** The source namespaces come from the backup's resource list (else from its spec only). */
  known: boolean;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  label: string;
}) {
  const t = useTokens();
  return (
    <Band label={label}>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 260 }}>
          {title && (
            <Typography sx={{ fontFamily: t.font.mono, fontSize: t.type.section, color: t.vaultMuted, overflowWrap: 'anywhere', mb: 0.5 }}>
              {title}
            </Typography>
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Glyph tone={tone} size={14} />
            <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.3 }}>
              {headline}
            </Typography>
          </Box>
          {lines?.filter(Boolean).map((l, i) => (
            <Typography key={i} sx={{ color: t.vaultMuted, fontSize: t.type.body, mt: 0.5, maxWidth: '80ch', ...tabular }}>
              {l}
            </Typography>
          ))}
        </Box>
        {actions && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>{actions}</Box>}
      </Box>
      <Box
        role="table"
        aria-label="Where each namespace of the backup goes"
        sx={{ mt: 2.5, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr) 48px minmax(0, 1.4fr)', sm: 'minmax(0, 1fr) minmax(80px, 200px) minmax(0, 1.4fr)' }, columnGap: 1.5, rowGap: 0.5, alignItems: 'center', ...tabular }}
      >
        <Box role="row" sx={{ display: 'contents' }}>
          <Box role="columnheader" sx={{ fontSize: t.type.small, color: t.vaultMuted }}>
            In the backup
          </Box>
          <Box role="columnheader" />
          <Box role="columnheader" sx={{ fontSize: t.type.small, color: t.vaultMuted }}>
            Restored into
          </Box>
        </Box>
        {rows.map(r => {
          const n = notes(r);
          return (
            <Box role="row" key={r.source} sx={{ display: 'contents' }}>
              <Box role="cell" sx={{ minWidth: 0, opacity: r.restored ? 1 : 0.55 }}>
                <Box component="span" sx={{ fontFamily: t.font.mono, fontSize: '0.875rem', color: t.vaultText, overflowWrap: 'anywhere' }}>
                  {r.source}
                </Box>
                {r.items !== null && (
                  <Box component="span" sx={{ color: t.vaultMuted, fontSize: t.type.small, ml: 1 }}>
                    {r.items} {r.items === 1 ? 'item' : 'items'}
                  </Box>
                )}
              </Box>
              <Box role="cell">
                <Line dashed={!r.restored} label={!r.restored ? 'left out' : r.renamed ? 'renamed' : undefined} />
              </Box>
              <Box role="cell" sx={{ minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1, opacity: r.restored ? 1 : 0.55 }}>
                <Box component="span" sx={{ fontFamily: t.font.mono, fontSize: '0.875rem', color: r.restored ? t.vaultText : t.vaultMuted, overflowWrap: 'anywhere', textDecoration: r.restored ? 'none' : 'line-through' }}>
                  {r.target}
                </Box>
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: t.type.small, color: n.tone === 'idle' ? t.vaultMuted : n.tone === 'ok' ? t.vaultText : STATE[n.tone] }}>
                  <Glyph tone={n.tone} size={8} />
                  {n.text}
                </Box>
              </Box>
            </Box>
          );
        })}
      </Box>
      {!rows.length && (
        <Box sx={{ mt: 2, fontSize: t.type.body, color: t.vaultMuted }}>
          {known ? 'The backup holds no namespaced object: only cluster objects.' : 'Which namespaces the backup holds is known once its resource list is read.'}
        </Box>
      )}
      {footer && <Box sx={{ mt: 2, fontSize: t.type.small, color: t.vaultMuted, maxWidth: '85ch' }}>{footer}</Box>}
    </Band>
  );
}
