/*
 * The volume policy editor (a resource policies ConfigMap of Velero's
 * namespace, or the global one the server flag names): each policy's
 * conditions and action in plain words, the resource filters as YAML, the
 * whole document as YAML, Velero's own checks before Save, and "what would
 * happen to each volume" for a backup with the server's defaults or for a
 * schedule that names this policy.
 *
 * Every key Velero 1.19 parses (internal/resourcepolicies): conditions
 * capacity, storageClass, nfs {server, path}, csi {driver,
 * volumeAttributes}, volumeTypes, pvcLabels, pvcPhase, pvcVolumeMode,
 * pvcAccessModes; actions skip, snapshot {snapshotClass, dataMover},
 * fs-backup, custom {any parameters}.
 */

import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import yaml from 'js-yaml';
import React from 'react';
import { useVolumeWorld } from '../../api/derived';
import { readItems, usePods, useVelero } from '../../api/velero';
import { nameProblem } from '../../model/names';
import {
  ACTION_WORDS,
  Conditions,
  conditionWords,
  DATA_MOVERS,
  docProblems,
  policiesYaml,
  POLICY_VERSION,
  PolicyDoc,
  PolicySource,
  VOLUME_TYPES,
  VolumePolicy,
} from '../../model/policies';
import { Obj } from '../../model/types';
import { planWithPolicies } from '../../model/volumePlan';
import { METHOD_WORDS, methodOf } from '../../model/volumes';
import { hrefFor, useNav } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { DetailsSwitch, Field, KeyValueInput, ListInput, SelectInput, TextInput, YamlInput } from '../../ui/form';
import { Action, IconAction, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { ADMIN, asConfigMap, Checks, deleteConfigMap, RawText, useConfigMapRights, useNamedConfigMaps, writeConfigMap } from '../server/cm';
import { useFresh } from '../server/fresh';
import { FlagNote } from '../server/owner';
import { usePolicyConfigMaps } from './Policies';
import { usePolicySources } from './policySources';

const ACCESS_MODES = ['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany', 'ReadWriteOncePod'];
const PHASES = ['Bound', 'Pending', 'Lost'];

interface Draft {
  name: string;
  key: string;
  text: string;
}

function parseText(text: string): { doc: PolicyDoc | null; error: string | null } {
  try {
    const d = yaml.load(text);
    return d && typeof d === 'object' && !Array.isArray(d) ? { doc: d as PolicyDoc, error: null } : { doc: null, error: 'The policies are not a YAML map' };
  } catch (e) {
    return { doc: null, error: `Not valid YAML: ${(e as Error).message.split('\n')[0]}` };
  }
}

export function PolicyEditor({ name: routeName }: { name: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const isNew = routeName === 'new';
  const cms = useFresh('ConfigMap', v.configMaps);
  const live = isNew ? null : cms?.find(c => c.metadata.name === routeName) ?? null;
  const globalName = v.server.configMaps.globalVolumePolicies;
  const isGlobal = !isNew && routeName === globalName;
  const named = useNamedConfigMaps();
  const rights = useConfigMapRights();
  const usage = usePolicyConfigMaps().find(p => p.name === routeName);

  const initial = React.useCallback((): Draft => {
    if (live) {
      const [key, text] = Object.entries((live.data ?? {}) as Record<string, string>)[0] ?? ['policies.yaml', policiesYaml({ version: POLICY_VERSION, volumePolicies: [] })];
      return { name: live.metadata.name, key, text };
    }
    // A new ConfigMap starts with an example policy; the missing global one starts empty (every backup reads it).
    return {
      name: isNew ? 'cellar-volume-policies' : routeName,
      key: 'policies.yaml',
      text: policiesYaml({ version: POLICY_VERSION, volumePolicies: isGlobal ? [] : [{ conditions: { capacity: '0,1Gi' }, action: { type: 'fs-backup' } }] }),
    };
  }, [live, isNew, routeName, isGlobal]);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  React.useEffect(() => {
    if (!draft && (isNew || cms)) setDraft(initial());
  }, [draft, isNew, cms, initial]);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');

  if (!isNew && cms && !live && !isGlobal)
    return (
      <Page title={`Volume policy ${routeName}`}>
        <Notice tone="err" title={`No ConfigMap ${routeName} in ${v.ns}`} action={<LinkAction to={hrefFor('volumes')}>Back to Volumes</LinkAction>} />
      </Page>
    );
  if (!draft) return <Page title="Volume policy">{null}</Page>;

  const parsed = parseText(draft.text);
  const checks = parsed.doc ? docProblems(parsed.doc, isGlobal) : { problems: [parsed.error ?? 'Not valid'], notes: [] };
  const extraKeys = live ? Object.keys(live.data ?? {}).length !== 1 : false;
  const badName = isNew ? nameProblem(draft.name) ?? (cms?.some(c => c.metadata.name === draft.name) ? 'A ConfigMap with this name exists.' : null) : null;
  const setDoc = (doc: PolicyDoc) => setDraft({ ...draft, text: policiesYaml(doc) });
  const doc: PolicyDoc = parsed.doc ?? { version: POLICY_VERSION, volumePolicies: [] };
  const vps = doc.volumePolicies ?? [];
  const setPolicy = (i: number, p: VolumePolicy) => setDoc({ ...doc, volumePolicies: vps.map((x, j) => (j === i ? p : x)) });
  const dirty = !live || (live.data ?? {})[draft.key] !== draft.text || Object.keys(live.data ?? {}).length !== 1;

  const save = () => {
    const after = asConfigMap({
      ...(live ?? { metadata: { name: draft.name, namespace: v.ns } }),
      metadata: { ...(live?.metadata ?? {}), name: draft.name, namespace: v.ns },
      data: { [draft.key]: draft.text },
    } as Obj);
    const readers = isGlobal
      ? ['Every backup reads it from its start: these policies come after a backup’s own policy.', 'Velero checks it at its next start too; Cellar checked it as Velero does, so the server will start.']
      : usage?.schedules.length
      ? [`The schedules ${usage.schedules.join(', ')} read it at their next backup.`]
      : ['No backup or schedule names it yet: choose it in a backup’s or schedule’s volume policy field.'];
    writeConfigMap({
      title: live ? `Save the volume policy ${draft.name}` : `Create the volume policy ${draft.name}`,
      before: live,
      after,
      consequences: [...readers, 'Backups already made do not change.'],
      refresh: v.refresh,
      onDone: () => (isNew ? nav.go('volumes', 'policies', draft.name) : undefined),
    });
  };
  const canDelete = !!live && !named.has(live.metadata.name);
  const remove = () =>
    live &&
    deleteConfigMap({
      cm: live,
      what: 'volume policy',
      consequences: [
        usage?.schedules.length ? `The schedules ${usage.schedules.join(', ')} name it: their next backups fail (Velero cannot read the policy). Change them first.` : 'No schedule names it.',
        usage?.backups ? `${usage.backups} backups named it: they are done and keep their data; a backup started again from them would fail.` : 'No backup names it.',
      ],
      refresh: v.refresh,
      onDone: () => nav.go('volumes'),
    });

  const blocked =
    rights[live ? 'update' : 'create'] === false ? ADMIN : badName ?? (checks.problems.length ? 'Velero would refuse it: fix the problems first' : !dirty ? 'Nothing changed' : null);

  return (
    <Page
      title={isNew ? 'New volume policy' : isGlobal ? `Global volume policies ${routeName}` : `Volume policy ${routeName}`}
      subtitle={
        isGlobal ? (
          <>
            Every backup reads these after its own volume policy. <FlagNote flag="global-backup-volume-policies-configmap" value={globalName} />
          </>
        ) : (
          'A resource policy ConfigMap in Velero’s namespace. A backup or a schedule uses it when its volume policy field names it.'
        )
      }
      actions={
        <>
          <LinkAction to={hrefFor('volumes')} variant="text">
            Back to Volumes
          </LinkAction>
          {live && (
            <Action
              icon="mdi:delete-outline"
              color="error"
              onClick={remove}
              reason={!canDelete ? 'A server flag names it: Velero would not start without it' : rights.remove === false ? ADMIN : null}
            >
              Delete
            </Action>
          )}
        </>
      }
    >
      {isGlobal && !live && cms && (
        <Notice tone="err" title={`The ConfigMap ${globalName} does not exist`}>
          The server flag names it, so Velero does not start until it exists. Create it here.
        </Notice>
      )}
      {extraKeys && <Notice tone="err" title="More than one data key">Velero refuses a resource policies ConfigMap that holds more than one key. Saving keeps only {draft.key}.</Notice>}
      <Panel dense title="Policies" actions={<DetailsSwitch />}>
        {isNew && (
          <Box sx={{ px: 2, pt: 1 }}>
            <Field label="Name" field="metadata.name" problem={badName}>
              <TextInput value={draft.name} onChange={x => setDraft({ ...draft, name: x ?? '' })} mono width={420} />
            </Field>
          </Box>
        )}
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="yaml" label="YAML" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2, pt: 1 }}>
          {tab === 'yaml' ? (
            <RawText value={draft.text} onChange={text => setDraft({ ...draft, text })} label={`The YAML of ${draft.key}`} rows={18} />
          ) : !parsed.doc ? (
            <Notice tone="err" title="The YAML does not parse">
              {parsed.error}. Fix it in the YAML tab.
            </Notice>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ fontSize: t.type.small, color: t.muted, maxWidth: '75ch' }}>
                Velero tries the policies in order on each volume; the first whose conditions all hold decides. Empty conditions match every volume. The form drops YAML comments.
              </Box>
              {vps.map((p, i) => (
                <PolicyCard
                  key={i}
                  i={i}
                  n={vps.length}
                  p={p}
                  onChange={x => setPolicy(i, x)}
                  onMove={d => {
                    const next = [...vps];
                    const [x] = next.splice(i, 1);
                    next.splice(i + d, 0, x);
                    setDoc({ ...doc, volumePolicies: next });
                  }}
                  onRemove={() => setDoc({ ...doc, volumePolicies: vps.filter((_x, j) => j !== i) })}
                />
              ))}
              <Box>
                <Action icon="mdi:plus" onClick={() => setDoc({ ...doc, volumePolicies: [...vps, { conditions: {}, action: { type: 'skip' } }] })}>
                  Add a policy
                </Action>
              </Box>
              <Field
                label="Resource filters"
                field="includeExcludePolicy, clusterScopedFilterPolicy, namespacedFilterPolicies"
                help={
                  isGlobal
                    ? 'In the global ConfigMap Velero ignores these: only volume policies apply to every backup.'
                    : 'Which objects a backup naming this policy holds, beyond its own filters (Velero 1.19). Kept as written; edit them as YAML.'
                }
              >
                <YamlInput
                  label="Resource filters as YAML"
                  rows={4}
                  value={filtersOf(doc)}
                  onChange={x => {
                    const f = (x ?? {}) as Record<string, unknown>;
                    setDoc({
                      ...doc,
                      includeExcludePolicy: f.includeExcludePolicy as PolicyDoc['includeExcludePolicy'],
                      clusterScopedFilterPolicy: f.clusterScopedFilterPolicy as PolicyDoc['clusterScopedFilterPolicy'],
                      namespacedFilterPolicies: f.namespacedFilterPolicies as PolicyDoc['namespacedFilterPolicies'],
                    });
                  }}
                />
              </Field>
            </Box>
          )}
        </Box>
        <Box sx={{ px: 2, py: 1.5, borderTop: `1px solid ${t.rule}`, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          <Checks problems={checks.problems} notes={checks.notes} ok="Velero accepts these policies." />
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Action onClick={() => setDraft(initial())} reason={!dirty ? 'Nothing changed' : null}>
              Discard changes
            </Action>
            <Action variant="contained" icon="mdi:content-save-outline" onClick={save} reason={blocked}>
              {live ? 'Save' : 'Create'}
            </Action>
          </Box>
        </Box>
      </Panel>
      {parsed.doc && !checks.problems.length && <Preview doc={doc} name={draft.name} isGlobal={isGlobal} schedules={usage?.schedules ?? []} />}
    </Page>
  );
}

