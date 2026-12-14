/*
 * Protection plans (src/model/plans.ts): a new plan from a preset, and a
 * plan's page, where its schedules are edited, paused and deleted as a
 * unit. Each preset says what it protects, where the copies live, for how
 * long, how fast a restore is and how much work can be lost; the plan's
 * schedules stay plain Schedules.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useNow, usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { What } from '../../model/backupSpec';
import { parseCron } from '../../model/cron';
import { browserZone } from '../../model/cronBuilder';
import { WHERE_MEANING, WHERE_WORDS } from '../../model/durability';
import { parseGoDuration, spanWords, toGoDuration } from '../../model/format';
import { nameProblem } from '../../model/names';
import { locationPhase } from '../../model/phase';
import { draftOf, PLAN_PRESETS, PlanDraft, planSchedules, PlanTier, tierFacts, updatedSchedule } from '../../model/plans';
import { plansOf, whenWords } from '../../model/scheduleSpec';
import { scopeWords } from '../../model/scope';
import { Method, METHOD_WORDS } from '../../model/volumes';
import { buildWeekClock } from '../../model/weekClock';
import { hrefFor, useNav } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DurationInput, Field, KeyValueInput, ListInput, RadioRows, TextInput } from '../../ui/form';
import { Action, Empty, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { Glyph, StateLabel } from '../../ui/Mark';
import { bandButton } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { TTL_PRESETS } from '../backups/BackupForm';
import { deletePlan, manageReason, newScheduleHref, pausePlan, scheduleLink } from './actions';
import { CronInput } from './CronInput';
import { WeekClockBand } from './WeekClock';

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  const t = useTokens();
  return (
    <Box component="section" aria-label={title} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '32px minmax(0, 1fr)' }, gap: 1.5 }}>
      <Box
        aria-hidden
        sx={{ display: { xs: 'none', md: 'flex' }, width: 28, height: 28, borderRadius: '50%', alignItems: 'center', justifyContent: 'center', border: `1.5px solid ${t.rule}`, fontWeight: 700, fontSize: t.type.small, color: t.muted }}
      >
        {n}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Box component="h2" sx={{ m: 0, mb: 1, fontSize: t.type.section, fontWeight: 600 }}>
          {title}
        </Box>
        {children}
      </Box>
    </Box>
  );
}

/** What a plan's tier gives, honestly: work lost, where the data is, restore speed, how long. */
function TierFactsView({ tier, location, outside }: { tier: PlanTier; location: string; outside: boolean | null }) {
  const t = useTokens();
  const f = tierFacts(tier, location, outside);
  const p = parseCron(tier.schedule);
  const tone = f.survives === true ? 'ok' : f.survives === false ? 'warn' : 'idle';
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '160px minmax(0, 1fr)' }, columnGap: 2, rowGap: 0.25, fontSize: t.type.small, py: 0.75 }}>
      <Box sx={{ fontWeight: 600, fontSize: t.type.body }}>{tier.title}</Box>
      <Box sx={{ fontSize: t.type.body }}>
        {p.ok ? whenWords({ metadata: { name: '' }, spec: { schedule: tier.schedule } }) : 'an invalid time'}, {METHOD_WORDS[tier.method].toLowerCase()}
      </Box>
      <Box sx={{ color: t.muted }}>Where</Box>
      <Box>
        <StateLabel tone={tone}>{f.survives === true ? 'Survives losing the cluster' : f.survives === false ? 'Lost with the cluster' : 'Cannot tell'}</StateLabel>{' '}
        <Box component="span" sx={{ color: t.muted }}>
          {f.where}.
        </Box>
      </Box>
      <Box sx={{ color: t.muted }}>A restore</Box>
      <Box>{f.restore}</Box>
      <Box sx={{ color: t.muted }}>Kept</Box>
      <Box>{f.kept}.</Box>
      <Box sx={{ color: t.muted }}>At worst</Box>
      <Box>{f.loss}.</Box>
    </Box>
  );
}

