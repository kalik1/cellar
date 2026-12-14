/*
 * The full form of a Backup: every spec field of Velero v1.19.0, grouped
 * as people think of them (what to protect, resources, volumes, where and
 * how long, hooks, advanced), in plain words with Velero's field names
 * under the Kubernetes details switch. src/model/coverage/backups.ts maps
 * each field to its section; the Schedule form reuses this one for its
 * template (pass `prefix: 'spec.template'`).
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useApiGroupServed } from '../../api/discovery';
import { useVelero } from '../../api/velero';
import { filterStyle, getAt, setAt, specProblems } from '../../model/backupSpec';
import { toGoDuration } from '../../model/format';
import { locationPhase } from '../../model/phase';
import { BackupSpec, LabelSelector, Obj } from '../../model/types';
import { Method, METHOD_MEANING, METHOD_WORDS, methodOf, methodSpec } from '../../model/volumes';
import { DurationInput,Field, FormSection, KeyValueInput, ListInput, NumberInput, RadioRows, SelectInput, TextInput, TriState, YamlInput } from '../../ui/form';
import { Action, Mono, Notice } from '../../ui/kit';

export const TTL_PRESETS = [
  { label: '1 day', value: '24h0m0s' },
  { label: '7 days', value: toGoDuration(7 * 86_400_000) },
  { label: '30 days', value: toGoDuration(30 * 86_400_000) },
  { label: '90 days', value: toGoDuration(90 * 86_400_000) },
];

/** Label selector: matchLabels as key/value, matchExpressions as YAML. */
function SelectorInput({ value, onChange, id }: { value: LabelSelector | null | undefined; onChange: (v: LabelSelector | undefined) => void; id: string }) {
  const set = (p: Partial<LabelSelector>) => {
    const next = { ...(value ?? {}), ...p };
    if (!next.matchLabels || !Object.keys(next.matchLabels).length) delete next.matchLabels;
    if (!next.matchExpressions?.length) delete next.matchExpressions;
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <KeyValueInput id={id} value={value?.matchLabels} onChange={m => set({ matchLabels: m })} keyLabel="Label" valueLabel="Value" />
      <YamlInput
        label="Label rules (matchExpressions)"
        rows={2}
        value={value?.matchExpressions}
        onChange={e => set({ matchExpressions: Array.isArray(e) ? (e as LabelSelector['matchExpressions']) : undefined })}
      />
    </Box>
  );
}

/** True when a spec sets hook rules (the admission policy refuses them without the right). */
export const hasHooks = (hooks: BackupSpec['hooks'] | undefined) => (hooks?.resources ?? []).length > 0;

/** Cellar's admission policy for hooks (distribution/rbac.yaml); cellar-viewer may get it by name. */
const HOOKS_POLICY = 'admissionregistration.k8s.io/v1/validatingadmissionpolicies/cellar-backup-hooks';

/** Whether the hooks admission policy is installed: true, false, or null when Cellar cannot tell. */
export const useHooksPolicy = () => useApiGroupServed(HOOKS_POLICY);

/**
 * Why the hook rules cannot be edited or kept: hooks run commands in the
 * matching pods through Velero's cluster-admin account, so Cellar's roles
 * keep them to cellar-admin, and its admission policy (when installed)
 * refuses them from anyone else. The UI follows the role; it says that
 * Kubernetes refuses only when it sees the policy.
 */
export function hooksReason(useHooks: boolean | null, hooks: BackupSpec['hooks'] | undefined, policy: boolean | null): string | null {
  if (useHooks !== false) return null;
  const base = "Your role cannot set hooks (cellar-admin: they run commands through Velero's cluster-admin account).";
  if (!hasHooks(hooks)) return base;
  if (policy === true) return `${base} Remove them, or ask a backup administrator: Kubernetes refuses a backup or schedule with hooks from your role.`;
  if (policy === false) return `${base} Remove them, or ask a backup administrator. The admission policy cellar-backup-hooks is not installed here, so Kubernetes would not stop them: Cellar follows the role.`;
  return `${base} Remove them, or ask a backup administrator.`;
}

