/*
 * Back up now (and Create backup): a simple flow on top of the full form.
 *
 * Three questions in plain words: what to protect (namespaces, apps by
 * label, the whole cluster), how volumes are saved (each method with what
 * it means, honest about where the data stays, and whether it works for
 * the volumes in question), where and how long. Then the full form of
 * every Backup field and its YAML, prefilled, and Create: the change
 * preview with a dry run, then a task that waits for Velero's result.
 *
 * ?mode=full opens the full form at once; ?schedule=<name> backs up now
 * from a schedule's template; ?namespace=<ns> preselects a namespace.
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import React from 'react';
import { usePlaces, useVolumeWorld } from '../../api/derived';
import { readItems, usePods, useVelero } from '../../api/velero';
import { backupFromChoices, backupFromSchedule, Choices, KEEP_CHOICES, prune, specProblems, What } from '../../model/backupSpec';
import { WHERE_MEANING, WHERE_WORDS } from '../../model/durability';
import { parseGoDuration, spanWords, toGoDuration } from '../../model/format';
import { nameProblem, suggestName } from '../../model/names';
import { locationPhase } from '../../model/phase';
import { coverage, scopeWords } from '../../model/scope';
import { Backup, Obj } from '../../model/types';
import { Method, METHOD_MEANING, METHOD_WORDS, methodOf, planVolume } from '../../model/volumes';
import { hrefFor, useNav, ViewProps } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DetailsSwitch, Field, KeyValueInput, ListInput, RadioRows, TextInput, YamlInput } from '../../ui/form';
import { Action, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { BackupForm, hasHooks } from './BackupForm';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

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

/** The PVCs a choice covers (namespaces; labels: PVCs with those labels). */
function pvcsIn(what: What, pvcs: Obj[], namespaces: Obj[]): Obj[] {
  if (what.kind === 'cluster') return pvcs;
  const spec = what.kind === 'namespaces' ? { includedNamespaces: what.namespaces } : { includedNamespaces: what.namespaces.length ? what.namespaces : ['*'] };
  const inNs = pvcs.filter(p => coverage(spec, p.metadata.namespace ?? '', namespaces.find(n => n.metadata.name === p.metadata.namespace)) !== 'none');
  if (what.kind === 'namespaces') return what.namespaces.length ? inNs : [];
  return inNs.filter(p => Object.entries(what.labels).every(([k, v]) => p.metadata.labels?.[k] === v));
}

