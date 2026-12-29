/*
 * Node agent settings: the ConfigMap the node agent's flag
 * --node-agent-configmap names (one data key of JSON), every key Velero
 * 1.19 reads, in a form and as JSON, Velero's type checks before Save
 * (a wrong type stops the node agents), what changes per node, then
 * "Restart node agents": the node agent reads the ConfigMap only when it
 * starts, so the DaemonSet's pod template gets the annotation
 * kubectl.kubernetes.io/restartedAt, as `kubectl rollout restart` does.
 *
 * Without the flag the node agents read no ConfigMap: the screen says who
 * sets the flag, and still edits a ConfigMap by name so it is ready when
 * the flag names it.
 */

import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import React from 'react';
import { readItems, useVelero } from '../../api/velero';
import { dateTime, lowerFirst } from '../../model/format';
import { nameProblem } from '../../model/names';
import {
  BackupPVC,
  concurrencyFor,
  isEmpty,
  LabelSelectorJson,
  NODE_AGENT_DEFAULTS,
  NodeAgentConfig,
  nodeAgentJson,
  nodeAgentProblems,
  parseNodeAgentConfig,
  prepareQueueOf,
  selectorWords,
} from '../../model/nodeAgentConfig';
import { ignoreBindingWords } from '../../model/restoreWait';
import { Obj } from '../../model/types';
import { hrefFor, useNav } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { DetailsSwitch, Field, FormSection, KeyValueInput, ListInput, NumberInput, SelectInput, TextInput, YamlInput } from '../../ui/form';
import { Action, IconAction, LinkAction, Mono, Notice, Page, Panel } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { ADMIN, asConfigMap, Checks, Footnote, newConfigMap, RawText, useConfigMapRights, writeConfigMap } from '../server/cm';
import { FlagNote } from '../server/owner';

export const RESTART_ROLE = 'Your role cannot restart the node agents (cellar-admin)';
const RESTARTED_AT = 'kubectl.kubernetes.io/restartedAt';

/** Opens the change preview that restarts the node agents (a pod-template annotation on the DaemonSet). */
export function restartNodeAgents(ds: Obj, now = new Date()): Promise<boolean> {
  const before = { ...ds, apiVersion: 'apps/v1', kind: 'DaemonSet' };
  const tpl = before.spec?.template ?? {};
  const after = {
    ...before,
    spec: { ...before.spec, template: { ...tpl, metadata: { ...(tpl.metadata ?? {}), annotations: { ...(tpl.metadata?.annotations ?? {}), [RESTARTED_AT]: now.toISOString() } } } },
  };
  return previewChange({
    title: 'Restart the node agents',
    op: 'update',
    before,
    after,
    action: 'Restart node agents',
    consequences: [
      'Kubernetes replaces the node agent pods node by node (the DaemonSet’s update strategy), as kubectl rollout restart does.',
      'Each node agent reads its settings ConfigMap when it starts: the new settings apply from then on.',
      'Copies in progress keep running in their data mover pods; the restarted node agent picks them up again, and one it cannot resume is canceled. Restart when nothing moves, to be safe.',
    ],
    note: 'Only this annotation changes; Velero’s installer owns the rest of the DaemonSet.',
  });
}

const sel = (labels?: Record<string, string>, base?: LabelSelectorJson): LabelSelectorJson => ({ ...(base ?? {}), matchLabels: labels });

