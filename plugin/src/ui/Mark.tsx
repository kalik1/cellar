/*
 * Cellar's marks.
 *
 * - ArchMark: the product mark, a vaulted doorway drawn in two strokes
 *   (the arch and its threshold) with a small dot inside in the protection
 *   colour (sidebar, top bar, app-bar badge). Sibling of Cairn's stones and
 *   Hangar's chassis.
 * - Glyph: a state as a shape and a colour, never colour alone: kept ●,
 *   needs a look ◆, failed ×, running ◐ (pulses unless reduced motion),
 *   idle ○. The rack draws the same shapes.
 * - Chip and StateLabel: a glyph with its word.
 */

import Box from '@mui/material/Box';
import { keyframes } from '@mui/material/styles';
import React from 'react';
import { Tone } from '../model/phase';
import { STATE, stateText } from './tokens';
import { useTokens } from './useTokens';

export function ArchMark({ size = 22, tone, stroke = '#9AABA3' }: { size?: number; tone?: Tone; stroke?: string }) {
  const dot = tone ? STATE[tone] : stroke;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flex: 'none' }}>
      <path d="M5.5 20.5V11a6.5 6.5 0 0 1 13 0v9.5" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M3 20.5h18" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="14.5" r="2.6" fill={dot} />
    </svg>
  );
}

const pulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
`;

/** A state as a shape in its colour (SVG, so it prints and scales). */
export function Glyph({ tone, size = 10, title, color }: { tone: Tone; size?: number; title?: string; color?: string }) {
  const c = color ?? STATE[tone];
  const s = size;
  const r = s / 2;
  let shape: React.ReactNode;
  switch (tone) {
    case 'ok':
      shape = <circle cx={r} cy={r} r={r - 0.5} fill={c} />;
      break;
    case 'warn':
      shape = <path d={`M${r} 0.5 L${s - 0.5} ${r} L${r} ${s - 0.5} L0.5 ${r} Z`} fill={c} />;
      break;
    case 'err':
      shape = (
        <path d={`M1.5 1.5 L${s - 1.5} ${s - 1.5} M${s - 1.5} 1.5 L1.5 ${s - 1.5}`} stroke={c} strokeWidth={Math.max(1.8, s / 5)} strokeLinecap="round" />
      );
      break;
    case 'move':
      shape = (
        <>
          <circle cx={r} cy={r} r={r - 1} fill="none" stroke={c} strokeWidth={1.5} />
          <path d={`M${r} 1 A${r - 1} ${r - 1} 0 0 1 ${r} ${s - 1} Z`} fill={c} />
        </>
      );
      break;
    default:
      shape = <circle cx={r} cy={r} r={r - 1} fill="none" stroke={c} strokeWidth={1.5} />;
  }
  return (
    <Box
      component="svg"
      width={s}
      height={s}
      viewBox={`0 0 ${s} ${s}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      sx={{
        display: 'inline-block',
        flex: 'none',
        verticalAlign: 'middle',
        animation: tone === 'move' ? `${pulse} 1.6s ease-in-out infinite` : 'none',
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      {title && <title>{title}</title>}
      {shape}
    </Box>
  );
}

/** A glyph with its word, inline (tables, lists). */
export function StateLabel({ tone, children, title, wrap }: { tone: Tone; children: React.ReactNode; title?: string; wrap?: boolean }) {
  const t = useTokens();
  // A state word stays on one line (tables); a sentence wraps, its glyph on the first line, so nothing is cut at 420 px.
  const sentence = wrap ?? !(typeof children === 'string' && children.length <= 40);
  return (
    <Box component="span" title={title} sx={{ display: 'inline-flex', alignItems: sentence ? 'flex-start' : 'center', gap: 0.75, minWidth: 0, maxWidth: '100%' }}>
      <Box component="span" sx={{ display: 'inline-flex', flex: 'none', mt: sentence ? '0.45em' : 0 }}>
        <Glyph tone={tone} size={9} />
      </Box>
      <Box component="span" sx={{ fontSize: t.type.body, ...(sentence ? { overflowWrap: 'anywhere' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }) }}>
        {children}
      </Box>
    </Box>
  );
}

/** A state chip: glyph and word on a tinted ground (radius 2). */
export function Chip({ tone, children, title }: { tone: Tone; children: React.ReactNode; title?: string }) {
  const t = useTokens();
  return (
    <Box
      component="span"
      title={title}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.6,
        px: 0.75,
        height: 22,
        borderRadius: `${t.radius.chip}px`,
        border: `1px solid ${STATE[tone]}55`,
        background: t.tint[tone],
        color: stateText(tone, t.dark),
        fontSize: t.type.small,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      <Glyph tone={tone} size={8} />
      {children}
    </Box>
  );
}