function TierEditor({ tier, onChange }: { tier: PlanTier; onChange: (t: PlanTier) => void }) {
  const t = useTokens();
  return (
    <Box sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, px: 1.5, py: 1, mt: 1 }}>
      <Box sx={{ fontWeight: 600, fontSize: t.type.body, mb: 0.5 }}>{tier.title}</Box>
      <Field label="Runs" field="spec.schedule">
        <CronInput value={tier.schedule} onChange={x => onChange({ ...tier, schedule: x })} />
      </Field>
      <Field label="Volumes" field="spec.template.snapshotMoveData">
        <TextField select size="small" value={tier.method} onChange={e => onChange({ ...tier, method: e.target.value as Method })} sx={{ minWidth: 260 }} inputProps={{ 'aria-label': 'Volumes' }}>
          {(['snapshot', 'snapshot-and-copy', 'file-copy', 'skip'] as Method[]).map(m => (
            <MenuItem key={m} value={m}>
              {METHOD_WORDS[m]}
            </MenuItem>
          ))}
        </TextField>
      </Field>
      <Field label="Keep each for" field="spec.template.ttl">
        <DurationInput value={toGoDuration(tier.ttlMs)} onChange={x => x && onChange({ ...tier, ttlMs: (parseGoDuration(x) ?? tier.ttlMs) })} presets={TTL_PRESETS} />
      </Field>
    </Box>
  );
}

function WhatInput({ what, onChange }: { what: What; onChange: (w: What) => void }) {
  const v = useVelero();
  const namespaces = v.namespaces.items.map(n => n.metadata.name).filter(n => n !== v.ns).sort();
  return (
    <RadioRows<What['kind']>
      name="plan-what"
      label="What to protect"
      value={what.kind}
      onChange={k => onChange(k === 'cluster' ? { kind: 'cluster' } : k === 'namespaces' ? { kind: 'namespaces', namespaces: [] } : { kind: 'labels', labels: {}, namespaces: [] })}
      choices={[
        {
          value: 'namespaces',
          title: 'Namespaces',
          text: 'Everything in the namespaces you choose: apps, their settings, their volumes.',
          extra: what.kind === 'namespaces' ? <ListInput id="plan-ns" value={what.namespaces} onChange={x => onChange({ kind: 'namespaces', namespaces: x ?? [] })} options={namespaces} placeholder="Choose namespaces" /> : undefined,
        },
        {
          value: 'labels',
          title: 'Apps by label',
          text: 'Only the objects with these labels, in every namespace or the ones you choose.',
          extra:
            what.kind === 'labels' ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <KeyValueInput value={what.labels} onChange={x => onChange({ ...what, labels: x ?? {} })} keyLabel="Label (app)" valueLabel="Value (shop)" />
                <ListInput value={what.namespaces} onChange={x => onChange({ ...what, namespaces: x ?? [] })} options={namespaces} placeholder="In every namespace" />
              </Box>
            ) : undefined,
        },
        { value: 'cluster', title: 'The whole cluster', text: "Every namespace and the cluster's own objects." },
      ]}
    />
  );
}

function LocationInput({ value, onChange }: { value: string; onChange: (x: string) => void }) {
  const v = useVelero();
  const places = usePlaces();
  if (!v.locations.items.length)
    return (
      <Notice tone="err" title="There is nowhere to keep backups" action={<LinkAction to={hrefFor('locations', 'new')}>Add storage location</LinkAction>}>
        Add a storage location first.
      </Notice>
    );
  return (
    <RadioRows<string>
      name="plan-location"
      label="Storage location"
      value={value}
      onChange={onChange}
      choices={[...v.locations.items]
        .sort((a, b) => Number(!!b.spec?.default) - Number(!!a.spec?.default) || a.metadata.name.localeCompare(b.metadata.name))
        .map(l => {
          const p = places.get(l.metadata.name);
          const ph = locationPhase(l);
          return {
            value: l.metadata.name,
            title: `${l.metadata.name}${l.spec?.default ? ' (default)' : ''}`,
            text: (
              <>
                {WHERE_WORDS[p?.where ?? 'unknown']}: {p?.where === 'unknown' ? p.reason : WHERE_MEANING[p?.where ?? 'unknown']}.
              </>
            ),
            reason: ph.tone === 'err' ? 'Unavailable: Velero refuses backups to it.' : l.spec?.accessMode === 'ReadOnly' ? 'Read-only: Velero writes no backup there.' : null,
          };
        })}
    />
  );
}

const whatOk = (w: What) => w.kind === 'cluster' || (w.kind === 'namespaces' ? w.namespaces.length > 0 : Object.keys(w.labels).length > 0);
const planName = (w: What) =>
  (w.kind === 'cluster' ? 'cluster' : w.kind === 'namespaces' ? w.namespaces.join('-') : Object.values(w.labels).join('-'))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'plan';

