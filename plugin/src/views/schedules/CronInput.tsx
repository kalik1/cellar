/*
 * The "when" of a schedule: quick choices in plain words, a builder for
 * the usual shapes (every N minutes or hours, every day or chosen weekdays
 * at a time, a day of the month, an interval after the last backup), and
 * the raw text Velero reads (cron or @every), always in sync. Shows the
 * schedule in words, its next runs, and the time zone Velero uses.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import { cronWords, parseCron, runsAfter } from '../../model/cron';
import { browserZone, cronOf, cronPresets, DAY_NAMES, HOUR_STEPS, MINUTE_STEPS, Repeat, repeatProblem, timeWords, When, whenOf } from '../../model/cronBuilder';
import { dateTime } from '../../model/format';
import { Mono } from '../../ui/kit';
import { tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

const KIND_WORDS: Record<Repeat['kind'], string> = {
  minutes: 'Every few minutes',
  hours: 'Every few hours',
  days: 'Every day, or on chosen days',
  month: 'Once a month',
  interval: 'At an interval after the last backup',
  cron: 'A cron expression',
};

function defaultRepeat(kind: Repeat['kind'], prev: Repeat): Repeat {
  const time = 'hour' in prev ? { hour: prev.hour, minute: prev.minute } : { hour: 2, minute: 0 };
  switch (kind) {
    case 'minutes':
      return { kind, every: 15 };
    case 'hours':
      return { kind, every: 1, minute: 'minute' in prev ? prev.minute : 0 };
    case 'days':
      return { kind, days: [], ...time };
    case 'month':
      return { kind, day: 1, ...time };
    case 'interval':
      return { kind, duration: '6h' };
    case 'cron':
      return { kind, text: '' };
  }
}

function Chip({ on, children, onClick, label }: { on: boolean; children: React.ReactNode; onClick: () => void; label?: string }) {
  const t = useTokens();
  return (
    <Box
      component="button"
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      sx={{
        all: 'unset',
        cursor: 'pointer',
        px: 1,
        py: 0.25,
        borderRadius: '2px',
        fontSize: t.type.small,
        border: `1px solid ${on ? t.accent : t.rule}`,
        color: on ? t.accent : t.text,
        background: on ? t.selected : 'transparent',
        '&:focus-visible': { outline: `2px solid ${t.focus}`, outlineOffset: 1 },
      }}
    >
      {children}
    </Box>
  );
}

function TimeInput({ hour, minute, onChange, id }: { hour: number; minute: number; onChange: (h: number, m: number) => void; id?: string }) {
  const t = useTokens();
  return (
    <TextField
      id={id}
      size="small"
      type="time"
      value={timeWords(hour, minute)}
      onChange={e => {
        const [h, m] = e.target.value.split(':').map(Number);
        if (isFinite(h) && isFinite(m)) onChange(h, m);
      }}
      inputProps={{ step: 60, 'aria-label': 'Time', style: { fontFamily: t.font.mono } }}
      sx={{ width: 130 }}
    />
  );
}

export function CronInput({ value, onChange, id }: { value: string | undefined; onChange: (text: string) => void; id?: string }) {
  const t = useTokens();
  const myZone = React.useMemo(browserZone, []);
  const parsedWhen = React.useMemo(() => whenOf(value), [value]);
  // The builder's own state, so a half-typed raw text does not reset the controls.
  const [when, setWhen] = React.useState<When>(parsedWhen);
  React.useEffect(() => {
    if (cronOf(when) !== (value ?? '').trim()) setWhen(whenOf(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const set = (w: When) => {
    setWhen(w);
    if (!repeatProblem(w.repeat)) onChange(cronOf(w));
  };
  const r = when.repeat;
  const p = parseCron(value);
  const runs = p.ok ? runsAfter(p.cron, Date.now(), 3) : [];
  const problem = repeatProblem(r);
  const presets = cronPresets(when.tz);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, maxWidth: 720 }}>
      <Box role="group" aria-label="Quick choices" sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
        {presets.map(x => (
          <Chip key={x.words} on={cronOf(x.when) === (value ?? '').trim()} onClick={() => set(x.when)}>
            {x.words}
          </Chip>
        ))}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField select size="small" value={r.kind} onChange={e => set({ ...when, repeat: defaultRepeat(e.target.value as Repeat['kind'], r) })} inputProps={{ 'aria-label': 'Repeat' }} sx={{ minWidth: 260 }}>
          {(Object.keys(KIND_WORDS) as Repeat['kind'][]).map(k => (
            <MenuItem key={k} value={k}>
              {KIND_WORDS[k]}
            </MenuItem>
          ))}
        </TextField>
        {r.kind === 'minutes' && (
          <TextField select size="small" value={r.every} onChange={e => set({ ...when, repeat: { ...r, every: Number(e.target.value) } })} inputProps={{ 'aria-label': 'Minutes' }} sx={{ width: 150 }}>
            {[...new Set([...MINUTE_STEPS, r.every])].sort((a, b) => a - b).map(n => (
              <MenuItem key={n} value={n}>
                every {n} minutes
              </MenuItem>
            ))}
          </TextField>
        )}
        {r.kind === 'hours' && (
          <>
            <TextField select size="small" value={r.every} onChange={e => set({ ...when, repeat: { ...r, every: Number(e.target.value) } })} inputProps={{ 'aria-label': 'Hours' }} sx={{ width: 150 }}>
              {[...new Set([...HOUR_STEPS, r.every])].sort((a, b) => a - b).map(n => (
                <MenuItem key={n} value={n}>
                  {n === 1 ? 'every hour' : `every ${n} hours`}
                </MenuItem>
              ))}
            </TextField>
            <span>at minute</span>
            <TextField
              size="small"
              type="number"
              value={r.minute}
              onChange={e => set({ ...when, repeat: { ...r, minute: Math.max(0, Math.min(59, parseInt(e.target.value, 10) || 0)) } })}
              inputProps={{ min: 0, max: 59, 'aria-label': 'Minute of the hour' }}
              sx={{ width: 90 }}
            />
          </>
        )}
        {(r.kind === 'days' || r.kind === 'month') && (
          <>
            {r.kind === 'month' && (
              <>
                <span>on day</span>
                <TextField
                  size="small"
                  type="number"
                  value={r.day}
                  onChange={e => set({ ...when, repeat: { ...r, day: Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)) } })}
                  inputProps={{ min: 1, max: 31, 'aria-label': 'Day of the month' }}
                  sx={{ width: 90 }}
                />
              </>
            )}
            <span>at</span>
            <TimeInput hour={r.hour} minute={r.minute} onChange={(h, m) => set({ ...when, repeat: { ...r, hour: h, minute: m } })} />
          </>
        )}
        {r.kind === 'interval' && (
          <TextField
            size="small"
            value={r.duration}
            onChange={e => set({ ...when, repeat: { ...r, duration: e.target.value.trim() } })}
            inputProps={{ 'aria-label': 'Interval', spellCheck: false, style: { fontFamily: t.font.mono } }}
            sx={{ width: 140 }}
          />
        )}
      </Box>
      {r.kind === 'days' && (
        <Box role="group" aria-label="Days of the week" sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
          <Chip on={!r.days.length || r.days.length === 7} onClick={() => set({ ...when, repeat: { ...r, days: [] } })}>
            Every day
          </Chip>
          {[1, 2, 3, 4, 5, 6, 0].map(d => {
            const on = r.days.includes(d) && r.days.length < 7;
            return (
              <Chip
                key={d}
                on={on}
                label={DAY_NAMES[d]}
                onClick={() => {
                  const days = on ? r.days.filter(x => x !== d) : [...(r.days.length < 7 ? r.days : []), d];
                  set({ ...when, repeat: { ...r, days } });
                }}
              >
                {DAY_NAMES[d].slice(0, 3)}
              </Chip>
            );
          })}
        </Box>
      )}
      {r.kind === 'interval' && (
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>
          A Go duration (6h, 90m, 1h30m), counted from the last backup: the runs drift by the minute Velero takes to notice. For fixed times, use a time of day.
        </Box>
      )}
      {r.kind === 'month' && r.day > 28 && <Box sx={{ fontSize: t.type.small, color: 'warning.main' }}>Months without a day {r.day} have no run.</Box>}
      {r.kind !== 'interval' && r.kind !== 'cron' && (
        <Box role="radiogroup" aria-label="Time zone" sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', alignItems: 'center', fontSize: t.type.small }}>
          <Chip on={when.tz === 'UTC'} onClick={() => set({ ...when, tz: 'UTC' })}>
            Times in UTC
          </Chip>
          {myZone !== 'UTC' && (
            <Chip on={when.tz === myZone} onClick={() => set({ ...when, tz: myZone })}>
              Times in {myZone}
            </Chip>
          )}
          {when.tz !== 'UTC' && when.tz !== myZone && <Chip on onClick={() => undefined}>Times in {when.tz}</Chip>}
        </Box>
      )}
      <TextField
        size="small"
        id={id ? `${id}-raw` : undefined}
        label="As Velero reads it"
        value={value ?? ''}
        onChange={e => onChange(e.target.value)}
        error={!!value && !p.ok}
        inputProps={{ spellCheck: false, style: { fontFamily: t.font.mono } }}
        sx={{ maxWidth: 420 }}
      />
      <Box sx={{ fontSize: t.type.small, color: t.muted, ...tabular }}>
        {problem ? (
          <Box component="span" sx={{ color: 'error.main' }}>
            {problem}
          </Box>
        ) : !value ? (
          'Choose when it runs.'
        ) : !p.ok ? (
          <Box component="span" role="alert" sx={{ color: 'error.main' }}>
            Velero would refuse it: {p.error}.
          </Box>
        ) : (
          <>
            <Box component="span" sx={{ color: t.text, fontWeight: 600 }}>
              Runs {cronWords(p.cron)}.
            </Box>{' '}
            {runs.length > 0 && <>Next: {runs.map(x => dateTime(x, Date.now())).join(', ')} (your clock).</>}
          </>
        )}
      </Box>
      <Box sx={{ fontSize: t.type.small, color: t.muted, maxWidth: '75ch' }}>
        Velero reads schedules in its server&apos;s time zone, UTC in its image, unless the text starts with <Mono>CRON_TZ=&lt;zone&gt;</Mono>. A schedule does not run
        when it is created: its first run is the next time it names.
      </Box>
    </Box>
  );
}
