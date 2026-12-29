/*
 * The restore wizard (/backup/restores/new?backup=<name>, or ?schedule=<name>
 * for the newest completed backup of a schedule; &namespace=<ns> chooses
 * that namespace, as "Restore this VM" and a namespace's page do). The band is the mapping:
 * the backup's namespaces on the left, where they go on the right, what
 * exists there. Four questions in plain words (what, where, objects that
 * exist, volumes), then the full form of every Restore field and its YAML,
 * prefilled. Before anything is created, Cellar looks for the objects that
 * exist where they would go, and for the storage the volumes need.
 */

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { useArtifact } from '../../api/artifacts';
import { useDurability, useNow, usePlaces } from '../../api/derived';
import { readItems, useVelero } from '../../api/velero';
import { resourceListOf, resourceRows } from '../../model/artifacts';
import { prune } from '../../model/backupSpec';
import { WHERE_WORDS } from '../../model/durability';
import { count, dateTime, relative } from '../../model/format';
import { labelValue, nameProblem } from '../../model/names';
import { backupPhase, isBackupFinal, isRestorable } from '../../model/phase';
import { mappingRows, mappingWords, namespacesInList, RestoreChoices, restoreFromChoices, restoreName, restoreProblems, restoresClusterObjects, restoreSource, RestoreWhat, sourceNamespaces } from '../../model/restoreSpec';
import { backupTime } from '../../model/runs';
import { Backup, LABELS, Restore } from '../../model/types';
import { hrefFor, useNav, ViewProps } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { Column, DataTable } from '../../ui/DataTable';
import { DetailsSwitch, Field, KeyValueInput, ListInput, RadioRows, Step, TextInput, YamlInput } from '../../ui/form';
import { Action, Empty, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { RESTORE_REASON } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { artifactContext } from '../backups/actions';
import { clusterWideWords, ConflictReport, findObjectConflicts, foundIn, snapshotDrivers, storageNeeds } from './conflicts';
import { MappingBand, targetNote } from './MappingBand';
import { RestoreForm } from './RestoreForm';
import { RestoreWaitNote, useRestoreWaits, waitConsequences } from './WaitCheck';

/** Choose the backup first, when the wizard is opened without one. */
function PickBackup() {
  const t = useTokens();
  const v = useVelero();
  const history = useHistory();
  const now = useNow(30_000);
  const places = usePlaces();
  const rows = v.backups.items.filter(isRestorable).sort((a, b) => backupTime(b) - backupTime(a));
  const cols: Column<Backup>[] = [
    { id: 'name', header: 'Backup', sort: b => b.metadata.name, cell: b => <Mono>{b.metadata.name}</Mono>, width: 320 },
    { id: 'result', header: 'Result', sort: b => backupPhase(b).word, cell: b => <StateLabel tone={backupPhase(b).tone}>{backupPhase(b).word}</StateLabel> },
    { id: 'at', header: 'Taken', sort: b => backupTime(b), cell: b => <span title={dateTime(backupTime(b), now)}>{relative(backupTime(b), now)}</span> },
    { id: 'by', header: 'Made by', sort: b => b.metadata.labels?.[LABELS.scheduleName] ?? '', cell: b => (b.metadata.labels?.[LABELS.scheduleName] ? <Mono>{b.metadata.labels[LABELS.scheduleName]}</Mono> : <Box component="span" sx={{ color: t.muted }}>by hand</Box>), minWidth: 700 },
    { id: 'where', header: 'Where', sort: b => b.spec?.storageLocation ?? '', cell: b => `${b.spec?.storageLocation ?? '—'}: ${WHERE_WORDS[places.get(b.spec?.storageLocation ?? '')?.where ?? 'unknown'].toLowerCase()}`, minWidth: 900 },
  ];
  return (
    <Page title="Restore" subtitle="Choose the backup to restore from: its namespaces, objects and volumes come back as they were when it was taken.">
      <Panel dense title="Backups you can restore from">
        <DataTable
          label="Backups you can restore from"
          rows={rows}
          columns={cols}
          rowKey={b => b.metadata.name}
          initialSort={{ id: 'at', dir: 'desc' }}
          onOpen={b => history.push(hrefFor('restores', 'new', undefined, undefined, { backup: b.metadata.name }))}
          empty={v.backups.loaded ? <Empty icon="mdi:archive-off-outline" title="No completed backup">A restore needs a backup that completed, fully or partially.</Empty> : null}
        />
      </Panel>
    </Page>
  );
}

function whatOk(w: RestoreWhat) {
  return w.kind === 'all' || (w.kind === 'namespaces' ? w.namespaces.length > 0 : Object.keys(w.labels).length > 0);
}

export function RestoreWizard({ query }: ViewProps) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const now = useNow(30_000);
  const backupParam = query.get('backup') ?? '';
  const scheduleParam = query.get('schedule') ?? '';
  const namespaceParam = query.get('namespace') ?? '';
  const sourceSpec = scheduleParam ? { scheduleName: scheduleParam } : { backupName: backupParam };
  const b = restoreSource(sourceSpec, v.backups.items);
  const [choices, setChoices] = React.useState<RestoreChoices>({ backup: backupParam, schedule: scheduleParam || undefined, what: namespaceParam ? { kind: 'namespaces', namespaces: [namespaceParam] } : { kind: 'all' }, mapping: {}, existing: 'none', volumes: true });
  const [renamed, setRenamed] = React.useState(false);
  const [step, setStep] = React.useState<'simple' | 'full'>('simple');
  const [draft, setDraft] = React.useState<Restore | null>(null);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  const ctx = b ? artifactContext(v, b) : null;
  const readable = !!b && isBackupFinal(b) && b.status?.phase !== 'FailedValidation';
  const list = useArtifact(ctx, 'BackupResourceList', b?.metadata.name ?? '', readable);
  const infos = useArtifact(ctx, 'BackupVolumeInfos', b?.metadata.name ?? '', readable);
  const durability = useDurability(b);
  const counts = React.useMemo(() => (list.data?.json ? namespacesInList(resourceListOf(list.data.json)) : null), [list.data]);
  const sources = sourceNamespaces(b, counts);
  const clusterNs = v.namespaces.items.map(n => n.metadata.name);
  const spec: Restore['spec'] = step === 'full' && draft ? draft.spec : restoreFromChoices({ ...choices, mapping: renamed ? choices.mapping : {} }, { name: 'x', namespace: v.ns }).spec;
  const rows = mappingRows(sources.names, counts, spec, clusterNs);

  // Objects that exist where they would go: one check per mapping.
  const [report, setReport] = React.useState<ConflictReport | null>(null);
  const [checking, setChecking] = React.useState(false);
  const targets = rows.filter(r => r.restored && r.exists);
  // Cluster-wide objects keep their names whatever the mapping: checked when the restore brings them back.
  const clusterScoped = restoresClusterObjects(spec);
  const mapped = Object.entries(spec?.namespaceMapping ?? {}).some(([a, b]) => b && a !== b);
  const sig = JSON.stringify([targets.map(r => `${r.source}>${r.target}`), !!list.data, clusterScoped]);
  React.useEffect(() => {
    // A new mapping: the last report answers for the last mapping only, so it goes before the new check runs
    // (a target it never covered must not read "none of these objects are there").
    setReport(null);
    if (!list.data?.json || (!targets.length && !clusterScoped)) {
      setChecking(false);
      return;
    }
    let alive = true;
    // Replaced by the next check (or the page left): its queued lists are dropped and those in flight aborted.
    const stop = new AbortController();
    setChecking(true);
    const map = new Map(rows.map(r => [r.source, r.restored ? r.target : null]));
    findObjectConflicts(resourceRows(resourceListOf(list.data.json)), ns => map.get(ns) ?? null, new Set(clusterNs), { clusterScoped, signal: stop.signal }).then(
      r => {
        if (!alive) return;
        setReport(r);
        setChecking(false);
      },
      () => alive && setChecking(false)
    );
    return () => {
      alive = false;
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const found = (ns: string) => foundIn(report, ns);
  // Mapping renames namespaces only: "Update them" then changes the originals' cluster-wide objects.
  const updatesOriginals = mapped && spec?.existingResourcePolicy === 'update' && clusterScoped;
  const mine = (l: { metadata: { labels?: Record<string, string> } }[]) => l.filter(o => o.metadata.labels?.[LABELS.backupName] === labelValue(b?.metadata.name ?? ''));
  const needs = storageNeeds(mine(readItems(v.dataUploads) ?? []) as any, snapshotDrivers(infos.data?.json), v.storageClasses.items);
  const missing = needs.filter(n => !n.present);
  // Volumes nothing will use, on a class that binds at first use: the restore waits for them.
  const waits = useRestoreWaits(b, spec, step === 'full' ? draft?.metadata.labels : undefined, list, infos);
  // Namespaces chosen (or asked for in the link) that the backup does not hold, once its resource list is read.
  const absent = sources.known && choices.what.kind !== 'all' ? choices.what.namespaces.filter(n => !sources.names.includes(n)) : [];

  if (!backupParam && !scheduleParam) return <PickBackup />;
  if (!b) {
    if (!v.backups.loaded) return <Page>{null}</Page>;
    return (
      <Page>
        <Empty icon="mdi:archive-off-outline" title={scheduleParam ? `${scheduleParam} has no completed backup` : `No backup ${backupParam}`} action={<LinkAction to={hrefFor('restores', 'new')}>Choose another backup</LinkAction>}>
          {scheduleParam ? 'A restore from a schedule takes its newest completed backup: there is none yet.' : 'It may have expired, or been deleted.'}
        </Empty>
      </Page>
    );
  }

  const vol = durability?.volumes;
  const volumeLine = vol
    ? [
        vol.snapshots ? `${count(vol.snapshots, 'volume')} from snapshots in this cluster's storage: each is filled when a pod first uses its claim, after the restore completes` : '',
        vol.copied ? `${count(vol.copied, 'volume')} copied back from ${b.spec?.storageLocation ?? 'the location'} by the node agents` : '',
        vol.files ? `${count(vol.files, 'volume')} copied back as files when their pods start` : '',
        vol.native ? `${count(vol.native, 'volume')} from provider snapshots` : '',
      ].filter(Boolean)
    : [];
  const restoring = rows.filter(r => r.restored);
  const existing = restoring.filter(r => r.exists);
  // A namespace the link asked for and the backup does not hold is not a green light either.
  const tone = !isRestorable(b) ? 'err' : existing.length || absent.length ? 'warn' : 'ok';
  const headline = scheduleParam ? `Restore the newest backup of ${scheduleParam}` : `Restore ${b.metadata.name}`;
  const lines: React.ReactNode[] = [
    `${scheduleParam ? `Today that is ${b.metadata.name}, taken` : 'Taken'} ${dateTime(backupTime(b), now)} (${relative(backupTime(b), now)}), ${backupPhase(b).word.toLowerCase()}, from ${b.spec?.storageLocation ?? 'its location'}.`,
    restoring.length ? `${count(restoring.length, 'namespace')}: ${mappingWords(spec, sources.names)}.` : '',
    volumeLine.length ? `Volumes: ${volumeLine.join('; ')}.` : '',
  ];

  const problems = draft ? restoreProblems(draft.spec, { backups: v.backups.items, locations: v.locations.items, schedules: v.schedules.items }) : [];
  const problem = (field: string) => problems.find(p => p.field === field)?.text ?? null;
  const badName = draft ? nameProblem(draft.metadata.name) : null;
  const taken = !!draft && v.restores.items.some(r => r.metadata.name === draft.metadata.name);
  const next = () => {
    const r = restoreFromChoices({ ...choices, mapping: renamed ? choices.mapping : {} }, { name: restoreName(scheduleParam || b.metadata.name, Date.now()), namespace: v.ns });
    setDraft(r);
    setStep('full');
  };
  const create = () => {
    if (!draft) return;
    const obj = prune({ ...draft, metadata: { ...draft.metadata, namespace: v.ns } }) as Restore;
    const s = obj.spec ?? {};
    previewChange({
      title: `Restore ${s.backupName ?? `the newest backup of ${s.scheduleName}`}`,
      op: 'create',
      after: obj,
      action: 'Restore',
      warning: "Velero's server account, a cluster administrator, creates what the backup holds where this restore says.",
      consequences: [
        `${mappingWords(s)}.`,
        s.existingResourcePolicy === 'update' ? 'Objects that exist are updated to match the backup.' : 'Objects that exist are left as they are, each with a warning.',
        s.restorePVs === false ? 'Volumes come back empty: only their definitions are restored.' : volumeLine.length ? `Volumes: ${volumeLine.join('; ')}.` : 'The backup holds no volume data.',
        ...(report?.conflicts.length ? [`${report.conflicts.reduce((n, c) => n + c.names.length, 0)} objects of the backup exist where they would go.`] : []),
        ...(updatesOriginals ? ["Cluster-wide objects of the backup that exist (CRDs, cluster roles) are updated too: namespace mapping does not rename them, so they are the originals' own."] : []),
        ...waitConsequences(waits),
        ...(missing.length ? [`This cluster lacks ${missing.map(m => (m.what === 'class' ? `the storage class ${m.name}` : `a storage class of ${m.name}`)).join(', ')}: those volumes cannot be created as they were.`] : []),
      ],
      until: { type: 'phase', kind: 'Restore', namespace: v.ns, name: obj.metadata.name, done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'], missingMs: 60_000 },
      onDone: () => nav.go('restores', obj.metadata.name),
    });
  };

  return (
    <Page>
      <MappingBand
        label="The mapping: where each namespace of the backup goes"
        headline={headline}
        tone={tone}
        lines={lines}
        rows={rows}
        known={sources.known}
        notes={r => targetNote(r, spec?.existingResourcePolicy, r.exists ? found(r.target) : undefined)}
        footer={
          !sources.known && list.error
            ? "Cellar could not read the backup's resource list: the namespaces above are those its spec names."
            : checking
            ? 'Looking for the objects that exist where they would go…'
            : 'Cluster objects the namespaced ones need (persistent volumes, CRDs) are restored with them unless left out.'
        }
      />

      {!!(report?.conflicts.length || report?.unknown.length || missing.length || needs.length || updatesOriginals || waits.warning || waits.unsure.length) && (
        <Panel title="Before you restore">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, fontSize: t.type.body }}>
            {updatesOriginals && (
              <Box>
                <StateLabel tone="err" wrap>
                  Update them to match the backup also changes cluster-wide objects: namespace mapping renames namespaces only, so the backup&apos;s CRDs, cluster roles and
                  bindings that exist are the originals&apos; own, and Velero patches them.
                </StateLabel>
                <Box sx={{ color: t.muted, fontSize: t.type.small, pl: 2.25 }}>
                  {checking ? 'Cellar is looking for them.' : clusterWideWords(report)} To leave the originals as they are, keep existing objects as they are, or restore some namespaces only (Velero then leaves cluster objects out).
                </Box>
              </Box>
            )}
            <RestoreWaitNote w={waits} />
            {report && report.conflicts.length > 0 && (
              <Box>
                <StateLabel tone="warn">
                  {report.conflicts.reduce((n, c) => n + c.names.length, 0)} objects of the backup exist where they would go: Velero {spec?.existingResourcePolicy === 'update' ? 'updates them' : 'skips them'}.
                </StateLabel>
                <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 3, color: t.muted, fontSize: t.type.small }}>
                  {report.conflicts.slice(0, 12).map(c => (
                    <li key={`${c.gvk}/${c.namespace}`}>
                      {c.namespace ? (
                        <>
                          {c.kind} in <Mono>{c.namespace}</Mono>
                        </>
                      ) : (
                        `${c.kind} (cluster-wide)`
                      )}
                      : {c.names.slice(0, 6).join(', ')}
                      {c.names.length > 6 ? ` and ${c.names.length - 6} more` : ''}
                    </li>
                  ))}
                </Box>
                {spec?.existingResourcePolicy !== 'update' && <Box sx={{ color: t.muted, fontSize: t.type.small, mt: 0.5 }}>To get a clean copy next to them, restore into new names.</Box>}
              </Box>
            )}
            {report && report.unknown.length > 0 && <Box sx={{ color: t.muted, fontSize: t.type.small }}>Not checked: {report.unknown.join('; ')}.</Box>}
            {needs.map(n => (
              <Box key={`${n.what}/${n.name}`}>
                <StateLabel tone={n.present ? 'ok' : 'err'}>
                  {n.what === 'class' ? `Storage class ${n.name}` : `A storage class of the CSI driver ${n.name}`}: {n.present ? 'in this cluster' : 'not in this cluster'}
                </StateLabel>
                <Box sx={{ color: t.muted, fontSize: t.type.small, pl: 2.25 }}>
                  For {n.volumes.join(', ')}.{' '}
                  {!n.present && (
                    <>
                      Map it to a class of this cluster with the <RLink to={hrefFor('restores', 'modifiers', undefined, undefined, { show: 'change-storage-class' })}>storage class mapping</RLink>, or a resource modifier.
                    </>
                  )}
                </Box>
              </Box>
            ))}
            {!needs.length && readable && !infos.loading && <Box sx={{ color: t.muted, fontSize: t.type.small }}>Storage: cannot tell which classes the volumes need (the backup does not name them, or its volume details could not be read).</Box>}
          </Box>
        </Panel>
      )}

      {step === 'simple' ? (
        <Panel>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <Step n={1} title="What to restore">
              <RadioRows<RestoreWhat['kind']>
                name="restore-what"
                label="What to restore"
                value={choices.what.kind}
                onChange={k => setChoices({ ...choices, what: k === 'all' ? { kind: 'all' } : k === 'namespaces' ? { kind: 'namespaces', namespaces: [] } : { kind: 'labels', labels: {}, namespaces: [] } })}
                choices={[
                  { value: 'all', title: 'Everything in the backup', text: sources.names.length ? `Its ${count(sources.names.length, 'namespace')}: ${sources.names.join(', ')}.` : undefined },
                  {
                    value: 'namespaces',
                    title: 'Some namespaces',
                    extra:
                      choices.what.kind === 'namespaces' ? (
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                          <ListInput id="restore-ns" value={choices.what.namespaces} onChange={x => setChoices({ ...choices, what: { kind: 'namespaces', namespaces: x ?? [] } })} options={sources.names} placeholder="Choose namespaces" />
                          {absent.length > 0 && (
                            <StateLabel tone="warn">
                              {`${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} not in this backup`}
                              {sources.names.length ? `: it holds ${sources.names.join(', ')}.` : '.'}
                            </StateLabel>
                          )}
                        </Box>
                      ) : undefined,
                  },
                  {
                    value: 'labels',
                    title: 'Some apps, by label',
                    extra:
                      choices.what.kind === 'labels' ? (
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <KeyValueInput value={choices.what.labels} onChange={x => setChoices({ ...choices, what: { ...(choices.what as Extract<RestoreWhat, { kind: 'labels' }>), labels: x ?? {} } })} keyLabel="Label (app)" valueLabel="Value" />
                          <ListInput value={choices.what.namespaces} onChange={x => setChoices({ ...choices, what: { ...(choices.what as Extract<RestoreWhat, { kind: 'labels' }>), namespaces: x ?? [] } })} options={sources.names} placeholder="In every namespace of the backup" />
                        </Box>
                      ) : undefined,
                  },
                ]}
              />
            </Step>
            <Step n={2} title="Where">
              <RadioRows<'same' | 'new'>
                name="restore-where"
                label="Where"
                value={renamed ? 'new' : 'same'}
                onChange={x => {
                  setRenamed(x === 'new');
                  if (x === 'new' && !Object.keys(choices.mapping).length) setChoices({ ...choices, mapping: Object.fromEntries(sources.names.map(n => [n, `${n}-restored`])) });
                }}
                choices={[
                  { value: 'same', title: 'In the same namespaces', text: 'Where they were. What still exists there is not touched unless you choose to update it.' },
                  {
                    value: 'new',
                    title: 'In new namespaces, next to the originals',
                    text: "A copy to look at or to compare; the original namespaces are not touched. Cluster-wide objects (CRDs, cluster roles) keep their names: those that exist are left as they are, unless you choose to update them.",
                    extra: (
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 320px)', justifyContent: 'start', columnGap: 1.5, rowGap: 0.75, alignItems: 'center' }}>
                        {(choices.what.kind === 'namespaces' ? choices.what.namespaces : sources.names).map(n => (
                          <React.Fragment key={n}>
                            <Mono>{n}</Mono>
                            <TextField
                              size="small"
                              value={choices.mapping[n] ?? ''}
                              placeholder={n}
                              onChange={e => setChoices({ ...choices, mapping: { ...choices.mapping, [n]: e.target.value.trim() } })}
                              inputProps={{ 'aria-label': `New name of ${n}`, spellCheck: false, style: { fontFamily: t.font.mono } }}
                            />
                          </React.Fragment>
                        ))}
                        {!sources.names.length && <Box sx={{ gridColumn: '1 / -1', color: t.muted, fontSize: t.type.small }}>The namespaces of the backup are not known yet: name them in the full form.</Box>}
                      </Box>
                    ),
                  },
                ]}
              />
            </Step>
            <Step n={3} title="Objects that exist">
              <RadioRows<'none' | 'update'>
                name="restore-existing"
                label="Objects that exist"
                value={choices.existing}
                onChange={x => setChoices({ ...choices, existing: x })}
                choices={[
                  { value: 'none', title: 'Leave them as they are', text: "Velero's default: an object that exists is skipped, with a warning." },
                  { value: 'update', title: 'Update them to match the backup', text: 'Velero patches them. Volume data in existing claims is not replaced by this.' },
                ]}
              />
            </Step>
            <Step n={4} title="Volumes">
              <RadioRows<'yes' | 'no'>
                name="restore-volumes"
                label="Volumes"
                value={choices.volumes ? 'yes' : 'no'}
                onChange={x => setChoices({ ...choices, volumes: x === 'yes' })}
                choices={[
                  { value: 'yes', title: 'Restore their data', text: volumeLine.length ? `${volumeLine.join('; ')}.` : 'The backup holds no volume data: nothing more to restore.' },
                  { value: 'no', title: 'Only their definitions', text: 'The claims come back empty.' },
                ]}
              />
            </Step>
            <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, pt: 2 }}>
              <LinkAction to={hrefFor('restores')} variant="text">
                Cancel
              </LinkAction>
              <Action variant="contained" onClick={next} reason={!whatOk(choices.what) ? 'Choose what to restore' : absent.length ? `${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} not in this backup` : null}>
                Review every setting
              </Action>
            </Box>
          </Box>
        </Panel>
      ) : (
        draft && (
          <Panel dense title="Every setting" actions={<DetailsSwitch />}>
            <Box sx={{ px: 2, pt: 1 }}>
              <Field label="Name" field="metadata.name" problem={badName ?? (taken ? 'A restore with this name exists.' : null)}>
                <TextInput value={draft.metadata.name} onChange={x => setDraft({ ...draft, metadata: { ...draft.metadata, name: x ?? '' } })} mono width={420} />
              </Field>
            </Box>
            <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
              <Tab value="form" label="Form" />
              <Tab value="yaml" label="YAML" />
            </Tabs>
            <Box sx={{ px: 2, pb: 2 }}>
              {tab === 'form' ? (
                <RestoreForm value={draft} onChange={setDraft} sources={sources.names} problem={problem} />
              ) : (
                <Box sx={{ pt: 2 }}>
                  <YamlInput label="The Restore as YAML" rows={24} value={draft} onChange={x => x && typeof x === 'object' && (x as Restore).metadata && setDraft(x as Restore)} />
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
              <Action onClick={() => setStep('simple')}>Back to the questions</Action>
              <LinkAction to={hrefFor('restores')} variant="text">
                Cancel
              </LinkAction>
              <Action
                variant="contained"
                icon="mdi:backup-restore"
                onClick={create}
                reason={v.permissions.createRestore === false ? RESTORE_REASON : badName ?? (taken ? 'Choose another name' : problems.length ? 'Fix the problems first' : null)}
              >
                Restore
              </Action>
            </Box>
          </Panel>
        )
      )}
      {v.permissions.createRestore === false && <Notice tone="idle">{RESTORE_REASON}.</Notice>}
    </Page>
  );
}