/** Name problems of a plan: a label value, and room for "-<tier>" in schedule names. */
function planNameProblem(name: string, taken: string[]): string | null {
  const bad = nameProblem(name, 50);
  if (bad) return bad;
  if (/\./.test(name)) return 'No dots: the plan name is a label value.';
  if (taken.includes(name)) return `A plan ${name} exists.`;
  return null;
}

export function NewPlan() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const places = usePlaces();
  const [preset, setPreset] = React.useState(PLAN_PRESETS[0].id);
  const [what, setWhat] = React.useState<What>({ kind: 'namespaces', namespaces: [] });
  const [location, setLocation] = React.useState(v.defaultLocation?.metadata.name ?? v.locations.items[0]?.metadata.name ?? '');
  const [name, setName] = React.useState<string | null>(null);
  const [tiers, setTiers] = React.useState<PlanTier[]>(PLAN_PRESETS[0].tiers);
  const [adjust, setAdjust] = React.useState(false);
  React.useEffect(() => {
    if (!location && v.locations.items.length) setLocation(v.defaultLocation?.metadata.name ?? v.locations.items[0].metadata.name);
  }, [location, v.locations.items, v.defaultLocation]);
  const p = places.get(location);
  const outside = p?.where === 'outside' ? true : p?.where === 'inside' ? false : null;
  const theName = name ?? planName(what);
  const existing = [...plansOf(v.schedules.items).keys()];
  const draft: PlanDraft = { name: theName, what, location, tiers };
  const made = planSchedules(draft, v.ns);
  const clash = made.find(s => v.schedules.items.some(x => x.metadata.name === s.metadata.name));
  const nameBad = planNameProblem(theName, existing) ?? (clash ? `A schedule ${clash.metadata.name} exists: choose another name.` : null);
  const badTier = tiers.find(x => !parseCron(x.schedule).ok);
  const reason = manageReason(v) ?? (!whatOk(what) ? 'Choose what to protect' : !location ? 'Choose a storage location' : nameBad ?? (badTier ? `${badTier.title}: the time is not valid` : null));
  const create = () => {
    const [main, ...rest] = [...made].reverse();
    previewChange({
      title: `Create protection plan ${theName}`,
      op: 'create',
      after: main,
      others: rest.reverse().map(s => ({ op: 'create' as const, after: s })),
      action: 'Create plan',
      consequences: [
        `It protects ${scopeWords(made[0].spec?.template)}.`,
        ...tiers.map(x => `${x.title}: ${whenWords({ metadata: { name: '' }, spec: { schedule: x.schedule } })}, ${METHOD_WORDS[x.method].toLowerCase()}, each kept ${spanWords(x.ttlMs)}.`),
        'Nothing runs now: each schedule backs up first at its next time. Back up now from a schedule for a first recovery point at once.',
      ],
      note: `Velero's server starts backups from each schedule at the times it names. They are labelled cellar.magesgate.com/plan: ${theName}.`,
      until: { type: 'phase', kind: 'Schedule', namespace: v.ns, name: main.metadata.name, done: ['Enabled'], failed: ['FailedValidation'], missingMs: 60_000 },
      onDone: () => {
        v.refresh();
        nav.go('schedules', 'plan', theName);
      },
    });
  };
  const chosen = PLAN_PRESETS.find(x => x.id === preset)!;
  return (
    <Page
      title="New protection plan"
      subtitle="Three questions: how to protect, what, and where. A plan is one or two schedules made together; you can change each of them later."
      actions={<LinkAction to={newScheduleHref()}>A single schedule, every setting</LinkAction>}
    >
      <Panel>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <Step n={1} title="How to protect it">
            <RadioRows<string>
              name="preset"
              label="Plan"
              value={preset}
              onChange={id => {
                setPreset(id);
                setTiers(PLAN_PRESETS.find(x => x.id === id)!.tiers);
              }}
              choices={PLAN_PRESETS.map(x => ({
                value: x.id,
                title: x.title,
                text: x.summary,
                extra: (
                  <Box sx={{ borderTop: `1px solid ${t.rule}` }}>
                    {(x.id === preset ? tiers : x.tiers).map(tier => (
                      <Box key={tier.suffix} sx={{ borderBottom: `1px solid ${t.rule}` }}>
                        <TierFactsView tier={tier} location={location} outside={outside} />
                      </Box>
                    ))}
                  </Box>
                ),
              }))}
            />
            <Box sx={{ mt: 1 }}>
              <Action icon={adjust ? 'mdi:chevron-up' : 'mdi:tune-variant'} onClick={() => setAdjust(!adjust)} aria-expanded={adjust}>
                {adjust ? 'Hide the times and how long' : 'Change the times and how long'}
              </Action>
              {adjust && tiers.map((tier, i) => <TierEditor key={tier.suffix} tier={tier} onChange={x => setTiers(tiers.map((y, j) => (j === i ? x : y)))} />)}
            </Box>
          </Step>
          <Step n={2} title="What to protect">
            <WhatInput what={what} onChange={setWhat} />
          </Step>
          <Step n={3} title="Where the copies go">
            <LocationInput value={location} onChange={setLocation} />
            {chosen.tiers.some(x => x.method === 'snapshot') && (
              <Box sx={{ mt: 1, fontSize: t.type.small, color: t.muted, maxWidth: '75ch' }}>
                Snapshot only keeps the volume data in this cluster&apos;s storage whatever the location: the location gets the objects only.
              </Box>
            )}
            {outside === false && tiers.some(x => x.method !== 'snapshot') && (
              <Notice tone="warn" sx={{ mt: 1 }}>
                {location} is inside this cluster: these copies protect from mistakes, not from losing the cluster. Add a location outside it for that.
              </Notice>
            )}
          </Step>
          <Step n={4} title="Name">
            <Field id="plan-name" label="Plan name" field="metadata.labels[cellar.magesgate.com/plan]" problem={nameBad} help={`Its schedules: ${made.map(s => s.metadata.name).join(', ')}.`}>
              <TextInput id="plan-name" value={theName} onChange={x => setName((x ?? '').trim().toLowerCase())} mono width={320} />
            </Field>
          </Step>
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, pt: 2 }}>
            <LinkAction to={hrefFor('schedules')} variant="text">
              Cancel
            </LinkAction>
            <Action variant="contained" icon="mdi:calendar-clock" onClick={create} reason={reason}>
              Create plan
            </Action>
          </Box>
        </Box>
      </Panel>
    </Page>
  );
}

