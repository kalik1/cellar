/*
 * The Schedules band: the week clock (src/model/weekClock.ts). Seven day
 * columns of 24 hours, three days back to three ahead, a lane per schedule
 * in each column; kept backups in their result's colour, missed runs as a
 * garnet cross where they were due, next runs hollow, running ones pulse
 * (unless reduced motion); slots where two schedules run at once are
 * tinted ochre. One tab stop: arrows move between marks (left and right in
 * time, up and down between schedules), Enter opens the backup; pointer
 * and focus write the same readout under the clock.
 */

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { browserZone } from '../../model/cronBuilder';
import { dateTime, lowerFirst, relative } from '../../model/format';
import { backupPhase } from '../../model/phase';
import { ClockSegment, SLOT_MS, SLOTS, WeekClock as Clock } from '../../model/weekClock';
import { backupHref } from '../../shell/nav';
import { Band } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { STATE, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { scheduleLink } from './actions';

const HOUR_PX = 13;
const H = 24 * HOUR_PX;
const TICK = Math.max(2, Math.floor(H / SLOTS) - 1);

function segmentWords(c: ClockSegment, clock: Clock, lane: string): string {
  const now = clock.now;
  const when = (t: number) => `${dateTime(t, now)} (${relative(t, now)})`;
  if (c.kind === 'missed') return `${lane}: a run was due ${when(c.events.find(e => e.kind === 'missed')!.t)} and no backup from it is kept: missed, or deleted since.`;
  const kept = c.events.filter(e => e.kind === 'backup');
  if (kept.length > 1) {
    const words = [...new Set(kept.map(e => lowerFirst(backupPhase(e.backup!).word)))].join(', ');
    return `${lane}: ${kept.length} backups from ${dateTime(kept[0].t, now)} to ${dateTime(kept[kept.length - 1].t, now)}: ${words}. Enter opens the last one.`;
  }
  if (kept.length === 1) {
    const b = kept[0].backup!;
    const exp = b.status?.expiration ? Date.parse(b.status.expiration) : null;
    return `${b.metadata.name}: ${lowerFirst(backupPhase(b).word)}, ${when(kept[0].t)}${exp ? (exp < now ? `, expired ${relative(exp, now)}` : `, kept until ${dateTime(exp, now)}`) : ''}. Enter opens it.`;
  }
  const n = c.events.length;
  return n > 1 ? `${lane}: ${n} runs from ${when(c.events[0].t)} to ${dateTime(c.events[n - 1].t, now)}.` : `${lane}: next run ${when(c.events[0].t)}.`;
}

export function WeekClockBand({ clock, actions }: { clock: Clock; actions?: React.ReactNode }) {
  const t = useTokens();
  const history = useHistory();
  const lanes = clock.lanes.length || 1;
  const [focus, setFocus] = React.useState<string | null>(null);
  const [hover, setHover] = React.useState<string | null>(null);
  const [hotLane, setHotLane] = React.useState<number | null>(null);
  const shownKey = hover ?? focus;
  const shown = shownKey ? clock.segments.find(c => c.key === shownKey) : undefined;
  const gridRef = React.useRef<HTMLDivElement>(null);
  const zone = clock.zone;

  // Marks of each lane in time order, for the arrow keys.
  const byLane = React.useMemo(() => {
    const m = new Map<number, ClockSegment[]>();
    for (const c of clock.segments) m.set(c.lane, [...(m.get(c.lane) ?? []), c]);
    for (const l of m.values()) l.sort((a, b) => a.day - b.day || a.slot - b.slot);
    return m;
  }, [clock.segments]);
  const timeOf = (c: ClockSegment) => c.day * SLOTS + c.slot;
  const firstCell = () => {
    const past = clock.segments.filter(c => c.kind !== 'next').sort((a, b) => timeOf(b) - timeOf(a));
    return (past[0] ?? clock.segments[0])?.key ?? null;
  };
  const move = (dLane: number, dTime: number) => {
    const cur = clock.segments.find(c => c.key === (focus ?? firstCell()));
    if (!cur) return;
    if (dTime) {
      const l = byLane.get(cur.lane) ?? [];
      const i = l.findIndex(c => c.key === cur.key);
      const n = l[Math.max(0, Math.min(l.length - 1, i + dTime))];
      if (n) setFocus(n.key);
      return;
    }
    let lane = cur.lane;
    do lane += dLane;
    while (lane >= 0 && lane < clock.lanes.length && !(byLane.get(lane) ?? []).length);
    const l = byLane.get(lane);
    if (!l?.length) return;
    const best = l.reduce((a, b) => (Math.abs(timeOf(b) - timeOf(cur)) < Math.abs(timeOf(a) - timeOf(cur)) ? b : a));
    setFocus(best.key);
  };
  const open = (c?: ClockSegment) => {
    const b = c?.events.filter(e => e.backup).pop()?.backup;
    if (b) history.push(backupHref(b.metadata.name));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const f = clock.segments.find(c => c.key === focus);
    const keys: Record<string, () => void> = {
      ArrowRight: () => move(0, 1),
      ArrowLeft: () => move(0, -1),
      ArrowDown: () => move(1, 0),
      ArrowUp: () => move(-1, 0),
      Enter: () => open(f),
      Escape: () => setFocus(null),
    };
    const k = keys[e.key];
    if (k) {
      e.preventDefault();
      k();
    }
  };

  const nowDay = clock.days.findIndex(d => d.today);
  const nowY = nowDay >= 0 ? ((clock.now - clock.days[nowDay].start) / (clock.days[nowDay].end - clock.days[nowDay].start)) * H : null;
  const dayLabel = (start: number, today: boolean) =>
    today ? 'Today' : new Date(start + 12 * 3_600_000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', timeZone: zone === 'UTC' ? 'UTC' : zone });
  const [first, ...rest] = clock.verdict.sentences;
  const next = clock.verdict.next;
  const overlapsBy = React.useMemo(() => {
    const m = new Map<number, number[]>();
    for (const o of clock.overlaps) m.set(o.day, [...(m.get(o.day) ?? []), o.slot]);
    return m;
  }, [clock.overlaps]);

  return (
    <Band label="The week clock: runs of every schedule">
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', flexWrap: 'wrap', mb: 2 }}>
        <Box sx={{ pt: 0.75 }}>
          <Glyph tone={clock.verdict.tone} size={14} title={clock.verdict.tone === 'ok' ? 'As planned' : clock.verdict.tone === 'err' ? 'Needs attention' : 'Nothing runs'} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 240 }}>
          <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, maxWidth: '75ch' }}>
            {first}
            {rest.length > 0 && (
              <Box component="span" sx={{ color: t.vaultMuted }}>
                {' '}
                {rest.join(' ')}
              </Box>
            )}
          </Typography>
          {next && (
            <Typography sx={{ color: t.vaultMuted, fontSize: t.type.body, mt: 0.5, ...tabular }}>
              Next run: {next.name}, {dateTime(next.t, clock.now)} ({relative(next.t, clock.now)}).
            </Typography>
          )}
        </Box>
        {actions && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>{actions}</Box>}
      </Box>

      {clock.lanes.length > 0 && (
        <>
          <Box
            ref={gridRef}
            role="application"
            aria-roledescription="week clock"
            aria-label="Runs of every schedule over seven days. Arrow keys move between marks, up and down between schedules, Enter opens a backup."
            tabIndex={0}
            onKeyDown={onKey}
            onFocus={() => !focus && setFocus(firstCell())}
            onBlur={e => {
              if (!gridRef.current?.contains(e.relatedTarget as Node)) setFocus(null);
            }}
            sx={{
              display: 'grid',
              gridTemplateColumns: `36px repeat(${clock.days.length}, minmax(0, 1fr))`,
              columnGap: { xs: '3px', sm: '6px' },
              outline: 'none',
              borderRadius: '2px',
              '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 4 },
              ...tabular,
            }}
          >
            <Box />
            {clock.days.map(d => (
              <Box
                key={d.start}
                sx={{ fontSize: '0.75rem', color: d.today ? t.vaultText : t.vaultMuted, fontWeight: d.today ? 600 : 400, textAlign: 'center', pb: 0.5, whiteSpace: 'nowrap', overflow: 'hidden' }}
              >
                {dayLabel(d.start, d.today)}
              </Box>
            ))}
            {/* hour axis */}
            <Box sx={{ position: 'relative', height: H }}>
              {[0, 6, 12, 18].map(h => (
                <Box key={h} sx={{ position: 'absolute', top: h * HOUR_PX - 7, right: 4, fontSize: '0.6875rem', color: t.vaultMuted }}>
                  {String(h).padStart(2, '0')}
                </Box>
              ))}
            </Box>
            {clock.days.map((d, di) => (
              <Box
                key={d.start}
                sx={{
                  position: 'relative',
                  height: H,
                  borderLeft: `1px solid ${t.vaultEdge}`,
                  borderRight: `1px solid ${t.vaultEdge}`,
                  background: d.today ? 'rgba(255,255,255,0.035)' : 'transparent',
                }}
              >
                {[6, 12, 18].map(h => (
                  <Box key={h} sx={{ position: 'absolute', left: 0, right: 0, top: h * HOUR_PX, borderTop: `1px dashed ${t.vaultEdge}` }} />
                ))}
                {(overlapsBy.get(di) ?? []).map(slot => (
                  <Box
                    key={`o${slot}`}
                    title="Two schedules run at the same time"
                    sx={{ position: 'absolute', left: 0, right: 0, top: (slot / SLOTS) * H - 1, height: TICK + 2, background: `${STATE.warn}40`, borderLeft: `2px solid ${STATE.warn}` }}
                  />
                ))}
                {d.today && nowY !== null && (
                  <>
                    <Box sx={{ position: 'absolute', left: 0, right: 0, top: nowY, bottom: 0, background: 'rgba(255,255,255,0.03)' }} />
                    <Box sx={{ position: 'absolute', left: -3, right: -3, top: nowY, borderTop: `1px solid ${t.vaultText}` }} />
                  </>
                )}
                {clock.segments
                  .filter(c => c.day === di)
                  .map(c => {
                    const left = `calc(${(c.lane / lanes) * 100}% + 1px)`;
                    const width = `calc(${100 / lanes}% - 2px)`;
                    const top = (c.slot / SLOTS) * H;
                    const height = c.toSlot > c.slot ? ((c.toSlot - c.slot + 1) / SLOTS) * H - 1 : TICK;
                    const isFocus = focus === c.key;
                    const dim = hotLane !== null && hotLane !== c.lane;
                    const common = {
                      position: 'absolute' as const,
                      left,
                      width,
                      opacity: dim ? 0.25 : c.faded ? 0.4 : 1,
                      cursor: c.events.some(e => e.backup) ? 'pointer' : 'default',
                      outline: isFocus ? `2px solid ${t.vaultText}` : 'none',
                      outlineOffset: 1,
                    };
                    const handlers = {
                      onMouseEnter: () => setHover(c.key),
                      onMouseLeave: () => setHover(null),
                      onClick: () => {
                        setFocus(c.key);
                        open(c);
                      },
                    };
                    if (c.kind === 'missed')
                      return (
                        <Box key={c.key} {...handlers} sx={{ ...common, top: top - 4, height: 10, display: 'flex', justifyContent: 'center', zIndex: 2 }}>
                          <Glyph tone="err" size={9} />
                        </Box>
                      );
                    if (c.kind === 'next')
                      return <Box key={c.key} {...handlers} sx={{ ...common, top, height, border: `1px solid ${t.vaultMuted}`, boxSizing: 'border-box' }} />;
                    return (
                      <Box
                        key={c.key}
                        {...handlers}
                        sx={{
                          ...common,
                          top,
                          height,
                          background: STATE[c.tone === 'idle' ? 'ok' : c.tone],
                          animation: c.tone === 'move' ? 'cellarPulse 1.6s ease-in-out infinite' : 'none',
                          '@keyframes cellarPulse': { '0%, 100%': { opacity: 1 }, '50%': { opacity: 0.35 } },
                          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                        }}
                      />
                    );
                  })}
              </Box>
            ))}
          </Box>
          <Box aria-live="polite" sx={{ mt: 1, minHeight: '1.25rem', fontSize: '0.8125rem', color: t.vaultMuted, ...tabular }}>
            {shown
              ? segmentWords(shown, clock, clock.lanes[shown.lane]?.name ?? '')
              : `Point at a mark, or focus the clock and use the arrow keys. Days and hours in ${zone === browserZone() ? 'your time zone' : zone} (${zone}); Velero reads schedules in UTC unless they name a zone.`}
          </Box>
          <Box component="ul" aria-label="Lanes, left to right in each day" sx={{ listStyle: 'none', m: 0, mt: 1.5, p: 0, display: 'flex', flexWrap: 'wrap', columnGap: 2.5, rowGap: 0.75 }}>
            {clock.lanes.map((l, i) => (
              <Box
                component="li"
                key={l.name}
                onMouseEnter={() => setHotLane(i)}
                onMouseLeave={() => setHotLane(null)}
                sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, fontSize: t.type.small, color: t.vaultMuted, minWidth: 0 }}
              >
                <Box component="span" sx={{ color: t.vaultMuted, ...tabular }}>
                  {i + 1}
                </Box>
                <Glyph tone={l.tone} size={8} />
                <Box
                  component="a"
                  href={scheduleLink(l.name)}
                  onClick={(e: React.MouseEvent) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    history.push(scheduleLink(l.name));
                  }}
                  onFocus={() => setHotLane(i)}
                  onBlur={() => setHotLane(null)}
                  sx={{ fontFamily: t.font.mono, color: t.vaultText, textDecoration: 'none', '&:hover': { textDecoration: 'underline' }, '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 2 } }}
                >
                  {l.name}
                </Box>
                <span>
                  {l.detail}
                  {l.state !== 'Enabled' ? `, ${l.state.toLowerCase()}` : ''}
                </span>
              </Box>
            ))}
          </Box>
          <Box sx={{ mt: 1.25, display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5, fontSize: '0.75rem', color: t.vaultMuted }}>
            <span>Each day holds a lane per schedule, numbered from the left.</span>
            <Legend tone="ok" label="kept" />
            <Legend tone="warn" label="partially failed" />
            <Legend tone="err" label="missed" glyph />
            <Legend tone="move" label="running" />
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              <Box component="span" sx={{ width: 12, height: TICK, border: `1px solid ${t.vaultMuted}` }} /> next run
            </Box>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              <Box component="span" sx={{ width: 12, height: TICK + 2, background: `${STATE.warn}40`, borderLeft: `2px solid ${STATE.warn}` }} /> schedules at the same time ({SLOT_MS / 60_000} minutes)
            </Box>
          </Box>
        </>
      )}
    </Band>
  );
}

function Legend({ tone, label, glyph }: { tone: 'ok' | 'warn' | 'err' | 'move'; label: string; glyph?: boolean }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      {glyph ? <Glyph tone={tone} size={9} /> : <Box component="span" sx={{ width: 12, height: TICK, background: STATE[tone] }} />}
      {label}
    </Box>
  );
}
