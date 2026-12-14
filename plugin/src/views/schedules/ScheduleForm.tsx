/*
 * Create or edit a schedule: its name, when it runs (the cron builder),
 * whether it starts paused, whether to skip a run that is due at once,
 * whether its backups are owned by it, and the full Backup form for its
 * template (src/views/backups/BackupForm.tsx with prefix spec.template),
 * then the YAML. Saving shows the change and what it does: a time whose
 * run is already past makes Velero back up at once, and the form says so.
 */

import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import React from 'react';
import { useVelero } from '../../api/velero';
import { prune, setAt, specProblems } from '../../model/backupSpec';
import { dateTime, parseGoDuration, relative, spanWords, toGoDuration } from '../../model/format';
import { dueEffect, newSchedule, PLAN_LABEL, scheduleProblems, skipsImmediately, whenWords } from '../../model/scheduleSpec';
import { scopeWords } from '../../model/scope';
import { Schedule } from '../../model/types';
import { METHOD_WORDS, methodOf } from '../../model/volumes';
import { hrefFor, useNav } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DetailsSwitch, Field, FormSection, TextInput, TriState, YamlInput } from '../../ui/form';
import { Action, Empty, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { BackupForm, hasHooks } from '../backups/BackupForm';
import { manageReason, newPlanHref, scheduleLink } from './actions';
import { CronInput } from './CronInput';

export function ScheduleForm({ name }: { name?: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const live = name ? v.schedules.items.find(s => s.metadata.name === name) ?? null : null;
  const [draft, setDraft] = React.useState<Schedule | null>(() =>
    name
      ? live
        ? (JSON.parse(JSON.stringify(live)) as Schedule)
        : null
      : newSchedule({ name: '', namespace: v.ns, schedule: '0 2 * * *', ttl: toGoDuration(v.server.defaults.backupTTLms), storageLocation: v.defaultLocation?.metadata.name })
  );
  React.useEffect(() => {
    if (name && !draft && live) setDraft(JSON.parse(JSON.stringify(live)));
  }, [name, draft, live]);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  if (name && !live) {
    if (!v.schedules.loaded || !draft) return <Page>{null}</Page>;
  }
  if (!draft) return <Page>{null}</Page>;
  const editing = !!name;
  const now = Date.now();
  const taken = editing ? [] : v.schedules.items.map(s => s.metadata.name);
  const own = scheduleProblems(draft, taken);
  const tpl = specProblems(draft.spec?.template, { locations: v.locations.items, snapshotLocations: v.snapshotLocations.items.map(l => l.metadata.name) });
  const problems = [...own, ...tpl.map(p => ({ field: `spec.template.${p.field}`, text: p.text }))];
  const effect = editing && live && draft.spec?.schedule !== live.spec?.schedule && !draft.spec?.paused ? dueEffect(live, draft.spec?.schedule, now) : null;
  const resumeEffect = editing && live?.spec?.paused && !draft.spec?.paused ? dueEffect(live, draft.spec?.schedule, now) : null;
  // Unset, the server's --schedule-skip-immediately decides.
  const skips = skipsImmediately(draft, v.server.defaults.scheduleSkipImmediately);
  const atOnce = (effect?.runsNow || resumeEffect?.runsNow) && !skips;
  const set = (path: string, x: unknown) => setDraft(setAt(draft, path, x));
  const hooksBlocked = hasHooks(draft.spec?.template?.hooks) && v.permissions.useHooks === false && JSON.stringify(draft.spec?.template?.hooks) !== JSON.stringify(live?.spec?.template?.hooks);

  const save = () => {
    const obj = prune({ ...draft, metadata: { ...draft.metadata, namespace: v.ns } }) as Schedule;
    const m = methodOf(obj.spec?.template, v.server.defaults);
    const ttl = parseGoDuration(obj.spec?.template?.ttl) ?? v.server.defaults.backupTTLms;
    const consequences: React.ReactNode[] = [
      `It backs up ${scopeWords(obj.spec?.template)} ${whenWords(obj)}, to ${obj.spec?.template?.storageLocation ?? 'the default location'}; volumes: ${METHOD_WORDS[m].toLowerCase()}.`,
      `Each backup is kept ${spanWords(ttl)}, then deleted with its data.`,
    ];
    if (obj.spec?.paused) consequences.push('It starts paused: no backup until you resume it.');
    else if (atOnce) consequences.push('Velero backs up at once (within a minute): by this time a run is already due since its last backup.');
    else if (!editing) consequences.push('It does not run now: its first backup is at the next time it names.');
    if (obj.spec?.skipImmediately) consequences.push('skipImmediately: Velero skips the run that is due at once, then sets it back to false.');
    if (obj.spec?.useOwnerReferencesInBackup) consequences.push('Its backups are owned by it: deleting the schedule deletes their Backup objects (Velero lists them again from the location at its next sync).');
    previewChange({
      title: editing ? `Change schedule ${obj.metadata.name}` : `Create schedule ${obj.metadata.name}`,
      op: editing ? 'update' : 'create',
      before: editing ? live : undefined,
      after: obj,
      action: editing ? 'Save' : 'Create schedule',
      consequences,
      // A paused schedule is never looked at by Velero (no phase): wait for it to exist instead.
      until: obj.spec?.paused ? { type: 'exists', kind: 'Schedule', namespace: v.ns, name: obj.metadata.name } : { type: 'phase', kind: 'Schedule', namespace: v.ns, name: obj.metadata.name, done: ['Enabled'], failed: ['FailedValidation'], missingMs: 60_000 },
      onDone: () => {
        nav.go('schedules', obj.metadata.name, ['new', 'plan'].includes(obj.metadata.name) ? 'runs' : undefined);
      },
    });
  };
  const reason = manageReason(v) ?? (problems.length ? 'Fix the problems first' : hooksBlocked ? 'It has hooks, which your role cannot set (cellar-admin)' : null);

  return (
    <Page
      title={editing ? `Edit schedule ${name}` : 'New schedule'}
      subtitle="When it runs and what each backup does: every Schedule field, in plain words. Turn on Kubernetes details for Velero's names."
    >
      {!editing && (
        <Notice tone="idle" title="New to schedules?" action={<LinkAction to={newPlanHref()}>New protection plan</LinkAction>}>
          A protection plan makes the schedules for you from a preset that says what it protects against, where the copies live and how long.
        </Notice>
      )}
      {live?.metadata.labels?.[PLAN_LABEL] && (
        <Notice tone="idle" title={`Part of the protection plan ${live.metadata.labels[PLAN_LABEL]}`}>
          Changes here apply to this schedule only; the plan page edits its schedules together.
        </Notice>
      )}
      <Panel dense title={editing ? <Mono>{name}</Mono> : 'Schedule'} actions={<DetailsSwitch />}>
        <Box sx={{ px: 2, pt: 1 }}>
          {!editing && (
            <Field label="Name" field="metadata.name" problem={own.find(p => p.field === 'metadata.name')?.text}>
              <TextInput value={draft.metadata.name} onChange={x => setDraft({ ...draft, metadata: { ...draft.metadata, name: (x ?? '').trim() } })} mono width={420} placeholder="nightly-shop" />
            </Field>
          )}
        </Box>
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="yaml" label="YAML" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'yaml' ? (
            <Box sx={{ pt: 2 }}>
              <YamlInput label="The Schedule as YAML" rows={26} value={draft} onChange={x => x && typeof x === 'object' && (x as Schedule).metadata && setDraft(x as Schedule)} />
            </Box>
          ) : (
            <>
              <FormSection title="When">
                <Field label="Runs" field="spec.schedule" id="sf-cron-raw" problem={own.find(p => p.field === 'spec.schedule')?.text}>
                  <CronInput id="sf-cron" value={draft.spec?.schedule} onChange={x => set('spec.schedule', x)} />
                </Field>
                <Field
                  label="Paused"
                  field="spec.paused"
                  help="A paused schedule starts no backup. Velero does not record when it was paused: the runs it skips show as missed."
                >
                  <FormControlLabel control={<Switch checked={!!draft.spec?.paused} onChange={e => set('spec.paused', e.target.checked || undefined)} />} label={draft.spec?.paused ? 'Paused' : 'Running'} />
                </Field>
                <Field
                  label="Skip a run due at once"
                  field="spec.skipImmediately"
                  help="When resumed, or when its time changes, a run already due since the last backup starts at once. Skip it to start at the next time instead; Velero sets this back to false once used."
                >
                  <TriState
                    value={draft.spec?.skipImmediately}
                    onChange={x => set('spec.skipImmediately', x)}
                    defaultWords={`The server's default (${v.server.defaults.scheduleSkipImmediately ? 'skip' : 'do not skip'})`}
                    yes="Skip it"
                    no="Do not skip"
                  />
                </Field>
                {(effect || resumeEffect) && (
                  <Box sx={{ pl: { md: '256px' }, pb: 1 }}>
                    {atOnce ? (
                      <Notice tone="warn" title="Velero backs up at once" action={<Action onClick={() => set('spec.skipImmediately', true)}>Skip that run</Action>}>
                        By this time a run is due since {(effect ?? resumeEffect)?.dueSince ? dateTime((effect ?? resumeEffect)!.dueSince!, now) : 'its last backup'}: Velero starts it within a minute of saving.
                      </Notice>
                    ) : (
                      (effect ?? resumeEffect)?.next && (
                        <Box sx={{ fontSize: t.type.small, color: t.muted }}>
                          Next run after saving: {dateTime((skips ? (effect ?? resumeEffect)?.nextIfSkipped : (effect ?? resumeEffect)?.next) ?? now, now)} (
                          {relative((skips ? (effect ?? resumeEffect)?.nextIfSkipped : (effect ?? resumeEffect)?.next) ?? now, now)}).
                        </Box>
                      )
                    )}
                  </Box>
                )}
                <Field
                  label="Its backups belong to it"
                  field="spec.useOwnerReferencesInBackup"
                  help="On: each backup carries the schedule as its owner, so deleting the schedule makes Kubernetes delete their Backup objects. Their files stay in the location, and Velero lists them again at its next sync, no longer owned: the data is not deleted. Off: deleting the schedule leaves its backups as they are, each kept until its time."
                >
                  <FormControlLabel
                    control={<Switch checked={!!draft.spec?.useOwnerReferencesInBackup} onChange={e => set('spec.useOwnerReferencesInBackup', e.target.checked)} />}
                    label={draft.spec?.useOwnerReferencesInBackup ? 'Deleted with the schedule' : 'Kept when the schedule is deleted'}
                  />
                </Field>
              </FormSection>
              <Box sx={{ mt: 2, fontSize: t.type.body, color: t.muted }}>What each backup does: the backup form, as each run fills it.</Box>
              <BackupForm value={draft} onChange={o => setDraft(o as Schedule)} prefix="spec.template" />
              <FormSection title="This schedule's labels">
                <Field label="Labels" field="metadata.labels" help="Backups take these too when the template names no labels of its own (Velero's rule).">
                  <YamlInput label="Labels of the schedule" rows={2} value={draft.metadata.labels} onChange={x => setDraft({ ...draft, metadata: { ...draft.metadata, labels: (x as Record<string, string>) ?? undefined } })} />
                </Field>
              </FormSection>
            </>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, px: 2, py: 1.5 }}>
          {problems.length > 0 && (
            <Box sx={{ flex: '1 1 300px', fontSize: t.type.small }}>
              {problems.map(p => (
                <Box key={p.field + p.text}>
                  <StateLabel tone="err">{p.text}</StateLabel>
                </Box>
              ))}
            </Box>
          )}
          <Box sx={{ flex: 1 }} />
          <LinkAction to={editing ? scheduleLink(name!) : hrefSchedules()} variant="text">
            Cancel
          </LinkAction>
          <Action variant="contained" icon="mdi:calendar-clock" onClick={save} reason={reason}>
            {editing ? 'Save' : 'Create schedule'}
          </Action>
        </Box>
      </Panel>
    </Page>
  );
}

const hrefSchedules = () => hrefFor('schedules');

export function ScheduleMissing({ name }: { name: string }) {
  return (
    <Page>
      <Empty icon="mdi:calendar-remove-outline" title={`No schedule ${name}`} action={<LinkAction to={hrefSchedules()}>All schedules</LinkAction>}>
        It may have been deleted, or it is in another namespace.
      </Empty>
    </Page>
  );
}