function filtersOf(doc: PolicyDoc): Record<string, unknown> | undefined {
  const f: Record<string, unknown> = {};
  if (doc.includeExcludePolicy) f.includeExcludePolicy = doc.includeExcludePolicy;
  if (doc.clusterScopedFilterPolicy) f.clusterScopedFilterPolicy = doc.clusterScopedFilterPolicy;
  if (doc.namespacedFilterPolicies) f.namespacedFilterPolicies = doc.namespacedFilterPolicies;
  return Object.keys(f).length ? f : undefined;
}

/* ----------------------------------------------------------- one policy */

function PolicyCard({ i, n, p, onChange, onMove, onRemove }: { i: number; n: number; p: VolumePolicy; onChange: (p: VolumePolicy) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const t = useTokens();
  const v = useVelero();
  const c: Conditions = p.conditions ?? {};
  const setC = (patch: Partial<Conditions>) => onChange({ ...p, conditions: { ...c, ...patch } });
  const params = p.action.parameters ?? {};
  const setParam = (k: string, val: unknown) => onChange({ ...p, action: { ...p.action, parameters: { ...params, [k]: val } } });
  const [lo, hi] = (c.capacity ?? ',').split(',').map(s => s.trim());
  const setCap = (l: string, h: string) => setC({ capacity: l || h ? `${l},${h}` : undefined });
  const drivers = v.csiDrivers.items.map(d => d.metadata.name);
  const classes = v.snapshotClasses.items.filter(x => !c.csi?.driver || x.driver === c.csi.driver).map(x => x.metadata.name);
  const id = (s: string) => `p${i}-${s}`;
  return (
    <Box component="section" aria-label={`Policy ${i + 1}`} sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px` }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75, borderBottom: `1px solid ${t.rule}`, flexWrap: 'wrap' }}>
        <Box sx={{ fontWeight: 600, fontSize: t.type.body }}>Policy {i + 1}</Box>
        <Box sx={{ fontSize: t.type.small, color: t.muted, flex: 1, minWidth: 200 }}>
          {conditionWords(c)}: {(ACTION_WORDS[p.action.type] ?? p.action.type).toLowerCase()}
        </Box>
        <IconAction icon="mdi:arrow-up" label="Move up" onClick={() => onMove(-1)} disabled={i === 0} />
        <IconAction icon="mdi:arrow-down" label="Move down" onClick={() => onMove(1)} disabled={i === n - 1} />
        <IconAction icon="mdi:close" label={`Remove policy ${i + 1}`} onClick={onRemove} />
      </Box>
      <Box sx={{ px: 1.5, pb: 1 }}>
        <Field label="Then" field="action.type" id={id('action')}>
          <SelectInput
            id={id('action')}
            value={p.action.type}
            onChange={x => onChange({ ...p, action: { type: x ?? 'skip', ...(x === 'snapshot' || x === 'custom' ? { parameters: x === p.action.type ? params : {} } : {}) } })}
            options={['skip', 'snapshot', 'fs-backup', 'custom'].map(x => ({ value: x, label: ACTION_WORDS[x] }))}
          />
        </Field>
        {p.action.type === 'snapshot' && (
          <>
            <Field label="Snapshot class" field="action.parameters.snapshotClass" help="Left empty: Velero picks the class as usual. A class of another driver is ignored.">
              <SelectInput value={typeof params.snapshotClass === 'string' ? params.snapshotClass : undefined} onChange={x => setParam('snapshotClass', x)} options={classes.map(x => ({ value: x, label: x }))} empty="Velero's choice" />
            </Field>
            <Field
              label="Data mover"
              field="action.parameters.dataMover"
              help="Used when the backup copies snapshots out (Snapshot and copy). velero-block reads the raw device and copies only changed blocks where the driver reports them."
            >
              <SelectInput value={typeof params.dataMover === 'string' ? params.dataMover : undefined} onChange={x => setParam('dataMover', x)} options={DATA_MOVERS.map(x => ({ value: x, label: x === 'velero' ? 'velero (= velero-fs)' : x }))} empty="The backup's" />
            </Field>
          </>
        )}
        {p.action.type === 'custom' && (
          <Field label="Parameters" field="action.parameters" help="For a third-party plugin that handles custom actions: it matches on these.">
            <KeyValueInput value={Object.fromEntries(Object.entries(params).map(([k, x]) => [k, String(x)]))} onChange={x => onChange({ ...p, action: { ...p.action, parameters: x } })} />
          </Field>
        )}
        <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 0.5 }}>When the volume (every condition set must hold):</Box>
        <Field label="Size" field="conditions.capacity" help="From, to (either may be empty): 0 to 10Gi, at least 100Gi.">
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <TextInput value={lo || undefined} onChange={x => setCap(x ?? '', hi ?? '')} placeholder="from" width={120} mono />
            <Box component="span" sx={{ color: t.muted }}>to</Box>
            <TextInput value={hi || undefined} onChange={x => setCap(lo ?? '', x ?? '')} placeholder="to" width={120} mono />
          </Box>
        </Field>
        <Field label="StorageClass" field="conditions.storageClass">
          <ListInput value={c.storageClass} onChange={x => setC({ storageClass: x })} options={v.storageClasses.items.map(s => s.metadata.name)} placeholder="Any" />
        </Field>
        <Field label="CSI volume" field="conditions.csi">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <FormControlLabel
              control={<Checkbox size="small" checked={!!c.csi} onChange={e => setC({ csi: e.target.checked ? {} : undefined })} />}
              label={<Box sx={{ fontSize: t.type.body }}>Only CSI volumes</Box>}
            />
            {c.csi && (
              <>
                <SelectInput value={c.csi.driver} onChange={x => setC({ csi: { ...c.csi, driver: x } })} options={drivers.map(d => ({ value: d, label: d }))} empty="Any driver" />
                {c.csi.driver && (
                  <KeyValueInput
                    value={c.csi.volumeAttributes}
                    onChange={x => setC({ csi: { ...c.csi, volumeAttributes: x } })}
                    keyLabel="Volume attribute"
                    valueLabel="Value"
                  />
                )}
              </>
            )}
          </Box>
        </Field>
        <Field label="NFS volume" field="conditions.nfs">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <FormControlLabel
              control={<Checkbox size="small" checked={!!c.nfs} onChange={e => setC({ nfs: e.target.checked ? {} : undefined })} />}
              label={<Box sx={{ fontSize: t.type.body }}>Only NFS volumes (an nfs PersistentVolume)</Box>}
            />
            {c.nfs && (
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <TextInput value={c.nfs.server} onChange={x => setC({ nfs: { ...c.nfs, server: x } })} placeholder="Server (any)" width={220} mono />
                <TextInput value={c.nfs.path} onChange={x => setC({ nfs: { ...c.nfs, path: x } })} placeholder="Path (any)" width={260} mono />
              </Box>
            )}
          </Box>
        </Field>
        <Field label="Volume type" field="conditions.volumeTypes" help="The kind of volume source: csi, nfs, hostPath, local, emptyDir…">
          <ListInput value={c.volumeTypes} onChange={x => setC({ volumeTypes: x })} options={VOLUME_TYPES} placeholder="Any" />
        </Field>
        <Field label="Claim labels" field="conditions.pvcLabels" help="Every label must be on the PersistentVolumeClaim.">
          <KeyValueInput value={c.pvcLabels} onChange={x => setC({ pvcLabels: x })} keyLabel="Label" valueLabel="Value" />
        </Field>
        <Field label="Claim phase" field="conditions.pvcPhase">
          <ListInput value={c.pvcPhase} onChange={x => setC({ pvcPhase: x })} options={PHASES} placeholder="Any" />
        </Field>
        <Field label="Volume mode" field="conditions.pvcVolumeMode">
          <SelectInput value={c.pvcVolumeMode} onChange={x => setC({ pvcVolumeMode: x })} options={['Filesystem', 'Block'].map(x => ({ value: x, label: x }))} empty="Any" />
        </Field>
        <Field label="Access modes" field="conditions.pvcAccessModes" help="Exactly these modes, no more, no fewer.">
          <ListInput value={c.pvcAccessModes} onChange={x => setC({ pvcAccessModes: x })} options={ACCESS_MODES} placeholder="Any" />
        </Field>
      </Box>
    </Box>
  );
}

/* ------------------------------------------------------------- preview */

interface PreviewRow {
  key: string;
  pvc: Obj;
  match: string;
  result: string;
  tone: 'ok' | 'err' | 'idle';
  why?: string;
}

function Preview({ doc, name, isGlobal, schedules }: { doc: PolicyDoc; name: string; isGlobal: boolean; schedules: string[] }) {
  const t = useTokens();
  const v = useVelero();
  const pods = usePods();
  const world = useVolumeWorld(readItems(pods));
  const sources = usePolicySources();
  const [as, setAs] = React.useState<string>(schedules[0] ?? '');
  const [ns, setNs] = React.useState('');
  const d = v.server.defaults;
  const schedule = v.schedules.items.find(s => s.metadata.name === as);
  const tpl = schedule?.spec?.template;
  const method = methodOf(tpl, d);
  const move = tpl?.snapshotMoveData ?? d.snapshotMoveData;
  const own: PolicySource = { scope: isGlobal ? 'global' : 'backup', name, policies: doc.volumePolicies ?? [] };
  const srcs: PolicySource[] = isGlobal ? [own] : [own, ...(sources.global ? [sources.global] : [])];
  const rows: PreviewRow[] = v.pvcs.items
    .filter(p => !ns || p.metadata.namespace === ns)
    .map(pvc => {
      const plan = planWithPolicies(pvc, method, move, srcs, { ...world, backupAnnotations: tpl?.metadata?.annotations ?? schedule?.metadata.annotations });
      return {
        key: `${pvc.metadata.namespace}/${pvc.metadata.name}`,
        pvc,
        match: plan.policy ? `${plan.policy.source.name === name ? 'This ConfigMap' : plan.policy.source.name}, policy ${plan.policy.index + 1}` : 'No policy: the backup’s fields',
        result: plan.custom ? 'Custom (a plugin decides)' : `${METHOD_WORDS[plan.method]}${plan.snapshotClass ? `, class ${plan.snapshotClass}` : ''}${plan.dataMover ? `, ${plan.dataMover}` : ''}`,
        tone: plan.ready ? (plan.method === 'skip' ? 'idle' : 'ok') : 'err',
        why: plan.problem ? `${plan.problem}${plan.fix ? ` ${plan.fix}` : ''}` : plan.classWhy,
      };
    });
  const cols: Column<PreviewRow>[] = [
    { id: 'pvc', header: 'Volume', sort: r => r.key, cell: r => <Mono>{r.key}</Mono>, width: 300 },
    { id: 'sc', header: 'StorageClass', sort: r => r.pvc.spec?.storageClassName ?? '', cell: r => <Mono>{r.pvc.spec?.storageClassName ?? '—'}</Mono>, minWidth: 900 },
    { id: 'match', header: 'Decided by', sort: r => r.match, cell: r => r.match },
    { id: 'result', header: 'Saved as', sort: r => r.result, cell: r => <StateLabel tone={r.tone} title={r.why}>{r.result}</StateLabel> },
    { id: 'why', header: 'Why', sort: r => r.why ?? '', cell: r => <Box component="span" sx={{ color: t.muted, whiteSpace: 'normal' }}>{r.why ?? ''}</Box>, minWidth: 1100, width: 380 },
  ];
  const namespaces = [...new Set(v.pvcs.items.map(p => p.metadata.namespace ?? ''))].sort();
  return (
    <Panel title="What would happen to each volume" icon="mdi:eye-outline" dense>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap', px: 2, py: 1.25, borderBottom: `1px solid ${t.rule}` }}>
        <TextField select size="small" label="For" value={as} onChange={e => setAs(e.target.value)} sx={{ minWidth: 300 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          <MenuItem value="">A backup with the server&apos;s defaults ({METHOD_WORDS[methodOf(undefined, d)].toLowerCase()})</MenuItem>
          {v.schedules.items.map(s => (
            <MenuItem key={s.metadata.name} value={s.metadata.name}>
              Schedule {s.metadata.name} ({METHOD_WORDS[methodOf(s.spec?.template, d)].toLowerCase()})
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Namespace" value={ns} onChange={e => setNs(e.target.value)} sx={{ minWidth: 180 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          <MenuItem value="">All</MenuItem>
          {namespaces.map(n => (
            <MenuItem key={n} value={n}>
              {n}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ fontSize: t.type.small, color: t.muted, flex: 1, minWidth: 240 }}>
          {isGlobal ? 'These policies after any backup’s own.' : sources.global ? `This ConfigMap first, then the global ${sources.global.name}.` : 'This ConfigMap; no global policies.'} Unsaved edits count.
        </Box>
      </Box>
      <DataTable label="What would happen to each volume" rows={rows} columns={cols} rowKey={r => r.key} initialSort={{ id: 'pvc', dir: 'asc' }} />
    </Panel>
  );
}