export function NodeAgentSettings() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const flagName = v.nodeAgents.configMap;
  const cms = readItems(v.configMaps);
  const rights = useConfigMapRights();
  const [target, setTargetRaw] = React.useState<string>(nav.query.get('configmap') ?? flagName ?? '');
  const [touched, setTouched] = React.useState(!!nav.query.get('configmap'));
  const setTarget = (x: string) => {
    setTouched(true);
    setTargetRaw(x);
  };
  // The DaemonSet may be read after the first render: take the flag's name once it is known.
  React.useEffect(() => {
    if (!touched && flagName) setTargetRaw(flagName);
  }, [flagName, touched]);
  const [newName, setNewName] = React.useState('');
  const live = target ? cms?.find(c => c.metadata.name === target) ?? null : null;
  const creating = !live;
  const name = live ? live.metadata.name : target || newName;
  const [text, setText] = React.useState<string | null>(null);
  const [key, setKey] = React.useState('node-agent-config.json');
  React.useEffect(() => {
    if (!cms) return;
    if (live) {
      const [k, val] = Object.entries((live.data ?? {}) as Record<string, string>)[0] ?? ['node-agent-config.json', '{}'];
      setKey(k);
      setText(val);
    } else setText(nodeAgentJson({ loadConcurrency: { globalConfig: NODE_AGENT_DEFAULTS.concurrency } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, !!cms, live?.metadata.resourceVersion]);
  const [tab, setTab] = React.useState<'form' | 'json'>('form');
  const ds = (readItems(v.daemonSets) ?? []).find(d => d.metadata.name === 'node-agent') ?? null;
  if (text === null) return <Page title="Node agent settings">{null}</Page>;

  let value: NodeAgentConfig | null = null;
  let parseError: string | null = null;
  try {
    const x = JSON.parse(text);
    if (x && typeof x === 'object' && !Array.isArray(x)) value = x;
    else parseError = 'The settings must be a JSON object';
  } catch (e) {
    parseError = `Not valid JSON: ${(e as Error).message}`;
  }
  const checks = value ? nodeAgentProblems(value) : { problems: [parseError ?? 'Not valid'], notes: [] };
  const liveParsed = live ? parseNodeAgentConfig(live) : null;
  const twoKeys = !!live && Object.keys(live.data ?? {}).length > 1;
  const c: NodeAgentConfig = value ?? {};
  const set = (patch: Partial<NodeAgentConfig>) => setText(nodeAgentJson({ ...c, ...patch }));
  const dirty = !live || (live.data ?? {})[key] !== text || twoKeys;
  const badName = creating && name ? nameProblem(name) ?? (cms?.some(x => x.metadata.name === name) ? 'A ConfigMap with this name exists.' : null) : null;
  const read = name && name === flagName;
  const ignores = c.restorePVC?.ignoreDelayBinding === true && liveParsed?.value?.restorePVC?.ignoreDelayBinding !== true;

  const save = () =>
    writeConfigMap({
      title: live ? `Save the node agent settings ${name}` : `Create the node agent settings ${name}`,
      before: live,
      after: live ? asConfigMap({ ...live, data: { [key]: text } }) : newConfigMap(name, v.ns, { [key]: text }),
      consequences: [
        ...(read
          ? ['The node agents read it only when they start: restart them to apply it (Restart node agents, below).', 'Cellar checked the types as Velero does: the node agents will start with it.']
          : ['The node agents do not read it until their --node-agent-configmap flag names it.']),
        ...(ignores ? [`Ignore delayed binding: ${lowerFirst(ignoreBindingWords(readItems(v.vms), readItems(v.pvcs), readItems(v.storageClasses), readItems(v.nodes)?.length ?? null).text)}`] : []),
      ],
      onDone: () => (creating ? setTarget(name) : undefined),
    });

  const nodes = v.nodes.items;
  const before = liveParsed?.value ?? null;
  return (
    <Page
      title="Node agent settings"
      subtitle={
        <>
          How the node agents run data movers: how many at once, where, with which resources and backup volumes. <FlagNote flag="node-agent-configmap" value={flagName} nodeAgent />
        </>
      }
      actions={
        <LinkAction to={hrefFor('movement')} variant="text">
          Back to Data movement
        </LinkAction>
      }
    >
      {!flagName && (
        <Notice tone="idle" title="The node agents read no settings ConfigMap">
          They run with Velero&apos;s defaults: one transfer at a time per node, five prepared at once, no backup volume settings. You can prepare a ConfigMap here; the node agents use
          it once their flag names it.
        </Notice>
      )}
      {flagName && cms && !cms.some(x => x.metadata.name === flagName) && (
        <Notice tone="err" title={`The ConfigMap ${flagName} does not exist`}>
          The node agent&apos;s flag names it, so a node agent that starts now fails. Create it here.
        </Notice>
      )}
      <Panel dense title="Settings" actions={<DetailsSwitch />}>
        <Box sx={{ px: 2, pt: 1 }}>
          <Field label="ConfigMap" field="metadata.name" problem={badName} help={read ? 'The one the node agents read.' : flagName ? `The node agents read ${flagName}, not this one.` : undefined}>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
              <TextField select size="small" value={target} onChange={e => setTarget(e.target.value)} sx={{ minWidth: 280 }} SelectProps={{ displayEmpty: true }}>
                {flagName && <MenuItem value={flagName}>{flagName} (named by the flag)</MenuItem>}
                {(cms ?? [])
                  .filter(x => x.metadata.name !== flagName && Object.keys(x.data ?? {}).length === 1 && /^\s*\{/.test(String(Object.values(x.data ?? {})[0])) && x.metadata.name !== v.server.configMaps.repoMaintenance && x.metadata.name !== v.server.configMaps.backupRepository)
                  .map(x => (
                    <MenuItem key={x.metadata.name} value={x.metadata.name}>
                      {x.metadata.name}
                    </MenuItem>
                  ))}
                <MenuItem value="">A new ConfigMap</MenuItem>
              </TextField>
              {!target && <TextInput value={newName || undefined} onChange={x => setNewName(x ?? '')} placeholder="velero-node-agent" mono width={260} />}
            </Box>
          </Field>
        </Box>
        {twoKeys && (
          <Box sx={{ px: 2 }}>
            <Notice tone="err" title="More than one data key">
              The node agent does not start with it. Saving keeps only {key}.
            </Notice>
          </Box>
        )}
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or JSON" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Form" />
          <Tab value="json" label="JSON" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'json' ? (
            <Box sx={{ pt: 1 }}>
              <RawText value={text} onChange={setText} label={`The JSON of ${key}`} rows={20} />
            </Box>
          ) : !value ? (
            <Notice tone="err" title="The JSON does not parse" sx={{ mt: 1 }}>
              {parseError}. Fix it in the JSON tab.
            </Notice>
          ) : (
            <SettingsForm c={c} set={set} />
          )}
        </Box>
        <Box sx={{ px: 2, py: 1.5, borderTop: `1px solid ${t.rule}`, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          <Checks problems={checks.problems} notes={checks.notes} ok="The node agents start with these settings." />
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Action onClick={() => setText(live ? (live.data ?? {})[key] ?? '{}' : nodeAgentJson({}))} reason={!dirty ? 'Nothing changed' : null}>
              Discard changes
            </Action>
            <Action
              variant="contained"
              icon="mdi:content-save-outline"
              onClick={save}
              reason={rights[live ? 'update' : 'create'] === false ? ADMIN : !name ? 'Name the ConfigMap' : badName ?? (checks.problems.length ? 'The node agents would not start: fix the problems first' : !dirty ? 'Nothing changed' : null)}
            >
              {live ? 'Save' : 'Create'}
            </Action>
          </Box>
        </Box>
      </Panel>
      {value && nodes.length > 0 && (
        <Panel title="What changes per node">
          <Box component="table" sx={{ borderCollapse: 'collapse', fontSize: t.type.body, '& td, & th': { py: 0.5, pr: 3, textAlign: 'left' }, '& th': { color: t.muted, fontWeight: 600, fontSize: t.type.small } }}>
            <thead>
              <tr>
                <th>Node</th>
                <th>Copies at once, now</th>
                <th>With these settings</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map(n => {
                const a = concurrencyFor(read ? before : null, n.metadata.labels ?? {});
                const b = concurrencyFor(c, n.metadata.labels ?? {});
                return (
                  <tr key={n.metadata.name}>
                    <td>
                      <Mono>{n.metadata.name}</Mono>
                    </td>
                    <td>{a}</td>
                    <td style={{ fontWeight: a !== b ? 600 : undefined }}>{b}</td>
                  </tr>
                );
              })}
              <tr>
                <td>Prepared at once (every node)</td>
                <td>{prepareQueueOf(read ? before : null)}</td>
                <td>{prepareQueueOf(c)}</td>
              </tr>
            </tbody>
          </Box>
          {!read && <Box sx={{ mt: 1, fontSize: t.type.small, color: t.muted }}>&quot;Now&quot; is Velero&apos;s defaults: the node agents do not read this ConfigMap.</Box>}
        </Panel>
      )}
      <Panel title="Restart node agents">
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <Box sx={{ flex: 1, minWidth: 260, fontSize: t.type.body, color: t.muted, maxWidth: '75ch' }}>
            The node agents read their settings only when they start. After saving, restart them: Kubernetes replaces the pods node by node. {ds?.spec?.template?.metadata?.annotations?.[RESTARTED_AT] ? `Last restart asked ${dateTime(Date.parse(ds.spec.template.metadata.annotations[RESTARTED_AT]), Date.now())}.` : ''}
          </Box>
          <Action
            icon="mdi:restart"
            onClick={() => ds && restartNodeAgents(ds)}
            reason={!ds ? 'No node-agent DaemonSet' : v.permissions.restartNodeAgents === false ? RESTART_ROLE : checks.problems.length && read ? 'The settings would stop the node agents: fix them first' : null}
          >
            Restart node agents
          </Action>
        </Box>
      </Panel>
    </Page>
  );
}

/* --------------------------------------------------------------- form */

function SettingsForm({ c, set }: { c: NodeAgentConfig; set: (p: Partial<NodeAgentConfig>) => void }) {
  const t = useTokens();
  const v = useVelero();
  const lc = c.loadConcurrency ?? {};
  const scs = v.storageClasses.items.map(s => s.metadata.name);
  const res = c.podResources ?? {};
  const setRes = (k: keyof typeof res, x?: string) => set({ podResources: { ...res, [k]: x } });
  const bp = c.backupPVC ?? {};
  const setBp = (sc: string, b: BackupPVC | undefined) => {
    const next = { ...bp };
    if (b) next[sc] = b;
    else delete next[sc];
    set({ backupPVC: next });
  };
  const [newSc, setNewSc] = React.useState<string | undefined>();
  const rp = c.restorePVC ?? {};
  const split = ignoreBindingWords(readItems(v.vms), readItems(v.pvcs), readItems(v.storageClasses), readItems(v.nodes)?.length ?? null);
  return (
    <Box>
      <FormSection title="How many at once" intro="Each node copies this many volumes at a time (1 by default); a node matching a rule gets the smallest matching number.">
        <Field label="Per node" field="loadConcurrency.globalConfig">
          <NumberInput value={lc.globalConfig} onChange={x => set({ loadConcurrency: { ...lc, globalConfig: x } })} />
        </Field>
        <Field label="Prepared at once" field="loadConcurrency.prepareQueueLength" help="How many transfers may be getting their volume and data mover pod ready at once, in the whole cluster (5 by default).">
          <NumberInput value={lc.prepareQueueLength} onChange={x => set({ loadConcurrency: { ...lc, prepareQueueLength: x } })} />
        </Field>
        <Field label="Rules for some nodes" field="loadConcurrency.perNodeConfig[]">
          <SelectorList
            items={(lc.perNodeConfig ?? []).map(r => ({ sel: r.nodeSelector, extra: r.number }))}
            onChange={items => set({ loadConcurrency: { ...lc, perNodeConfig: items.map(i => ({ nodeSelector: i.sel, number: Number(i.extra) || 1 })) } })}
            extraLabel="At once"
            numeric
          />
        </Field>
      </FormSection>
      <FormSection title="Where data movers run" intro="Data mover pods run only on nodes matching the first rule for their source StorageClass (or the first rule without one). Velero 1.19 also keeps a node-local volume's mover on its node.">
        <Field label="Node rules" field="loadAffinity[]">
          <SelectorList
            items={(c.loadAffinity ?? []).map(r => ({ sel: r.nodeSelector, extra: r.storageClass }))}
            onChange={items => set({ loadAffinity: items.map(i => ({ nodeSelector: i.sel, ...(i.extra ? { storageClass: String(i.extra) } : {}) })) })}
            extraLabel="For StorageClass (optional)"
            options={scs}
          />
        </Field>
      </FormSection>
      <FormSection title="Data mover pods">
        <Field label="Resources" field="podResources" help="Requests and limits of each data mover pod; empty: none.">
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 160px))' }, gap: 1 }}>
            {(
              [
                ['cpuRequest', 'CPU request'],
                ['cpuLimit', 'CPU limit'],
                ['memoryRequest', 'Memory request'],
                ['memoryLimit', 'Memory limit'],
                ['ephemeralStorageRequest', 'Scratch disk request'],
                ['ephemeralStorageLimit', 'Scratch disk limit'],
              ] as const
            ).map(([k, label]) => (
              <TextField key={k} size="small" label={label} value={res[k] ?? ''} onChange={e => setRes(k, e.target.value || undefined)} inputProps={{ spellCheck: false, style: { fontFamily: t.font.mono } }} />
            ))}
          </Box>
        </Field>
        <Field label="Priority class" field="priorityClassName">
          <TextInput value={c.priorityClassName} onChange={x => set({ priorityClassName: x })} mono width={280} />
        </Field>
        <Field label="Labels" field="podLabels">
          <KeyValueInput value={c.podLabels} onChange={x => set({ podLabels: x })} />
        </Field>
        <Field label="Annotations" field="podAnnotations">
          <KeyValueInput value={c.podAnnotations} onChange={x => set({ podAnnotations: x })} />
        </Field>
        <Field label="Tolerations" field="tolerations" help="Added to the data mover pods (Velero 1.19); as YAML: key, operator, value, effect.">
          <YamlInput label="Tolerations as YAML" rows={3} value={c.tolerations} onChange={x => set({ tolerations: Array.isArray(x) ? (x as NodeAgentConfig['tolerations']) : undefined })} />
        </Field>
        <Field
          label="Privileged file copy pods"
          field="privilegedFsBackup"
          help="File copy pods mount the node’s pod volumes; on SELinux-enforcing nodes (Fedora, RHEL, k4all) they need to be privileged to read them."
        >
          <FormControlLabel control={<Checkbox size="small" checked={!!c.privilegedFsBackup} onChange={e => set({ privilegedFsBackup: e.target.checked || undefined })} />} label={<Box sx={{ fontSize: t.type.body }}>Run file copy pods privileged</Box>} />
        </Field>
      </FormSection>
      <FormSection
        title="Backup volumes, per source StorageClass"
        intro="For Snapshot and copy, Velero makes a volume from the snapshot (the backup volume) and mounts it in the data mover pod. Per StorageClass of the source volume:"
      >
        {Object.entries(bp).map(([sc, b]) => (
          <BackupPvcBlock key={sc} sc={sc} b={b} scs={scs} onChange={x => setBp(sc, x)} />
        ))}
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 1 }}>
          <SelectInput value={newSc} onChange={setNewSc} options={scs.filter(s => !(s in bp)).map(s => ({ value: s, label: s }))} empty="Source StorageClass" />
          <Action icon="mdi:plus" onClick={() => newSc && (setBp(newSc, {}), setNewSc(undefined))} reason={!newSc ? 'Choose a StorageClass' : null}>
            Add settings for it
          </Action>
        </Box>
      </FormSection>
      <FormSection title="Restore volumes" intro="For restores of copied snapshots: the volume Velero writes into before handing it to the claim.">
        <Field label="Ignore delayed binding" field="restorePVC.ignoreDelayBinding" help="Bind the restore volume at once even with a WaitForFirstConsumer class: the fix when a pod with both kinds of claims stalls a restore.">
          <FormControlLabel control={<Checkbox size="small" checked={!!rp.ignoreDelayBinding} onChange={e => set({ restorePVC: { ...rp, ignoreDelayBinding: e.target.checked || undefined } })} />} label={<Box sx={{ fontSize: t.type.body }}>Ignore WaitForFirstConsumer</Box>} />
          {rp.ignoreDelayBinding && (
            <Notice tone={split.tone} sx={{ mt: 0.5, maxWidth: '80ch' }}>
              {split.text}
            </Notice>
          )}
        </Field>
        <Field label="Secrets to copy" field="restorePVC.secretNames" help="From the target namespace, for drivers that need them (encrypted volumes); deleted after the copy.">
          <ListInput value={rp.secretNames} onChange={x => set({ restorePVC: { ...rp, secretNames: x } })} />
        </Field>
        <Field label="ConfigMaps to copy" field="restorePVC.configMapNames">
          <ListInput value={rp.configMapNames} onChange={x => set({ restorePVC: { ...rp, configMapNames: x } })} />
        </Field>
      </FormSection>
      <FormSection title="Cache volume" intro="Restores of large backups can keep Kopia’s cache on a volume instead of the node’s disk.">
        <Field label="StorageClass" field="cachePVC.storageClass" help="Its reclaim policy must be Delete.">
          <SelectInput value={c.cachePVC?.storageClass} onChange={x => set({ cachePVC: { ...c.cachePVC, storageClass: x } })} options={scs.map(s => ({ value: s, label: s }))} empty="No cache volume" />
        </Field>
        <Field label="From backup size (MB)" field="cachePVC.residentThresholdInMB" help="Only restores of backups at least this large get a cache volume. (Velero’s docs say thresholdInGB; its code reads residentThresholdInMB.)">
          <NumberInput value={c.cachePVC?.residentThresholdInMB} onChange={x => set({ cachePVC: { ...c.cachePVC, residentThresholdInMB: x } })} min={0} />
        </Field>
      </FormSection>
      <FormSection title="Changed block tracking">
        <Field label="Service account" field="csiSnapshotMetadataServiceConfigs.saName" help="For velero-block incremental copies through the CSI snapshot metadata service (Velero 1.19), where the driver offers it.">
          <TextInput value={c.csiSnapshotMetadataServiceConfigs?.saName} onChange={x => set({ csiSnapshotMetadataServiceConfigs: x ? { saName: x } : undefined })} mono width={280} />
        </Field>
      </FormSection>
      <Footnote>
        Keys Cellar does not show are kept as they are. Label selectors with expressions: edit them in the JSON tab (shown here as {selectorWords({ matchExpressions: [{ key: 'key', operator: 'In', values: ['a'] }] })}).
      </Footnote>
    </Box>
  );
}