/* ----------------------------------------------------------- plan page */

export function PlanPage({ plan }: { plan: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const now = useNow(30_000);
  const places = usePlaces();
  const zone = React.useMemo(browserZone, []);
  const list = plansOf(v.schedules.items).get(plan) ?? [];
  const sig = list.map(s => `${s.metadata.name}:${s.metadata.resourceVersion}`).join(',');
  const initial = React.useMemo(() => draftOf(plan, list, v.server.defaults), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const [state, setDraft] = React.useState(initial);
  React.useEffect(() => setDraft(initial), [initial]);
  // The list may load after the first render: until the draft follows, show the plan as it is.
  const draft = state.tiers.length === list.length ? state : initial;
  const clock = React.useMemo(
    () => buildWeekClock({ schedules: list, backups: v.backups.items, now, zone, defaultTtlMs: v.server.defaults.backupTTLms }),
    [sig, v.backups.items, now, zone, v.server.defaults.backupTTLms] // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (!list.length)
    return v.schedules.loaded ? (
      <Page>
        <Empty icon="mdi:calendar-remove-outline" title={`No protection plan ${plan}`} action={<LinkAction to={hrefFor('schedules')}>All schedules</LinkAction>}>
          No schedule carries the label cellar.magesgate.com/plan: {plan}.
        </Empty>
      </Page>
    ) : (
      <Page>{null}</Page>
    );
  const reason = manageReason(v);
  const p = places.get(draft.location);
  const outside = p?.where === 'outside' ? true : p?.where === 'inside' ? false : null;
  const allPaused = list.every(s => s.spec?.paused);
  const changes = list
    .map((s, i) => ({ before: s, after: updatedSchedule(s, draft, draft.tiers[i], draft.custom) }))
    .filter(c => JSON.stringify(c.before) !== JSON.stringify(c.after));
  const badTier = draft.tiers.find(x => !parseCron(x.schedule).ok);
  const save = () => {
    const [main, ...rest] = changes;
    previewChange({
      title: `Change plan ${plan}`,
      op: 'update',
      before: main.before,
      after: main.after,
      others: rest.map(c => ({ op: 'update' as const, before: c.before, after: c.after })),
      action: 'Save plan',
      consequences: [
        ...draft.tiers.map(x => `${x.title}: ${whenWords({ metadata: { name: '' }, spec: { schedule: x.schedule } })}, ${METHOD_WORDS[x.method].toLowerCase()}, each kept ${spanWords(x.ttlMs)}.`),
        'Backups already made keep their own time: a new "keep" applies to the next ones.',
        'A new time whose run is already due since the last backup makes Velero back up at once.',
      ],
      onDone: () => v.refresh(),
    });
  };
  return (
    <Page>
      <WeekClockBand
        clock={clock}
        actions={
          <>
            <Box sx={{ color: t.vaultMuted, fontSize: t.type.body, mr: 1 }}>
              Plan <Mono>{plan}</Mono>
            </Box>
            <Action icon={allPaused ? 'mdi:play' : 'mdi:pause'} onClick={() => pausePlan(v, plan, list, !allPaused)} reason={reason} sx={bandButton(t)}>
              {allPaused ? 'Resume plan' : 'Pause plan'}
            </Action>
            <Action icon="mdi:delete-outline" onClick={() => deletePlan(v, plan, list, () => nav.go('schedules'))} reason={reason} sx={bandButton(t)}>
              Delete plan
            </Action>
          </>
        }
      />
      <Panel title="Its schedules" dense>
        {list.map((s, i) => (
          <Box key={s.metadata.name} sx={{ px: 2, py: 1.25, borderTop: i ? `1px solid ${t.rule}` : 'none', display: 'flex', gap: 2, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <RLink to={scheduleLink(s.metadata.name)}>
              <Mono>{s.metadata.name}</Mono>
            </RLink>
            <Box sx={{ flex: 1, minWidth: 240 }}>
              <TierFactsView tier={{ ...draftOf(plan, [s], v.server.defaults).tiers[0], title: '' }} location={s.spec?.template?.storageLocation ?? ''} outside={(() => {
                const q = places.get(s.spec?.template?.storageLocation ?? '');
                return q?.where === 'outside' ? true : q?.where === 'inside' ? false : null;
              })()} />
            </Box>
            <StateLabel tone={s.spec?.paused ? 'idle' : s.status?.phase === 'Enabled' ? 'ok' : s.status?.phase === 'FailedValidation' ? 'err' : 'idle'}>
              {s.spec?.paused ? 'Paused' : s.status?.phase === 'Enabled' ? 'Enabled' : s.status?.phase ?? 'Not checked yet'}
            </StateLabel>
          </Box>
        ))}
      </Panel>
      <Panel title="Change the plan">
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          {draft.custom ? (
            <Notice tone="idle" title="What it protects is set per schedule">
              Its schedules name namespaces or labels this form does not show (left-out namespaces, label rules). Change them on each schedule&apos;s page; here you change times,
              volumes, where and how long.
            </Notice>
          ) : (
            <Step n={1} title="What to protect">
              <WhatInput what={draft.what} onChange={w => setDraft({ ...draft, what: w })} />
            </Step>
          )}
          <Step n={draft.custom ? 1 : 2} title="Where the copies go">
            <LocationInput value={draft.location} onChange={x => setDraft({ ...draft, location: x })} />
          </Step>
          <Step n={draft.custom ? 2 : 3} title="Times, volumes and how long">
            {draft.tiers.map((tier, i) => (
              <Box key={tier.suffix}>
                <TierEditor tier={{ ...tier, title: list[i].metadata.name }} onChange={x => setDraft({ ...draft, tiers: draft.tiers.map((y, j) => (j === i ? { ...x, title: y.title } : y)) })} />
                <Box sx={{ pl: 1.5 }}>
                  <TierFactsView tier={{ ...tier, title: 'What it gives' }} location={draft.location} outside={outside} />
                </Box>
              </Box>
            ))}
          </Step>
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, pt: 2, alignItems: 'center' }}>
            {changes.length > 0 && (
              <Box sx={{ fontSize: t.type.small, color: t.muted, mr: 'auto' }}>
                <Glyph tone="idle" size={8} /> {changes.length} of {list.length} schedules change
              </Box>
            )}
            <Action onClick={() => setDraft(initial)} disabled={!changes.length}>
              Undo changes
            </Action>
            <Action
              variant="contained"
              onClick={save}
              reason={reason ?? (!changes.length ? 'Nothing changed' : !draft.custom && !whatOk(draft.what) ? 'Choose what to protect' : badTier ? 'A time is not valid' : null)}
            >
              Save plan
            </Action>
          </Box>
        </Box>
      </Panel>
    </Page>
  );
}
