/*
 * Schedules: the week clock on the band, the protection plans, then every
 * schedule with its time in words, next and last runs, missed runs, state,
 * how long its backups are kept, where they go and the last result.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { useNow, usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { browserZone } from '../../model/cronBuilder';
import { dateTime, relative, spanWords } from '../../model/format';
import { backupPhase, schedulePhase } from '../../model/phase';
import { backupsOf, scheduleRuns, scheduleTtl } from '../../model/runs';
import { PLAN_LABEL, plansOf, whenWords } from '../../model/scheduleSpec';
import { Schedule } from '../../model/types';
import { METHOD_WORDS, methodOf } from '../../model/volumes';
import { buildWeekClock } from '../../model/weekClock';
import { ListProblem } from '../../shell/Gate';
import { Column, DataTable } from '../../ui/DataTable';
import { Empty, LinkAction, Mono, Page, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { bandButton } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { manageReason, newPlanHref, newScheduleHref, planHref, scheduleLink } from './actions';
import { WeekClockBand } from './WeekClock';

interface Row {
  s: Schedule;
  name: string;
  plan?: string;
  when: string;
  next: number | null;
  due: number | null;
  last: ReturnType<typeof backupsOf>[number] | undefined;
  missed: number;
  ttl: number;
  location: string;
  method: string;
}

export function ScheduleList() {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(30_000);
  const history = useHistory();
  const places = usePlaces();
  const zone = React.useMemo(browserZone, []);
  const clock = React.useMemo(
    () => buildWeekClock({ schedules: v.schedules.items, backups: v.backups.items, now, zone, defaultTtlMs: v.server.defaults.backupTTLms }),
    [v.schedules.items, v.backups.items, now, zone, v.server.defaults.backupTTLms]
  );
  const rows: Row[] = React.useMemo(
    () =>
      v.schedules.items.map(s => {
        const ttl = scheduleTtl(s, v.server.defaults.backupTTLms);
        const r = scheduleRuns(s, v.backups.items, { from: now - 7 * 86_400_000, now, until: now + 30 * 86_400_000, ttlMs: ttl });
        const mine = backupsOf(s, v.backups.items);
        return {
          s,
          name: s.metadata.name,
          plan: s.metadata.labels?.[PLAN_LABEL],
          when: whenWords(s),
          next: r.next[0] ?? null,
          due: r.due,
          last: mine[mine.length - 1],
          missed: r.missed.length,
          ttl,
          location: s.spec?.template?.storageLocation ?? v.defaultLocation?.metadata.name ?? '',
          method: METHOD_WORDS[methodOf(s.spec?.template, v.server.defaults)],
        };
      }),
    [v.schedules.items, v.backups.items, v.server.defaults, v.defaultLocation, now]
  );
  const plans = plansOf(v.schedules.items);
  const reason = manageReason(v);

  const columns: Column<Row>[] = [
    {
      id: 'name',
      header: 'Schedule',
      sort: r => r.name,
      cell: r => (
        <Box sx={{ minWidth: 0 }}>
          <Mono>{r.name}</Mono>
          {r.plan && (
            <Box component="span" sx={{ color: t.muted, fontSize: t.type.small, ml: 1 }}>
              plan {r.plan}
            </Box>
          )}
        </Box>
      ),
      width: 280,
    },
    { id: 'when', header: 'When', sort: r => r.when, cell: r => <span title={r.s.spec?.schedule}>{r.when}</span>, width: 260 },
    {
      id: 'state',
      header: 'State',
      sort: r => schedulePhase(r.s).word,
      cell: r => {
        const p = schedulePhase(r.s);
        return <StateLabel tone={p.tone} title={(r.s.status?.validationErrors ?? []).join(' ') || undefined}>{p.word}</StateLabel>;
      },
    },
    {
      id: 'next',
      header: 'Next run',
      sort: r => r.next ?? Infinity,
      cell: r =>
        r.s.spec?.paused ? (
          <Box component="span" sx={{ color: t.muted }}>paused</Box>
        ) : r.next !== null ? (
          <span title={dateTime(r.next, now)}>{relative(r.next, now)}</span>
        ) : r.due !== null && r.due <= now && r.s.status?.phase === 'Enabled' ? (
          <StateLabel tone="move">due now</StateLabel>
        ) : (
          '—'
        ),
    },
    {
      id: 'last',
      header: 'Last backup',
      sort: r => r.last?.metadata.creationTimestamp ?? '',
      cell: r => {
        if (!r.last) return <Box component="span" sx={{ color: t.muted }}>none yet</Box>;
        const p = backupPhase(r.last);
        const at = Date.parse(r.last.status?.startTimestamp ?? r.last.metadata.creationTimestamp ?? '');
        return (
          <StateLabel tone={p.tone} title={`${r.last.metadata.name}: ${p.word}`}>
            {p.word}, {isNaN(at) ? '' : relative(at, now)}
          </StateLabel>
        );
      },
      minWidth: 700,
    },
    {
      id: 'missed',
      header: 'Missed (7 days)',
      sort: r => r.missed,
      cell: r => (r.missed ? <StateLabel tone="err">{r.missed}</StateLabel> : <Box component="span" sx={{ color: t.muted }}>0</Box>),
      align: 'right',
      minWidth: 900,
    },
    { id: 'ttl', header: 'Keeps each', sort: r => r.ttl, cell: r => spanWords(r.ttl), minWidth: 1000 },
    {
      id: 'location',
      header: 'Location',
      sort: r => r.location,
      cell: r => {
        const p = places.get(r.location);
        const where = p?.where ?? 'unknown';
        return (
          <StateLabel tone={WHERE_TONE[where]} title={p ? `${r.location}: ${p.reason}` : undefined}>
            <Mono>{r.location || '—'}</Mono>
            <Box component="span" sx={{ color: t.muted }}>
              {' '}
              {where === 'inside' ? 'inside' : where === 'outside' ? 'outside' : ''}
            </Box>
          </StateLabel>
        );
      },
      minWidth: 1180,
    },
    { id: 'method', header: 'Volumes', sort: r => r.method, cell: r => r.method, minWidth: 1320 },
  ];

  return (
    <Page
      title="Schedules"
      subtitle="A schedule backs up what you choose at the times you choose, and keeps each backup for as long as you say. A protection plan is one or two schedules made together from a preset."
    >
      <ListProblem list={v.schedules} what="schedules" />
      {v.schedules.loaded && (
        <WeekClockBand
          clock={clock}
          actions={
            <>
              <LinkAction
                to={newPlanHref()}
                variant="contained"
                icon="mdi:calendar-clock"
                reason={reason}
                sx={{ background: t.vaultText, color: t.vault, '&:hover': { background: '#FFFFFF' }, '&:focus-visible': { outline: `2px solid ${t.vaultText}`, outlineOffset: 2 } }}
              >
                New protection plan
              </LinkAction>
              <LinkAction to={newScheduleHref()} reason={reason} sx={bandButton(t)}>
                New schedule
              </LinkAction>
            </>
          }
        />
      )}
      {plans.size > 0 && (
        <Panel title="Protection plans" dense>
          {[...plans.entries()].map(([plan, list], i) => (
            <Box key={plan} sx={{ px: 2, py: 1.25, borderTop: i ? `1px solid ${t.rule}` : 'none', display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'baseline' }}>
              <RLink to={planHref(plan)}>
                <Mono>{plan}</Mono>
              </RLink>
              <Box sx={{ flex: 1, minWidth: 240, fontSize: t.type.body, color: t.muted }}>
                {list.map(s => `${s.metadata.name}: ${whenWords(s)}, kept ${spanWords(scheduleTtl(s, v.server.defaults.backupTTLms))}${s.spec?.paused ? ', paused' : ''}`).join('; ')}
              </Box>
            </Box>
          ))}
        </Panel>
      )}
      <Panel dense title="Every schedule">
        <DataTable
          label="Schedules"
          rows={rows}
          columns={columns}
          rowKey={r => r.name}
          initialSort={{ id: 'name', dir: 'asc' }}
          onOpen={r => history.push(scheduleLink(r.name))}
          empty={
            v.schedules.loaded ? (
              <Empty
                icon="mdi:calendar-clock"
                title="No schedule yet"
                action={
                  !reason ? (
                    <LinkAction to={newPlanHref()} variant="contained">
                      New protection plan
                    </LinkAction>
                  ) : undefined
                }
              >
                Nothing is backed up on its own. A protection plan sets up the schedules for you, from a preset that says what it protects against.
              </Empty>
            ) : null
          }
        />
      </Panel>
    </Page>
  );
}