function BackupPvcBlock({ sc, b, scs, onChange }: { sc: string; b: BackupPVC; scs: string[]; onChange: (b: BackupPVC | undefined) => void }) {
  const t = useTokens();
  const set = (p: Partial<BackupPVC>) => onChange({ ...b, ...p });
  return (
    <Box sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, px: 1.5, pb: 1, mb: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5 }}>
        <Box sx={{ flex: 1, fontWeight: 600 }}>
          Volumes of <Mono>{sc}</Mono>
        </Box>
        <IconAction icon="mdi:close" label={`Remove the settings for ${sc}`} onClick={() => onChange(undefined)} />
      </Box>
      <Field label="Backup volume class" field={`backupPVC.${sc}.storageClass`} help="The StorageClass of the volume made from the snapshot (empty: the source’s).">
        <SelectInput value={b.storageClass} onChange={x => set({ storageClass: x })} options={scs.map(s => ({ value: s, label: s }))} empty="The source's class" />
      </Field>
      <Field label="Read-only" field={`backupPVC.${sc}.readOnly`} help="Mount it read-only: some storage (Ceph RBD) then skips a full clone of the snapshot.">
        <FormControlLabel control={<Checkbox size="small" checked={!!b.readOnly} onChange={e => set({ readOnly: e.target.checked || undefined })} />} label={<Box sx={{ fontSize: t.type.body }}>Read-only backup volume</Box>} />
      </Field>
      <Field
        label="No SELinux relabelling"
        field={`backupPVC.${sc}.spcNoRelabeling`}
        help="With SELinux enforcing, a read-only volume cannot be relabelled for the pod, so the copy cannot read it. This runs the data mover pod as spc_t (a super-privileged container type) instead, which skips the relabelling. Only with Read-only; needs a privileged Pod Security level in Velero’s namespace."
      >
        <FormControlLabel
          control={<Checkbox size="small" checked={!!b.spcNoRelabeling} disabled={!b.readOnly} onChange={e => set({ spcNoRelabeling: e.target.checked || undefined })} />}
          label={<Box sx={{ fontSize: t.type.body }}>Run the data mover as spc_t</Box>}
        />
      </Field>
      <Field
        label="ReadWriteOncePod"
        field={`backupPVC.${sc}.readWriteOncePod`}
        help="The other way round SELinux (Velero 1.19): the kubelet labels the whole volume at mount instead of file by file. Needs a CSI driver with SELinux mount support; ignored with Read-only."
      >
        <FormControlLabel
          control={<Checkbox size="small" checked={!!b.readWriteOncePod} disabled={!!b.readOnly} onChange={e => set({ readWriteOncePod: e.target.checked || undefined })} />}
          label={<Box sx={{ fontSize: t.type.body }}>Mount as ReadWriteOncePod</Box>}
        />
      </Field>
      <Field label="Annotations" field={`backupPVC.${sc}.annotations`}>
        <KeyValueInput value={b.annotations} onChange={x => set({ annotations: x })} />
      </Field>
      <Field label="Secrets to copy" field={`backupPVC.${sc}.secretNames`} help="From the source namespace into Velero’s, for drivers that need them (encrypted volumes); deleted after the copy.">
        <ListInput value={b.secretNames} onChange={x => set({ secretNames: x })} />
      </Field>
      <Field label="ConfigMaps to copy" field={`backupPVC.${sc}.configMapNames`}>
        <ListInput value={b.configMapNames} onChange={x => set({ configMapNames: x })} />
      </Field>
    </Box>
  );
}