function SimpleFlow({ choices, setChoices, onNext }: { choices: Choices; setChoices: (c: Choices) => void; onNext: () => void }) {
  const t = useTokens();
  const v = useVelero();
  const places = usePlaces();
  const pods = usePods();
  const world = useVolumeWorld(readItems(pods));
  const namespaces = v.namespaces.items.map(n => n.metadata.name).filter(n => n !== v.ns).sort();
  const pvcs = pvcsIn(choices.what, v.pvcs.items, v.namespaces.items);
  const set = (p: Partial<Choices>) => setChoices({ ...choices, ...p });
  const agents = v.nodeAgents.present && v.nodeAgents.ready > 0;
  const whatOk = choices.what.kind === 'cluster' || (choices.what.kind === 'namespaces' ? choices.what.namespaces.length > 0 : Object.keys(choices.what.labels).length > 0);
  const loc = v.locations.items.find(l => l.metadata.name === choices.location);

  const plans = (m: Method) => pvcs.map(p => ({ pvc: p, plan: planVolume(p, m, world) }));
  const methodChoice = (m: Method) => {
    const ps = plans(m);
    const bad = ps.filter(x => !x.plan.ready);
    const reason =
      (m === 'snapshot-and-copy' || m === 'file-copy') && !agents ? 'No node agent runs: nothing can copy volume data out.' : m !== 'skip' && m !== 'file-copy' && !v.server.csiEnabled ? 'Velero runs without CSI snapshots (EnableCSI).' : null;
    const where = m === 'snapshot' ? ' The data stays in this cluster.' : m === 'snapshot-and-copy' || m === 'file-copy' ? ' The data goes to the storage location.' : '';
    return {
      value: m,
      title: METHOD_WORDS[m],
      text: (
        <>
          {METHOD_MEANING[m]}
          {where}
          {pvcs.length > 0 && m !== 'skip' && (
            <Box component="span" sx={{ display: 'block', mt: 0.5 }}>
              {bad.length ? `Works for ${ps.length - bad.length} of ${plural(ps.length, 'volume')}.` : `Works for the ${plural(ps.length, 'volume')} in question.`}
            </Box>
          )}
        </>
      ),
      reason,
      extra:
        bad.length > 0 ? (
          <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: t.type.small }}>
            {bad.slice(0, 6).map(({ pvc, plan }) => (
              <li key={`${pvc.metadata.namespace}/${pvc.metadata.name}`}>
                <Mono>{`${pvc.metadata.namespace}/${pvc.metadata.name}`}</Mono>: {plan.problem} {plan.fix}
              </li>
            ))}
            {bad.length > 6 && <li>and {bad.length - 6} more</li>}
          </Box>
        ) : undefined,
    };
  };

  return (
    <Panel>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <Step n={1} title="What to protect">
          <RadioRows<What['kind']>
            name="what"
            label="What to protect"
            value={choices.what.kind}
            onChange={k => set({ what: k === 'cluster' ? { kind: 'cluster' } : k === 'namespaces' ? { kind: 'namespaces', namespaces: [] } : { kind: 'labels', labels: {}, namespaces: [] } })}
            choices={[
              {
                value: 'namespaces',
                title: 'Namespaces',
                text: 'Everything in the namespaces you choose: apps, their settings, their volumes.',
                extra:
                  choices.what.kind === 'namespaces' ? (
                    <ListInput value={choices.what.namespaces} onChange={x => set({ what: { kind: 'namespaces', namespaces: x ?? [] } })} options={namespaces} placeholder="Choose namespaces" />
                  ) : undefined,
              },
              {
                value: 'labels',
                title: 'Apps by label',
                text: 'Only the objects with these labels, in every namespace or the ones you choose.',
                extra:
                  choices.what.kind === 'labels' ? (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <KeyValueInput value={choices.what.labels} onChange={x => set({ what: { ...(choices.what as Extract<What, { kind: 'labels' }>), labels: x ?? {} } })} keyLabel="Label (app)" valueLabel="Value (shop)" />
                      <ListInput value={choices.what.namespaces} onChange={x => set({ what: { ...(choices.what as Extract<What, { kind: 'labels' }>), namespaces: x ?? [] } })} options={namespaces} placeholder="In every namespace" />
                    </Box>
                  ) : undefined,
              },
              { value: 'cluster', title: 'The whole cluster', text: "Every namespace and the cluster's own objects. The largest backup, and the one to have before an upgrade." },
            ]}
          />
          <Box sx={{ mt: 1, fontSize: t.type.small, color: t.muted }}>{whatOk ? `${plural(pvcs.length, 'volume')} in question.` : 'Choose what to back up.'}</Box>
        </Step>

        <Step n={2} title="How volumes are saved">
          <RadioRows<Method> name="method" label="How volumes are saved" value={choices.method} onChange={m => set({ method: m })} choices={(['snapshot-and-copy', 'snapshot', 'file-copy', 'skip'] as Method[]).map(methodChoice)} />
        </Step>

        <Step n={3} title="Where, and for how long">
          {!v.locations.items.length ? (
            <Notice tone="err" title="There is nowhere to keep backups" action={<LinkAction to={hrefFor('locations', 'new')}>Add storage location</LinkAction>}>
              Add a storage location first.
            </Notice>
          ) : (
            <RadioRows<string>
              name="location"
              label="Storage location"
              value={choices.location}
              onChange={x => set({ location: x })}
              choices={[...v.locations.items]
                .sort((a, b) => Number(!!b.spec?.default) - Number(!!a.spec?.default) || Number(a.status?.phase === 'Unavailable') - Number(b.status?.phase === 'Unavailable') || a.metadata.name.localeCompare(b.metadata.name))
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
          )}
          {choices.method === 'snapshot' && loc && places.get(loc.metadata.name)?.where === 'outside' && (
            <Notice tone="warn" sx={{ mt: 1 }}>
              The resources go to {loc.metadata.name}, outside this cluster, but with Snapshot only the volume data stays in this cluster&apos;s storage.
            </Notice>
          )}
          <Box sx={{ mt: 2 }}>
            <Field label="Keep it for" help="Velero deletes it after this, with its data.">
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }} role="group" aria-label="Keep it for">
                {[...KEEP_CHOICES, ...(KEEP_CHOICES.some(k => k.ms === choices.ttlMs) ? [] : [{ ms: choices.ttlMs, words: spanWords(choices.ttlMs) }])].map(k => (
                  <Action key={k.ms} variant={k.ms === choices.ttlMs ? 'contained' : 'outlined'} aria-pressed={k.ms === choices.ttlMs} onClick={() => set({ ttlMs: k.ms })}>
                    {k.words}
                  </Action>
                ))}
              </Box>
            </Field>
          </Box>
        </Step>

        <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, pt: 2 }}>
          <Action variant="contained" onClick={onNext} reason={!whatOk ? 'Choose what to back up' : !choices.location ? 'Choose a storage location' : null}>
            Review every setting
          </Action>
        </Box>
      </Box>
    </Panel>
  );
}

