/*
 * A schedule's page. The band: its state and time in words, the next run,
 * and its row of the rack (its backups on a real time axis, missed runs,
 * next runs) with Back up now, Pause or Resume, Edit and Delete. Below:
 * its backups, what each backup does (the template in words), its
 * settings, and its YAML.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import yaml from 'js-yaml';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { saveFile } from '../../api/artifacts';
import { useNow, usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { parseCron, typicalGap } from '../../model/cron';
import { WHERE_WORDS } from '../../model/durability';
import { count, dateTime, relative, spanShort, spanWords } from '../../model/format';
import { backupPhase, schedulePhase } from '../../model/phase';
import { buildRack, RackWindow } from '../../model/rack';
import { backupsOf, backupTime, scheduleRuns, scheduleTtl } from '../../model/runs';
import { dueEffect, PLAN_LABEL, whenWords } from '../../model/scheduleSpec';
import { scopeWords } from '../../model/scope';
import { Backup, Schedule } from '../../model/types';
import { METHOD_WORDS, methodOf } from '../../model/volumes';
import { backupHref, hrefFor, locationHref, newBackupHref } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Band, Empty, KV, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { Glyph, StateLabel } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { BandToggle, RackView } from '../../ui/Rack';
import { RESTORE_REASON } from '../../ui/reasons';
import { bandButton, STATE } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { backUpNowReason, deleteSchedule, manageReason, pauseSchedule, planHref, resumeSchedule, scheduleLink } from './actions';
import { ScheduleMissing } from './ScheduleForm';

function ScheduleBand({ s, now }: { s: Schedule; now: number }) {
  const t = useTokens();
  const v = useVelero();
  const history = useHistory();
  const [win, setWin] = React.useState<RackWindow>(() => {
    const p = parseCron(s.spec?.schedule);
    return p.ok && typicalGap(p.cron, now) <= 3_600_000 ? '24h' : '7d';
  });
  const ttl = scheduleTtl(s, v.server.defaults.backupTTLms);
  const rack = React.useMemo(
    () =>
      buildRack({
        backups: backupsOf(s, v.backups.items),
        schedules: [s],
        namespaces: [],
        locations: v.locations.items,
        now,
        window: win,
        group: 'schedule',
        defaultTtlMs: v.server.defaults.backupTTLms,
        veleroNamespace: v.ns,
      }),
    [s, v.backups.items, v.locations.items, now, win, v.server.defaults.backupTTLms, v.ns]
  );
  const row = rack.rows.filter(r => r.kind === 'schedule');
  const runs = scheduleRuns(s, v.backups.items, { from: now - 7 * 86_400_000, now, until: now + 30 * 86_400_000, ttlMs: ttl });
  const phase = schedulePhase(s);
  const name = s.metadata.name;
  const reason = manageReason(v);
  const due = s.spec?.paused ? dueEffect(s, s.spec?.schedule, now) : null;
  const last = backupsOf(s, v.backups.items).pop();
  // Velero restores a schedule's newest Completed backup (mostRecentCompletedBackup): a partly failed one does not count.
  const restoreFrom = [...backupsOf(s, v.backups.items)].reverse().find(b => b.status?.phase === 'Completed' && !b.metadata.deletionTimestamp);
  const headline = s.status?.phase === 'FailedValidation' ? 'Velero refuses it: no backup runs.' : s.spec?.paused ? 'Paused: no backup runs until you resume it.' : runs.missed.length ? `Missed ${count(runs.missed.length, 'run')} in the last 7 days.` : 'Runs as planned.';
  return (
    <Band label={`Schedule ${name}`}>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 260 }}>
          <Typography component="h1" sx={{ fontFamily: t.font.mono, fontSize: t.type.section, color: t.vaultMuted, overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mt: 0.5 }}>
            <Glyph tone={runs.missed.length && phase.tone === 'ok' ? 'err' : phase.tone} size={14} />
            <Typography component="p" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.3 }}>
              {headline}
            </Typography>
          </Box>
          <Typography sx={{ color: t.vaultMuted, fontSize: t.type.body, mt: 0.75, maxWidth: '75ch' }}>
            Runs {whenWords(s)}.{' '}
            {s.spec?.paused
              ? due?.runsNow
                ? `A run passed while paused: resuming backs up at once unless you skip it.`
                : ''
              : runs.next[0]
              ? `Next run ${dateTime(runs.next[0], now)} (${relative(runs.next[0], now)}).`
              : runs.due !== null && runs.due <= now && s.status?.phase === 'Enabled'
              ? 'A run is due now.'
              : ''}{' '}
            {last ? `Last backup ${relative(backupTime(last), now)}: ${backupPhase(last).word.toLowerCase()}.` : 'No backup yet.'}
          </Typography>
          {(s.status?.validationErrors ?? []).length > 0 && <Box sx={{ mt: 1, fontSize: t.type.body, color: '#F3A6AD', maxWidth: '75ch' }}>{s.status!.validationErrors!.join(' ')}</Box>}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <LinkAction
            to={newBackupHref({ schedule: name })}
            variant="contained"
            icon="mdi:archive-arrow-down-outline"
            reason={backUpNowReason(v, s)}
            sx={{ background: t.vaultText, color: t.vault, '&:hover': { background: '#FFFFFF' }, '&.Mui-disabled': { background: `${t.vaultText}33`, color: `${t.vaultText}99` } }}
          >
            Back up now
          </LinkAction>
          <LinkAction to={hrefFor('restores', 'new', undefined, undefined, { schedule: name })} icon="mdi:backup-restore" reason={!restoreFrom ? 'It has no completed backup yet (Velero takes the newest Completed one)' : v.permissions.createRestore === false ? RESTORE_REASON : null} sx={bandButton(t)}>
            Restore the latest…
          </LinkAction>
          {s.spec?.paused ? (
            <Action icon="mdi:play" onClick={() => resumeSchedule(v, s)} reason={reason} sx={bandButton(t)}>
              Resume
            </Action>
          ) : (
            <Action icon="mdi:pause" onClick={() => pauseSchedule(v, s)} reason={reason} sx={bandButton(t)}>
              Pause
            </Action>
          )}
          <LinkAction to={scheduleLink(name, 'edit')} icon="mdi:pencil-outline" reason={reason} sx={bandButton(t)}>
            Edit
          </LinkAction>
          <Tooltip title={reason ?? ''}>
            <span>
              <Button
                size="small"
                variant="outlined"
                disabled={!!reason}
                startIcon={<Icon icon="mdi:delete-outline" width={17} />}
                onClick={() => deleteSchedule(v, s, () => history.push(hrefFor('schedules')))}
                sx={{ textTransform: 'none', fontWeight: 600, ...bandButton(t), '&:hover': { borderColor: STATE.err, background: 'rgba(211,66,79,0.12)' } }}
              >
                Delete
              </Button>
            </span>
          </Tooltip>
        </Box>
      </Box>
      <Box sx={{ mt: 2.5 }}>
        <RackView
          rack={{ ...rack, rows: row }}
          label={`Recovery points of ${name}`}
          onOpen={b => history.push(backupHref(b))}
          controls={
            <BandToggle<RackWindow>
              label="Time window"
              value={win}
              onChange={setWin}
              options={[
                { value: '24h', label: '24 hours' },
                { value: '7d', label: '7 days' },
                { value: '30d', label: '30 days' },
              ]}
            />
          }
        />
      </Box>
    </Band>
  );
}

function TemplatePanel({ s }: { s: Schedule }) {
  const t = useTokens();
  const v = useVelero();
  const places = usePlaces();
  const tpl = s.spec?.template ?? {};
  const loc = tpl.storageLocation ?? v.defaultLocation?.metadata.name ?? '';
  const place = places.get(loc);
  const m = methodOf(tpl, v.server.defaults);
  const hooks = tpl.hooks?.resources ?? [];
  return (
    <Panel title="What each backup does">
      <KV
        rows={[
          ['Protects', scopeWords(tpl)],
          ['Volumes', `${METHOD_WORDS[m]}${m === 'snapshot' ? ': the data stays in this cluster’s storage' : ''}`],
          [
            'Goes to',
            loc ? (
              <Box key="l" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <RLink to={locationHref(loc)}>
                  <Mono>{loc}</Mono>
                </RLink>
                {!tpl.storageLocation && <Box component="span" sx={{ color: t.muted }}>(the default)</Box>}
                <StateLabel tone={WHERE_TONE[place?.where ?? 'unknown']} title={place?.reason}>
                  {WHERE_WORDS[place?.where ?? 'unknown']}
                </StateLabel>
              </Box>
            ) : (
              'the default location: none is set'
            ),
          ],
          ['Keeps each', spanWords(scheduleTtl(s, v.server.defaults.backupTTLms)) + (tpl.ttl ? '' : " (the server's default)")],
          ['Hooks', hooks.length ? `${hooks.length} ${hooks.length === 1 ? 'rule' : 'rules'}: ${hooks.map(h => h.name).join(', ')}` : 'none in the spec'],
          tpl.resourcePolicy ? ['Volume policy', <Mono key="p">{tpl.resourcePolicy.name}</Mono>] : null,
          tpl.labelSelector || tpl.orLabelSelectors?.length ? ['Objects', 'chosen by labels (see YAML)'] : null,
        ]}
      />
    </Panel>
  );
}

function SettingsPanel({ s, now }: { s: Schedule; now: number }) {
  const plan = s.metadata.labels?.[PLAN_LABEL];
  return (
    <Panel title="Settings">
      <KV
        rows={[
          ['State', <StateLabel key="s" tone={schedulePhase(s).tone}>{schedulePhase(s).word}</StateLabel>],
          ['As Velero reads it', <Mono key="c">{s.spec?.schedule ?? '—'}</Mono>],
          ['Its backups', s.spec?.useOwnerReferencesInBackup ? 'belong to it: deleted with the schedule' : 'stay when the schedule is deleted'],
          ['Skip a run due at once', s.spec?.skipImmediately === true ? 'yes, at the next look' : s.spec?.skipImmediately === false ? 'no' : "the server's default"],
          s.status?.lastSkipped ? ['Last skipped', dateTime(Date.parse(s.status.lastSkipped), now)] : null,
          plan ? ['Protection plan', <RLink key="p" to={planHref(plan)}><Mono>{plan}</Mono></RLink>] : null,
          ['Created', s.metadata.creationTimestamp ? dateTime(Date.parse(s.metadata.creationTimestamp), now) : '—'],
        ]}
      />
    </Panel>
  );
}

function BackupsPanel({ s, now }: { s: Schedule; now: number }) {
  const t = useTokens();
  const v = useVelero();
  const history = useHistory();
  const rows = backupsOf(s, v.backups.items);
  const cols: Column<Backup>[] = [
    { id: 'name', header: 'Backup', sort: b => b.metadata.name, cell: b => <Mono>{b.metadata.name}</Mono>, width: 320 },
    { id: 'result', header: 'Result', sort: b => backupPhase(b).word, cell: b => <StateLabel tone={backupPhase(b).tone}>{backupPhase(b).word}</StateLabel> },
    { id: 'at', header: 'Taken', sort: b => backupTime(b), cell: b => <span title={dateTime(backupTime(b), now)}>{relative(backupTime(b), now)}</span> },
    {
      id: 'took',
      header: 'Took',
      sort: b => (Date.parse(b.status?.completionTimestamp ?? '') || 0) - backupTime(b),
      cell: b => (b.status?.completionTimestamp ? spanShort(Date.parse(b.status.completionTimestamp) - backupTime(b)) : '—'),
      align: 'right',
      minWidth: 640,
    },
    {
      id: 'exp',
      header: 'Kept until',
      sort: b => b.status?.expiration ?? '',
      cell: b => (b.status?.expiration ? <span title={dateTime(Date.parse(b.status.expiration), now)}>{Date.parse(b.status.expiration) < now ? 'expired' : relative(Date.parse(b.status.expiration), now)}</span> : '—'),
      minWidth: 820,
    },
  ];
  return (
    <Panel title={`Its backups (${rows.length})`} dense>
      <DataTable
        label="Backups of this schedule"
        rows={rows}
        columns={cols}
        rowKey={b => b.metadata.name}
        initialSort={{ id: 'at', dir: 'desc' }}
        onOpen={b => history.push(backupHref(b.metadata.name))}
        pageSize={50}
        empty={<Empty icon="mdi:archive-outline" title="No backup yet">{s.spec?.paused ? 'It is paused.' : 'Its first backup is at its next run.'}</Empty>}
      />
      <Box sx={{ px: 2, py: 1, fontSize: t.type.small, color: t.muted }}>
        Backups a schedule makes carry the label <Mono>velero.io/schedule-name</Mono>; Back up now from here makes one too.
      </Box>
    </Panel>
  );
}

function YamlPanel({ s }: { s: Schedule }) {
  const t = useTokens();
  const text = React.useMemo(() => {
    const c = JSON.parse(JSON.stringify(s));
    if (c.metadata) delete c.metadata.managedFields;
    return yaml.dump(c, { noRefs: true, lineWidth: 120 });
  }, [s]);
  return (
    <Panel
      title="The Schedule object"
      dense
      actions={
        <>
          <Action icon="mdi:content-copy" onClick={() => navigator.clipboard?.writeText(text)}>
            Copy
          </Action>
          <Action icon="mdi:tray-arrow-down" onClick={() => saveFile(`${s.metadata.name}.yaml`, text, 'application/yaml')}>
            Save
          </Action>
        </>
      }
    >
      <Box component="pre" tabIndex={0} aria-label="Schedule YAML" sx={{ m: 0, p: 2, overflow: 'auto', maxHeight: '60vh', fontFamily: t.font.mono, fontSize: t.type.small, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
        {text}
      </Box>
    </Panel>
  );
}

export function SchedulePage({ name }: { name: string }) {
  const v = useVelero();
  const now = useNow(30_000);
  const s = v.schedules.items.find(x => x.metadata.name === name);
  if (!s) return v.schedules.loaded ? <ScheduleMissing name={name} /> : <Page>{null}</Page>;
  return (
    <Page>
      <ScheduleBand s={s} now={now} />
      {s.spec?.paused && (
        <Notice tone="idle" title="Paused">
          Velero does not record when it was paused: the runs it skipped show as missed on the rack.
        </Notice>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(320px, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <BackupsPanel s={s} now={now} />
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <TemplatePanel s={s} />
          <SettingsPanel s={s} now={now} />
        </Box>
      </Box>
      <YamlPanel s={s} />
    </Page>
  );
}