/** A list of node selector rules (matchLabels; expressions are kept) with one extra value each. */
function SelectorList({
  items,
  onChange,
  extraLabel,
  numeric,
  options,
}: {
  items: { sel: LabelSelectorJson; extra?: string | number }[];
  onChange: (x: { sel: LabelSelectorJson; extra?: string | number }[]) => void;
  extraLabel: string;
  numeric?: boolean;
  options?: string[];
}) {
  const t = useTokens();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {items.map((it, i) => (
        <Box key={i} sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, p: 1, display: 'flex', gap: 1, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <Box sx={{ flex: '1 1 320px', minWidth: 0 }}>
            <Box sx={{ fontSize: t.type.small, color: t.muted, mb: 0.5 }}>Nodes with the labels{it.sel.matchExpressions?.length ? ` (and ${it.sel.matchExpressions.length} expressions, kept)` : ''}</Box>
            <KeyValueInput value={it.sel.matchLabels} onChange={x => onChange(items.map((y, j) => (j === i ? { ...y, sel: sel(x, y.sel) } : y)))} keyLabel="Label" valueLabel="Value" />
          </Box>
          <Box sx={{ flex: '0 1 220px' }}>
            {numeric ? (
              <TextField size="small" type="number" label={extraLabel} value={it.extra ?? ''} onChange={e => onChange(items.map((y, j) => (j === i ? { ...y, extra: parseInt(e.target.value, 10) || undefined } : y)))} />
            ) : (
              <SelectInput value={it.extra ? String(it.extra) : undefined} onChange={x => onChange(items.map((y, j) => (j === i ? { ...y, extra: x } : y)))} options={(options ?? []).map(o => ({ value: o, label: o }))} empty={extraLabel} />
            )}
          </Box>
          <IconAction icon="mdi:close" label={`Remove rule ${i + 1}`} onClick={() => onChange(items.filter((_y, j) => j !== i))} />
        </Box>
      ))}
      <Box>
        <Action icon="mdi:plus" onClick={() => onChange([...items, { sel: { matchLabels: {} }, extra: numeric ? 1 : undefined }])}>
          Add a rule
        </Action>
      </Box>
      {items.some(i => isEmpty(i.sel.matchLabels) && !i.sel.matchExpressions?.length) && (
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>A rule without labels matches every node.</Box>
      )}
    </Box>
  );
}