function FullForm({ backup, setBackup, onBack, fromSchedule }: { backup: Backup; setBackup: (b: Backup) => void; onBack?: () => void; fromSchedule?: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  const problems = specProblems(backup.spec, { locations: v.locations.items, snapshotLocations: v.snapshotLocations.items.map(l => l.metadata.name) });
  const badName = nameProblem(backup.metadata.name);
  const taken = v.backups.items.some(b => b.metadata.name === backup.metadata.name);
  const create = () => {
    const obj = prune({ ...backup, metadata: { ...backup.metadata, namespace: v.ns } }) as Backup;
    const m = methodOf(obj.spec, v.server.defaults);
    previewChange({
      title: `Back up ${obj.metadata.name}`,
      op: 'create',
      after: obj,
      action: 'Back up now',
      consequences: [
        `Velero saves ${scopeWords(obj.spec)} to ${obj.spec?.storageLocation ?? 'the default location'}.`,
        `Volumes: ${METHOD_WORDS[m].toLowerCase()}.`,
        `It is kept for ${spanWords(parseGoDuration(obj.spec?.ttl) ?? v.server.defaults.backupTTLms)}, then deleted with its data.`,
      ],
      until: { type: 'phase', kind: 'Backup', namespace: v.ns, name: obj.metadata.name, done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'], missingMs: 60_000 },
      onDone: () => nav.go('backups', obj.metadata.name),
    });
  };
  return (
    <Panel
      dense
      title={fromSchedule ? `Back up now from ${fromSchedule}` : 'Every setting'}
      actions={<DetailsSwitch />}
    >
      <Box sx={{ px: 2, pt: 1 }}>
        <Field label="Name" field="metadata.name" problem={badName ?? (taken ? 'A backup with this name exists.' : null)}>
          <TextInput value={backup.metadata.name} onChange={x => setBackup({ ...backup, metadata: { ...backup.metadata, name: x ?? '' } })} mono width={420} />
        </Field>
      </Box>
      <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
        <Tab value="form" label="Form" />
        <Tab value="yaml" label="YAML" />
      </Tabs>
      <Box sx={{ px: 2, pb: 2 }}>
        {tab === 'form' ? (
          <BackupForm value={backup} onChange={o => setBackup(o as Backup)} />
        ) : (
          <Box sx={{ pt: 2 }}>
            <YamlInput label="The Backup as YAML" rows={24} value={backup} onChange={x => x && typeof x === 'object' && (x as Obj).metadata && setBackup(x as Backup)} />
          </Box>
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
        {onBack && <Action onClick={onBack}>Back to the questions</Action>}
        <LinkAction to={hrefFor('backups')} variant="text">
          Cancel
        </LinkAction>
        <Action
          variant="contained"
          icon="mdi:archive-arrow-down-outline"
          onClick={create}
          reason={
            v.permissions.createBackup === false
              ? 'Your role cannot create backups (cellar-operator)'
              : badName ?? (taken ? 'Choose another name' : problems.length ? 'Fix the problems first' : hasHooks(backup.spec?.hooks) && v.permissions.useHooks === false ? 'It has hooks, which your role cannot set (cellar-admin)' : null)
          }
        >
          Back up now
        </Action>
      </Box>
    </Panel>
  );
}

export function NewBackup({ query }: ViewProps) {
  const v = useVelero();
  const scheduleName = query.get('schedule');
  const schedule = scheduleName ? v.schedules.items.find(s => s.metadata.name === scheduleName) : undefined;
  const ns0 = query.get('namespace');
  const d = v.server.defaults;
  const agents = v.nodeAgents.present && v.nodeAgents.ready > 0;
  const initialMethod: Method = d.volumesToFsBackup ? 'file-copy' : agents ? 'snapshot-and-copy' : 'snapshot';
  const [choices, setChoices] = React.useState<Choices>({
    what: ns0 ? { kind: 'namespaces', namespaces: [ns0] } : { kind: 'namespaces', namespaces: [] },
    method: initialMethod,
    location: v.defaultLocation?.metadata.name ?? v.locations.items[0]?.metadata.name ?? '',
    ttlMs: KEEP_CHOICES.find(k => k.ms === d.backupTTLms)?.ms ?? d.backupTTLms,
  });
  const [step, setStep] = React.useState<'simple' | 'full'>(query.get('mode') === 'full' || schedule ? 'full' : 'simple');
  const [backup, setBackup] = React.useState<Backup | null>(() =>
    schedule
      ? backupFromSchedule(schedule, Date.now())
      : query.get('mode') === 'full'
      ? ({ apiVersion: 'velero.io/v1', kind: 'Backup', metadata: { name: suggestName(ns0 ?? 'backup', Date.now()), namespace: v.ns }, spec: { includedNamespaces: ns0 ? [ns0] : undefined, ttl: toGoDuration(d.backupTTLms) } } as Backup)
      : null
  );
  React.useEffect(() => {
    if (!choices.location && v.locations.items.length) setChoices(c => ({ ...c, location: v.defaultLocation?.metadata.name ?? v.locations.items[0].metadata.name }));
  }, [v.locations.items, v.defaultLocation, choices.location]);
  // The first render may come before the node agents are read: settle the default method once they are, unless chosen.
  const [methodTouched, setMethodTouched] = React.useState(false);
  React.useEffect(() => {
    if (!methodTouched && v.daemonSets.loaded) setChoices(c => ({ ...c, method: initialMethod }));
  }, [methodTouched, v.daemonSets.loaded, initialMethod]);
  if (scheduleName && !schedule && v.schedules.loaded)
    return (
      <Page title="Back up now">
        <Notice tone="err" title={`No schedule ${scheduleName}`} />
      </Page>
    );
  const label = choices.what.kind === 'cluster' ? 'cluster' : choices.what.kind === 'namespaces' ? choices.what.namespaces.join('-') || 'backup' : Object.values(choices.what.labels).join('-') || 'apps';
  return (
    <Page
      title={step === 'simple' ? 'Back up now' : 'Back up now: every setting'}
      subtitle={
        step === 'simple'
          ? 'Three questions, then every setting and the YAML before anything is created.'
          : 'Each field in plain words; turn on Kubernetes details for Velero’s names. Back up now shows the change, can validate it, then starts the backup.'
      }
    >
      {step === 'simple' || !backup ? (
        <SimpleFlow
          choices={choices}
          setChoices={c => {
            if (c.method !== choices.method) setMethodTouched(true);
            setChoices(c);
          }}
          onNext={() => {
            setBackup(backupFromChoices(choices, { name: suggestName(label, Date.now()), namespace: v.ns }));
            setStep('full');
          }}
        />
      ) : (
        <FullForm backup={backup} setBackup={setBackup} onBack={schedule || query.get('mode') === 'full' ? undefined : () => setStep('simple')} fromSchedule={schedule?.metadata.name} />
      )}
    </Page>
  );
}
