/*
 * The rack (DESIGN.md §3): recovery points as dated marks laid along a
 * real time axis, a row per schedule (plus "by hand") or per namespace,
 * on the vault band. Kept ●, needs a look ◆, failed or missed ×, running
 * ◐ (pulses unless reduced motion), next runs ○, expired marks faded; a
 * dashed tick per row where retention ends; "now" a vertical rule.
 *
 * One tab stop (roving focus): arrows move between marks (up and down to
 * the nearest mark in time on the next row), Home and End, Enter opens
 * the backup. Pointer hover and focus write the same readout under the
 * rack (aria-live). Dense rows cluster marks a few pixels apart.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { dateTime, lowerFirst, relative } from '../model/format';
import { backupPhase } from '../model/phase';
import { axisTicks, clusterMarks, Rack as RackModel, RackMark, RackRow } from '../model/rack';
import { Glyph } from './Mark';
import { STATE, tabular } from './tokens';
import { useTokens } from './useTokens';

const MARK = 12;
const ROW_H = 30;

function markGlyph(m: RackMark): { tone: RackMark['tone']; title: string } {
  if (m.kind === 'next') return { tone: 'idle', title: 'next run' };
  if (m.kind === 'missed') return { tone: 'err', title: 'missed run' };
  return { tone: m.tone, title: m.backup ? backupPhase(m.backup).word : '' };
}

/** The readout line for a mark, in words. */
export function markWords(m: RackMark, row: RackRow, now: number): string {
  const when = `${dateTime(m.t, now)} (${relative(m.t, now)})`;
  if (m.count && m.members) {
    const kept = m.members.filter(x => x.kind === 'backup').length;
    const missed = m.members.filter(x => x.kind === 'missed').length;
    const parts = [kept ? `${kept} backups` : '', missed ? `${missed} missed runs` : ''].filter(Boolean).join(' and ');
    return `${row.label}: ${parts || `${m.count} marks`} around ${dateTime(m.t, now)}. Zoom in (24 hours) to tell them apart.`;
  }
  if (m.kind === 'next') return `${row.label}: next run ${when}.`;
  if (m.kind === 'missed') return `${row.label}: a run was due ${when} and no backup from it is kept: missed, or deleted since.`;
  const b = m.backup!;
  const p = backupPhase(b);
  const exp = b.status?.expiration ? Date.parse(b.status.expiration) : null;
  const kept = exp ? (exp < now ? `expired ${relative(exp, now)}` : `kept until ${dateTime(exp, now)}`) : '';
  return `${b.metadata.name}: ${lowerFirst(p.word)}, ${when}${kept ? `, ${kept}` : ''}${m.caveat ? `, ${m.caveat}` : m.partial ? ', part of the namespace' : ''}. Enter opens it.`;
}