export function BackupForm({ value, onChange, prefix = 'spec' }: { value: Obj; onChange: (o: Obj) => void; prefix?: string }) {
  const v = useVelero();
  const hooksPolicy = useHooksPolicy();
  const spec: BackupSpec = getAt(value, prefix) ?? {};
  const set = (k: string, x: unknown) => onChange(setAt(value, `${prefix}.${k}`, x));
  const problems = specProblems(spec, { locations: v.locations.items, snapshotLocations: v.snapshotLocations.items.map(l => l.metadata.name) });
  const problem = (field: string) => problems.find(p => p.field === field)?.text ?? null;
  const namespaces = v.namespaces.items.map(n => n.metadata.name).sort();
  const d = v.server.defaults;
  const method = methodOf(spec, d);
  const style = filterStyle(spec);
  const [useOld, setUseOld] = React.useState(style === 'old');
  const orMode = (spec.orLabelSelectors ?? []).length > 0;
  const cms = v.configMaps.items.map(c => c.metadata.name).sort();
  const f = (k: string) => `${prefix}.${k}`;
  return (
    <Box>
      <FormSection title="What to protect" intro="Namespaces to back up, and which objects in them. Leave the namespaces empty, or write *, for every namespace.">
        <Field label="Namespaces" field={f('includedNamespaces')} id="bf-inc-ns" help="Wildcards work: app-* is every namespace starting with app-." problem={problem('includedNamespaces')}>
          <ListInput id="bf-inc-ns" value={spec.includedNamespaces} onChange={x => set('includedNamespaces', x)} options={['*', ...namespaces]} placeholder="Every namespace" />
        </Field>
        <Field label="Namespaces left out" field={f('excludedNamespaces')} id="bf-exc-ns" problem={problem('excludedNamespaces')}>
          <ListInput id="bf-exc-ns" value={spec.excludedNamespaces} onChange={x => set('excludedNamespaces', x)} options={namespaces} placeholder="None" />
        </Field>
        <Field
          label="Objects"
          field={orMode ? f('orLabelSelectors') : f('labelSelector')}
          help="Only objects with these labels. Velero refuses a backup with both kinds of selector."
          problem={problem('labelSelector') ?? problem('orLabelSelectors')}
        >
          <RadioRows<'all' | 'labels' | 'any'>
            name="bf-objects"
            label="Objects"
            value={orMode ? 'any' : spec.labelSelector ? 'labels' : 'all'}
            onChange={x => {
              if (x === 'all') onChange(setAt(setAt(value, f('labelSelector'), undefined), f('orLabelSelectors'), undefined));
              if (x === 'labels') onChange(setAt(setAt(value, f('orLabelSelectors'), undefined), f('labelSelector'), spec.labelSelector ?? { matchLabels: {} }));
              if (x === 'any') onChange(setAt(setAt(value, f('labelSelector'), undefined), f('orLabelSelectors'), spec.orLabelSelectors?.length ? spec.orLabelSelectors : [{ matchLabels: {} }]));
            }}
            choices={[
              { value: 'all', title: 'Every object in those namespaces' },
              { value: 'labels', title: 'Objects with these labels', extra: <SelectorInput id="bf-sel" value={spec.labelSelector} onChange={x => set('labelSelector', x ?? { matchLabels: {} })} /> },
              {
                value: 'any',
                title: 'Objects matching any of these label sets',
                extra: (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {(spec.orLabelSelectors ?? []).map((s, i) => (
                      <SelectorInput
                        key={i}
                        id={`bf-or-${i}`}
                        value={s}
                        onChange={x => set('orLabelSelectors', (spec.orLabelSelectors ?? []).map((y, j) => (j === i ? x ?? {} : y)))}
                      />
                    ))}
                    <Box>
                      <Action icon="mdi:plus" onClick={() => set('orLabelSelectors', [...(spec.orLabelSelectors ?? []), { matchLabels: {} }])}>
                        Add a label set
                      </Action>
                    </Box>
                  </Box>
                ),
              },
            ]}
          />
        </Field>
      </FormSection>

      <FormSection
        title="Resources"
        intro="Which kinds of objects. The scoped filters are the current ones; the old filters stay for older backups. Velero refuses a backup that mixes them."
      >
        {(style === 'mixed' || problem('includedResources')) && <Notice tone="err">{problem('includedResources')}</Notice>}
        <Field label="Filters" field={useOld ? `${f('includedResources')}, ${f('includeClusterResources')}` : f('includedNamespaceScopedResources')}>
          <RadioRows<'scoped' | 'old'>
            name="bf-filters"
            label="Resource filters"
            value={useOld ? 'old' : 'scoped'}
            onChange={x => {
              // The other style's fields go: Velero refuses a backup with both.
              const drop = x === 'old' ? ['includedNamespaceScopedResources', 'excludedNamespaceScopedResources', 'includedClusterScopedResources', 'excludedClusterScopedResources'] : ['includedResources', 'excludedResources', 'includeClusterResources'];
              let o = value;
              for (const k of drop) o = setAt(o, f(k), undefined);
              onChange(o);
              setUseOld(x === 'old');
            }}
            choices={[
              { value: 'scoped', title: 'Scoped filters', text: 'Namespaced kinds and cluster kinds chosen apart.' },
              { value: 'old', title: 'Old filters', text: 'One list of kinds, and whether to add cluster objects.' },
            ]}
          />
        </Field>
        {useOld ? (
          <>
            <Field label="Kinds" field={f('includedResources')} help="Resource names such as deployments, persistentvolumeclaims, or * for all.">
              <ListInput value={spec.includedResources} onChange={x => set('includedResources', x)} options={['*']} placeholder="Every kind" />
            </Field>
            <Field label="Kinds left out" field={f('excludedResources')} problem={problem('excludedResources')}>
              <ListInput value={spec.excludedResources} onChange={x => set('excludedResources', x)} placeholder="None" />
            </Field>
            <Field label="Cluster objects" field={f('includeClusterResources')} help="Objects outside namespaces: persistent volumes, storage classes, CRDs.">
              <TriState value={spec.includeClusterResources} onChange={x => set('includeClusterResources', x)} defaultWords="Those the namespaced objects need (Velero decides)" yes="All of them" no="None" />
            </Field>
          </>
        ) : (
          <>
            <Field label="Namespaced kinds" field={f('includedNamespaceScopedResources')}>
              <ListInput value={spec.includedNamespaceScopedResources} onChange={x => set('includedNamespaceScopedResources', x)} options={['*']} placeholder="Every kind" />
            </Field>
            <Field label="Namespaced kinds left out" field={f('excludedNamespaceScopedResources')}>
              <ListInput value={spec.excludedNamespaceScopedResources} onChange={x => set('excludedNamespaceScopedResources', x)} placeholder="None" />
            </Field>
            <Field label="Cluster kinds" field={f('includedClusterScopedResources')} help="Empty: only those the namespaced objects need. * for all.">
              <ListInput value={spec.includedClusterScopedResources} onChange={x => set('includedClusterScopedResources', x)} options={['*']} placeholder="Those needed" />
            </Field>
            <Field label="Cluster kinds left out" field={f('excludedClusterScopedResources')}>
              <ListInput value={spec.excludedClusterScopedResources} onChange={x => set('excludedClusterScopedResources', x)} placeholder="None" />
            </Field>
          </>
        )}
      </FormSection>

      <FormSection title="Volumes" intro="How the data in volumes is saved. Fields left at Velero's default take the server's settings.">
        <Field label="Method" field={`${f('snapshotVolumes')}, ${f('snapshotMoveData')}, ${f('defaultVolumesToFsBackup')}`}>
          <RadioRows<Method>
            name="bf-method"
            label="How volumes are saved"
            value={method}
            onChange={m => {
              let o = value;
              for (const [k, x] of Object.entries(methodSpec(m))) o = setAt(o, f(k), x);
              if (m === 'file-copy') o = setAt(o, f('snapshotVolumes'), undefined);
              onChange(o);
            }}
            choices={(Object.keys(METHOD_WORDS) as Method[]).map(m => ({ value: m, title: METHOD_WORDS[m], text: METHOD_MEANING[m] }))}
          />
        </Field>
        <Field label="Snapshots" field={f('snapshotVolumes')}>
          <TriState value={spec.snapshotVolumes} onChange={x => set('snapshotVolumes', x)} defaultWords="Velero's default (take them)" yes="Take snapshots" no="Take no snapshot" />
        </Field>
        <Field label="Copy snapshots out" field={f('snapshotMoveData')}>
          <TriState value={spec.snapshotMoveData} onChange={x => set('snapshotMoveData', x)} defaultWords={`The server's default (${d.snapshotMoveData ? 'copy' : 'do not copy'})`} yes="Copy to the location" no="Keep them in the storage only" />
        </Field>
        <Field label="File copy for every volume" field={f('defaultVolumesToFsBackup')} help="Otherwise only the volumes a pod lists in backup.velero.io/backup-volumes are copied as files.">
          <TriState value={spec.defaultVolumesToFsBackup} onChange={x => set('defaultVolumesToFsBackup', x)} defaultWords={`The server's default (${d.volumesToFsBackup ? 'yes' : 'no'})`} />
        </Field>
        {spec.defaultVolumesToRestic !== undefined && spec.defaultVolumesToRestic !== null && (
          <Field label="Restic (old)" field={f('defaultVolumesToRestic')}>
            <Notice tone="idle">
              Set to {String(spec.defaultVolumesToRestic)}. Restic is gone from Velero 1.19: it reads this as file copy for every volume.{' '}
              <Action onClick={() => set('defaultVolumesToRestic', undefined)}>Remove it</Action>
            </Notice>
          </Field>
        )}
        <Field label="Data mover" field={f('datamover')} help="velero-fs copies files (the default); velero-block copies raw blocks (Velero 1.19, block storage only).">
          <SelectInput
            value={spec.datamover}
            onChange={x => set('datamover', x)}
            empty="Velero's default (velero-fs)"
            options={[
              { value: 'velero-fs', label: 'velero-fs: files' },
              { value: 'velero-block', label: 'velero-block: raw blocks' },
              ...(spec.datamover && !['velero-fs', 'velero-block', 'velero'].includes(spec.datamover) ? [{ value: spec.datamover, label: spec.datamover }] : []),
            ]}
          />
        </Field>
        <Field label="Copy" field={f('backupType')} help="Incremental sends what changed since the last copy; Full sends everything again.">
          <SelectInput value={spec.backupType} onChange={x => set('backupType', x)} empty="Velero's default (incremental)" options={[{ value: 'Incremental', label: 'Incremental' }, { value: 'Full', label: 'Full' }]} />
        </Field>
        <Field label="Parallel uploads" field={`${f('uploaderConfig.parallelFilesUpload')}, ${f('uploaderConfig.parallelBlocksUpload')}`} help="Empty: as many as the node has CPUs." problem={problem('uploaderConfig')}>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
            <span>Files</span>
            <NumberInput value={spec.uploaderConfig?.parallelFilesUpload} onChange={x => set('uploaderConfig.parallelFilesUpload', x)} />
            <span>Blocks</span>
            <NumberInput value={spec.uploaderConfig?.parallelBlocksUpload} onChange={x => set('uploaderConfig.parallelBlocksUpload', x)} />
          </Box>
        </Field>
        <Field label="Snapshot timeout" field={f('csiSnapshotTimeout')} help="How long a CSI snapshot may take to be ready. Velero's default: 10 minutes." problem={problem('csiSnapshotTimeout')}>
          <DurationInput value={spec.csiSnapshotTimeout} onChange={x => set('csiSnapshotTimeout', x)} placeholder="10m" />
        </Field>
        <Field label="Volume group label" field={f('volumeGroupSnapshotLabelKey')} help={<>Volumes with the same value of this label are snapshotted together. Default: <Mono>{d.volumeGroupLabelKey}</Mono>.</>}>
          <TextInput value={spec.volumeGroupSnapshotLabelKey} onChange={x => set('volumeGroupSnapshotLabelKey', x)} placeholder={d.volumeGroupLabelKey} mono />
        </Field>
        <Field label="Snapshot locations" field={f('volumeSnapshotLocations')} help="For provider snapshots (not CSI). Most clusters need none." problem={problem('volumeSnapshotLocations')}>
          <ListInput value={spec.volumeSnapshotLocations} onChange={x => set('volumeSnapshotLocations', x)} options={v.snapshotLocations.items.map(l => l.metadata.name)} placeholder="None" />
        </Field>
        <Field label="Volume policy" field={f('resourcePolicy')} help="A ConfigMap of volume policies in Velero's namespace: per volume, skip it, snapshot it or copy its files.">
          <SelectInput
            value={spec.resourcePolicy?.name}
            onChange={x => set('resourcePolicy', x ? { kind: 'configmap', name: x } : undefined)}
            empty="None"
            options={cms.map(c => ({ value: c, label: c }))}
          />
        </Field>
      </FormSection>

      <FormSection title="Where and how long">
        <Field label="Storage location" field={f('storageLocation')} problem={problem('storageLocation')}>
          <SelectInput
            value={spec.storageLocation}
            onChange={x => set('storageLocation', x)}
            empty={`The default${v.defaultLocation ? ` (${v.defaultLocation.metadata.name})` : ': none set'}`}
            options={v.locations.items.map(l => ({
              value: l.metadata.name,
              label: `${l.metadata.name}: ${locationPhase(l).word.toLowerCase()}${l.spec?.accessMode === 'ReadOnly' ? ', read-only' : ''}`,
            }))}
          />
        </Field>
        <Field label="Keep it for" field={f('ttl')} help="Velero deletes it after this, with its data." problem={problem('ttl')}>
          <DurationInput value={spec.ttl} onChange={x => set('ttl', x)} presets={TTL_PRESETS} placeholder={toGoDuration(d.backupTTLms)} />
        </Field>
      </FormSection>

      <FormSection title="Hooks" intro="Commands run in pods before and after their volumes are saved, to quiesce an app. A list of rules: name, namespaces, resources, labelSelector, and pre and post commands (exec: container, command, onError, timeout).">
        <Field label="Hook rules" field={f('hooks')} problem={hooksReason(v.permissions.useHooks, spec.hooks, hooksPolicy)}>
          <YamlInput label="Hook rules as YAML" value={spec.hooks} onChange={x => set('hooks', x)} rows={6} disabled={v.permissions.useHooks === false} />
          {v.permissions.useHooks === false && hasHooks(spec.hooks) && (
            <Box sx={{ mt: 1 }}>
              <Action icon="mdi:close" onClick={() => set('hooks', undefined)}>
                Remove the hooks
              </Action>
            </Box>
          )}
        </Field>
      </FormSection>

      <FormSection title="Advanced">
        <Field label="Volume data timeout" field={f('itemOperationTimeout')} help="How long volume copies and other plugin work may take. Velero's default: 4 hours." problem={problem('itemOperationTimeout')}>
          <DurationInput value={spec.itemOperationTimeout} onChange={x => set('itemOperationTimeout', x)} placeholder="4h" />
        </Field>
        <Field label="Order of resources" field={f('orderedResources')} help='Back up these objects first, in this order: a kind, then "namespace/name,namespace/name".'>
          <KeyValueInput value={spec.orderedResources} onChange={x => set('orderedResources', x)} keyLabel="Kind (pods)" valueLabel="ns/name,ns/name" />
        </Field>
        <Field label="Labels for its backups" field={f('metadata.labels')} help="Used by schedules: the labels each backup made from it gets.">
          <KeyValueInput value={spec.metadata?.labels} onChange={x => set('metadata.labels', x)} />
        </Field>
        <Field label="Annotations for its backups" field={f('metadata.annotations')}>
          <KeyValueInput value={spec.metadata?.annotations} onChange={x => set('metadata.annotations', x)} />
        </Field>
        {prefix === 'spec' && (
          <>
            <Field label="Labels of this backup" field="metadata.labels">
              <KeyValueInput value={value.metadata.labels} onChange={x => onChange(setAt(value, 'metadata.labels', x))} />
            </Field>
            <Field
              label="Annotations of this backup"
              field="metadata.annotations"
              help={
                <>
                  <Mono>velero.io/csi-volumesnapshot-class_&lt;driver&gt;</Mono> names the snapshot class for a CSI driver in this backup.
                </>
              }
            >
              <KeyValueInput value={value.metadata.annotations} onChange={x => onChange(setAt(value, 'metadata.annotations', x))} />
            </Field>
          </>
        )}
      </FormSection>
    </Box>
  );
}