export function RackView({
  rack,
  onOpen,
  label,
  controls,
}: {
  rack: RackModel;
  onOpen: (backup: string) => void;
  label: string;
  controls?: React.ReactNode;
}) {
  const t = useTokens();
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(900);
  React.useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(e => setWidth(Math.max(120, e[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const span = rack.to - rack.from;
  const minGap = (10 / width) * span;
  const rows = React.useMemo(() => rack.rows.map(r => ({ row: r, marks: clusterMarks(r.marks, minGap) })), [rack, minGap]);
  const x = (ts: number) => `${Math.max(0, Math.min(100, ((ts - rack.from) / span) * 100))}%`;
  // Labels need about 64 px each: keep every n-th tick so they never collide on a narrow screen.
  const allTicks = axisTicks(rack.from, rack.to, rack.window);
  const every = Math.max(1, Math.ceil((64 * allTicks.length) / width));
  const ticks = allTicks.filter((k, i) => i % every === 0 && (Math.abs(k.t - rack.now) / span) * width > 40);

  const [focus, setFocus] = React.useState<{ r: number; i: number } | null>(null);
  const [hover, setHover] = React.useState<{ r: number; i: number } | null>(null);
  const shown = hover ?? focus;
  const cur = shown && rows[shown.r]?.marks[shown.i] ? { row: rows[shown.r].row, mark: rows[shown.r].marks[shown.i] } : null;
  const gridRef = React.useRef<HTMLDivElement>(null);

  const firstMark = () => {
    for (let r = 0; r < rows.length; r++) {
      const kept = rows[r].marks.map((m, i) => ({ m, i })).filter(x => x.m.t <= rack.now);
      if (kept.length) return { r, i: kept[kept.length - 1].i };
      if (rows[r].marks.length) return { r, i: 0 };
    }
    return null;
  };
  const nearest = (r: number, ts: number) => {
    const ms = rows[r].marks;
    if (!ms.length) return -1;
    let best = 0;
    ms.forEach((m, i) => {
      if (Math.abs(m.t - ts) < Math.abs(ms[best].t - ts)) best = i;
    });
    return best;
  };
  const move = (dr: number, di: number) => {
    const f = focus ?? firstMark();
    if (!f) return;
    if (dr) {
      let r = f.r;
      const ts = rows[f.r].marks[f.i]?.t ?? rack.now;
      do r += dr;
      while (r >= 0 && r < rows.length && !rows[r].marks.length);
      if (r < 0 || r >= rows.length) return;
      setFocus({ r, i: nearest(r, ts) });
    } else {
      const n = rows[f.r].marks.length;
      setFocus({ r: f.r, i: Math.max(0, Math.min(n - 1, f.i + di)) });
    }
  };
  const open = (m?: RackMark) => {
    const b = m?.backup ?? (m?.members?.length === 1 ? m.members[0].backup : undefined);
    if (b) onOpen(b.metadata.name);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowRight: () => move(0, 1),
      ArrowLeft: () => move(0, -1),
      ArrowDown: () => move(1, 0),
      ArrowUp: () => move(-1, 0),
      Home: () => focus && setFocus({ r: focus.r, i: 0 }),
      End: () => focus && setFocus({ r: focus.r, i: rows[focus.r].marks.length - 1 }),
      Enter: () => focus && open(rows[focus.r].marks[focus.i]),
      Escape: () => setFocus(null),
    };
    const k = keys[e.key];
    if (k) {
      e.preventDefault();
      k();
    }
  };

  const labelCol = { xs: '1fr', sm: 'minmax(140px, 210px) 1fr' };
  return (
    <Box>
      {controls && <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, flexWrap: 'wrap', mb: 1 }}>{controls}</Box>}
      <Box
        ref={gridRef}
        role="application"
        aria-roledescription="rack"
        aria-label={`${label}. Arrow keys move between recovery points, Enter opens a backup.`}
        tabIndex={0}
        onKeyDown={onKey}
        onFocus={() => !focus && setFocus(firstMark())}
        onBlur={e => {
          if (!gridRef.current?.contains(e.relatedTarget as Node)) setFocus(null);
        }}
        sx={{ outline: 'none', borderRadius: '2px', '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 4 } }}
      >
        {rows.map(({ row, marks }, r) => (
          <Box
            key={row.key}
            sx={{ display: 'grid', gridTemplateColumns: labelCol, columnGap: 2, alignItems: 'center', minHeight: ROW_H, borderTop: r ? `1px solid ${t.vaultEdge}55` : 'none', py: { xs: 0.5, sm: 0 } }}
          >
            <Box sx={{ minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 1 }}>
              <Glyph tone={row.tone} size={8} color={row.tone === 'ok' ? STATE.ok : undefined} />
              <Box sx={{ minWidth: 0 }}>
                <Box component="span" sx={{ fontFamily: t.font.mono, fontSize: '0.8125rem', color: t.vaultText, overflowWrap: 'anywhere' }}>
                  {row.label}
                </Box>
                <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, lineHeight: 1.3 }}>{row.state === 'Enabled' ? row.detail : `${row.detail}, ${row.state.toLowerCase()}`}</Box>
              </Box>
            </Box>
            <Box ref={r === 0 ? trackRef : undefined} sx={{ position: 'relative', height: ROW_H, minWidth: 0 }}>
              {/* the shelf */}
              <Box sx={{ position: 'absolute', left: 0, right: 0, top: '50%', borderTop: `1px solid ${t.vaultEdge}` }} />
              {/* what is ahead */}
              <Box sx={{ position: 'absolute', top: 2, bottom: 2, left: x(rack.now), right: 0, background: 'rgba(255,255,255,0.03)' }} />
              <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: x(rack.now), borderLeft: `1px solid ${t.vaultMuted}` }} />
              {row.retentionAt !== undefined && (
                <Box
                  title={`Older backups of ${row.label} are deleted: kept ${relative(row.retentionAt, rack.now).replace(' ago', '')}`}
                  sx={{ position: 'absolute', top: 4, bottom: 4, left: x(row.retentionAt), borderLeft: `1px dashed ${t.vaultMuted}` }}
                />
              )}
              {marks.map((m, i) => {
                const g = markGlyph(m);
                const isFocus = focus?.r === r && focus.i === i;
                const size = m.count ? MARK + 2 : MARK;
                return (
                  <Box
                    key={m.key}
                    onMouseEnter={() => setHover({ r, i })}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => {
                      setFocus({ r, i });
                      open(m);
                    }}
                    sx={{
                      position: 'absolute',
                      top: '50%',
                      left: x(m.t),
                      transform: 'translate(-50%, -50%)',
                      width: size + 8,
                      height: size + 8,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: m.backup || m.members?.length === 1 ? 'pointer' : 'default',
                      opacity: m.faded ? 0.35 : 1,
                      borderRadius: '50%',
                      outline: isFocus ? `2px solid ${t.vaultText}` : 'none',
                      outlineOffset: 1,
                      background: t.vault,
                    }}
                  >
                    <Glyph tone={g.tone} size={size} color={m.kind === 'next' ? t.vaultMuted : undefined} />
                    {m.count && m.count > 1 ? (
                      <Box component="span" aria-hidden sx={{ position: 'absolute', top: -7, left: '70%', fontSize: '0.625rem', color: t.vaultMuted, ...tabular }}>
                        {m.count}
                      </Box>
                    ) : null}
                  </Box>
                );
              })}
            </Box>
          </Box>
        ))}
        {/* the axis */}
        <Box sx={{ display: 'grid', gridTemplateColumns: labelCol, columnGap: 2, mt: 0.5 }}>
          <Box sx={{ display: { xs: 'none', sm: 'block' } }} />
          <Box sx={{ position: 'relative', height: 18, fontSize: '0.6875rem', color: t.vaultMuted, ...tabular }}>
            {ticks.map(k => (
              <Box key={k.t} sx={{ position: 'absolute', left: x(k.t), transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>
                {k.unit === 'hour'
                  ? new Date(k.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
                  : new Date(k.t).toLocaleDateString(undefined, { weekday: rack.window === '7d' ? 'short' : undefined, day: 'numeric', month: rack.window === '7d' ? undefined : 'short' })}
              </Box>
            ))}
            <Box sx={{ position: 'absolute', left: x(rack.now), transform: 'translateX(-50%)', top: 0, color: t.vaultText, fontWeight: 600, background: t.vault, px: 0.5 }}>now</Box>
          </Box>
        </Box>
      </Box>
      <Box aria-live="polite" sx={{ mt: 1, minHeight: '1.25rem', fontSize: '0.8125rem', color: t.vaultMuted, ...tabular }}>
        {cur ? markWords(cur.mark, cur.row, rack.now) : 'Point at a mark, or focus the rack and use the arrow keys.'}
      </Box>
    </Box>
  );
}

/** Two small segmented controls for the band: the window and the grouping. */
export function BandToggle<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const t = useTokens();
  return (
    <Box role="group" aria-label={label} sx={{ display: 'inline-flex', border: `1px solid ${t.vaultEdge}`, borderRadius: '4px', overflow: 'hidden' }}>
      {options.map(o => (
        <Box
          key={o.value}
          component="button"
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          sx={{
            all: 'unset',
            cursor: 'pointer',
            px: 1.25,
            py: 0.4,
            fontSize: '0.8125rem',
            color: o.value === value ? t.vault : t.vaultText,
            background: o.value === value ? t.vaultText : 'transparent',
            '&:hover': { background: o.value === value ? t.vaultText : 'rgba(255,255,255,0.06)' },
            '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: -2 },
          }}
        >
          {o.label}
        </Box>
      ))}
    </Box>
  );
}
