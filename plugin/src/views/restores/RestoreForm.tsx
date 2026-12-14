/*
 * The full form of a Restore: every spec field of Velero v1.19.0, grouped
 * as people think of them (from which backup, what, where, objects that
 * exist, volumes, modifiers and policies, hooks, advanced), in plain words
 * with Velero's field names under the Kubernetes details switch.
 * src/model/coverage/restores.ts maps each field to its section.
 */

import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import React from 'react';
import { useVelero } from '../../api/velero';
import { getAt, setAt } from '../../model/backupSpec';
import { relative } from '../../model/format';
import { backupPhase, isRestorable } from '../../model/phase';
import { backupTime } from '../../model/runs';
import { LabelSelector, Restore } from '../../model/types';
import { hrefFor } from '../../shell/nav';
import { DurationInput, Field, FormSection, KeyValueInput, ListInput, NumberInput, RadioRows, SelectInput, TriState, YamlInput } from '../../ui/form';
import { Action, Mono, RLink } from '../../ui/kit';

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
      <YamlInput label="Label rules (matchExpressions)" rows={2} value={value?.matchExpressions} onChange={e => set({ matchExpressions: Array.isArray(e) ? (e as LabelSelector['matchExpressions']) : undefined })} />
    </Box>
  );
}

export function RestoreForm({ value, onChange, sources, problem }: { value: Restore; onChange: (r: Restore) => void; sources: string[]; problem: (field: string) => string | null }) {
  const v = useVelero();
  const spec = value.spec ?? {};
  const set = (k: string, x: unknown) => onChange(setAt(value, `spec.${k}`, x));
  const f = (k: string) => `spec.${k}`;
  const now = Date.now();
  const backups = v.backups.items.filter(isRestorable).sort((a, b) => backupTime(b) - backupTime(a));
  const schedules = v.schedules.items.map(s => s.metadata.name).sort();
  const cms = v.configMaps.items.map(c => c.metadata.name).sort();
  const fromSchedule = !!spec.scheduleName;
  const orMode = (spec.orLabelSelectors ?? []).length > 0;
  const hooksOff = v.permissions.useHooks === false;
  const defaultModifier = v.server.configMaps.defaultResourceModifier;
  return (
    <Box>
      <FormSection title="From which backup">
        <Field label="Source" field={fromSchedule ? f('scheduleName') : f('backupName')} problem={problem('backupName') ?? problem('scheduleName')}>
          <RadioRows<'backup' | 'schedule'>
            name="rf-source"
            label="Source"
            value={fromSchedule ? 'schedule' : 'backup'}
            onChange={x => onChange(setAt(setAt(value, f('backupName'), x === 'backup' ? spec.backupName ?? backups[0]?.metadata.name : undefined), f('scheduleName'), x === 'schedule' ? spec.scheduleName ?? schedules[0] : undefined))}
            choices={[
              {
                value: 'backup',
                title: 'A backup',
                extra: (
                  <SelectInput
                    value={spec.backupName}
                    onChange={x => set('backupName', x)}
                    options={backups.map(b => ({ value: b.metadata.name, label: `${b.metadata.name} (${backupPhase(b).word.toLowerCase()}, ${relative(backupTime(b), now)})` }))}
                  />
                ),
              },
              {
                value: 'schedule',
                title: 'The newest completed backup of a schedule',
                text: 'Velero picks it when the restore starts.',
                extra: <SelectInput value={spec.scheduleName} onChange={x => set('scheduleName', x)} options={schedules.map(s => ({ value: s, label: s }))} />,
              },
            ]}
          />
        </Field>
      </FormSection>

      <FormSection title="What to restore" intro="Namespaces, kinds and objects of the backup. Empty or * means all of them.">
        <Field label="Namespaces" field={f('includedNamespaces')} help="Wildcards work: app-*.">
          <ListInput value={spec.includedNamespaces} onChange={x => set('includedNamespaces', x)} options={['*', ...sources]} placeholder="Every namespace in the backup" />
        </Field>
        <Field label="Namespaces left out" field={f('excludedNamespaces')} problem={problem('excludedNamespaces')}>
          <ListInput value={spec.excludedNamespaces} onChange={x => set('excludedNamespaces', x)} options={sources} placeholder="None" />
        </Field>
        <Field label="Kinds" field={f('includedResources')} help="Resource names: deployments, persistentvolumeclaims, configmaps… or * for all." problem={problem('includedResources')}>
          <ListInput value={spec.includedResources} onChange={x => set('includedResources', x)} options={['*']} placeholder="Every kind" />
        </Field>
        <Field label="Kinds left out" field={f('excludedResources')} help="Velero always leaves out nodes, events and its own objects." problem={problem('excludedResources')}>
          <ListInput value={spec.excludedResources} onChange={x => set('excludedResources', x)} placeholder="None" />
        </Field>
        <Field label="Cluster objects" field={f('includeClusterResources')} help="Objects outside namespaces: persistent volumes, CRDs, storage classes.">
          <TriState value={spec.includeClusterResources} onChange={x => set('includeClusterResources', x)} defaultWords="Those the namespaced objects need (Velero's default)" yes="All of them in the backup" no="None" />
        </Field>
        <Field label="Objects" field={orMode ? f('orLabelSelectors') : f('labelSelector')} problem={problem('orLabelSelectors')}>
          <RadioRows<'all' | 'labels' | 'any'>
            name="rf-objects"
            label="Objects"
            value={orMode ? 'any' : spec.labelSelector ? 'labels' : 'all'}
            onChange={x => {
              if (x === 'all') onChange(setAt(setAt(value, f('labelSelector'), undefined), f('orLabelSelectors'), undefined));
              if (x === 'labels') onChange(setAt(setAt(value, f('orLabelSelectors'), undefined), f('labelSelector'), spec.labelSelector ?? { matchLabels: {} }));
              if (x === 'any') onChange(setAt(setAt(value, f('labelSelector'), undefined), f('orLabelSelectors'), spec.orLabelSelectors?.length ? spec.orLabelSelectors : [{ matchLabels: {} }]));
            }}
            choices={[
              { value: 'all', title: 'Every object of those namespaces and kinds' },
              { value: 'labels', title: 'Objects with these labels', extra: <SelectorInput id="rf-sel" value={spec.labelSelector} onChange={x => set('labelSelector', x ?? { matchLabels: {} })} /> },
              {
                value: 'any',
                title: 'Objects matching any of these label sets',
                extra: (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {(spec.orLabelSelectors ?? []).map((s, i) => (
                      <SelectorInput key={i} id={`rf-or-${i}`} value={s} onChange={x => set('orLabelSelectors', (spec.orLabelSelectors ?? []).map((y, j) => (j === i ? x ?? {} : y)))} />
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
        <Field
          label="Restore filter policy"
          field={f('resourcePolicy')}
          help="A ConfigMap of resource policies in Velero's namespace, for finer filters of what is restored (Velero 1.19)."
        >
          <SelectInput value={spec.resourcePolicy?.name} onChange={x => set('resourcePolicy', x ? { kind: 'configmap', name: x } : undefined)} empty="None" options={cms.map(c => ({ value: c, label: c }))} />
        </Field>
      </FormSection>

      <FormSection title="Where" intro="Restore a namespace under another name: the copy sits next to the original, which stays as it is.">
        <Field label="New names" field={f('namespaceMapping')} help="Namespace in the backup, then its name in this cluster." problem={problem('namespaceMapping')}>
          <KeyValueInput value={spec.namespaceMapping} onChange={x => set('namespaceMapping', x)} keyLabel="In the backup" valueLabel="Restored as" />
        </Field>
      </FormSection>

      <FormSection title="Objects that exist">
        <Field label="When an object exists" field={f('existingResourcePolicy')} problem={problem('existingResourcePolicy')}>
          <RadioRows<'none' | 'update'>
            name="rf-existing"
            label="When an object exists"
            value={(spec.existingResourcePolicy as 'none' | 'update') ?? 'none'}
            onChange={x => set('existingResourcePolicy', x)}
            choices={[
              { value: 'none', title: 'Leave it as it is', text: "Velero's default: it is skipped, with a warning (a ServiceAccount gets the backup's secrets and labels added)." },
              { value: 'update', title: 'Update it to match the backup', text: 'Velero patches it; if the patch fails it warns and leaves it. A volume claim updated this way does not get its data back: see volumes below.' },
            ]}
          />
        </Field>
        <Field label="Restore the status of" field={`${f('restoreStatus.includedResources')}, ${f('restoreStatus.excludedResources')}`} help="Velero removes the status of what it restores, unless the kind is listed here (or the object is annotated velero.io/restore-status).">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <ListInput value={spec.restoreStatus?.includedResources} onChange={x => set('restoreStatus.includedResources', x)} options={['*']} placeholder="No kind" />
            <ListInput value={spec.restoreStatus?.excludedResources} onChange={x => set('restoreStatus.excludedResources', x)} placeholder="Kinds left out" />
          </Box>
        </Field>
        <Field label="Service node ports" field={f('preserveNodePorts')}>
          <TriState value={spec.preserveNodePorts} onChange={x => set('preserveNodePorts', x)} defaultWords="Velero's default (keep those set by hand)" yes="Keep them all" no="Let Kubernetes choose new ones" />
        </Field>
      </FormSection>

      <FormSection title="Volumes">
        <Field label="Volume data" field={f('restorePVs')} help="From a CSI snapshot, a volume is filled when a pod first uses its claim: the restore completes before the data is there.">
          <TriState value={spec.restorePVs} onChange={x => set('restorePVs', x)} defaultWords="Restore it (Velero's default)" yes="Restore it" no="Only the definitions: empty volumes" />
        </Field>
        <Field
          label="Volumes that exist"
          field={f('existingVolumeDataPolicy')}
          help="In-place restore (Velero 1.19) into claims that exist and are bound: full rewrites them, incremental writes what differs. Stop the pods that use them first. Works for backups copied with the data mover or as files, not for snapshots kept in the cluster."
          problem={problem('existingVolumeDataPolicy')}
        >
          <SelectInput
            value={spec.existingVolumeDataPolicy}
            onChange={x => set('existingVolumeDataPolicy', x)}
            empty="Leave their data (Velero's default)"
            options={[
              { value: 'none', label: 'none: leave their data' },
              { value: 'full', label: 'full: rewrite them from the backup' },
              { value: 'incremental', label: 'incremental: write what differs' },
            ]}
          />
        </Field>
        <Field label="A different volume" field={f('allowExistingVolumeMismatch')} help="Allow the in-place restore into a claim bound to another volume than the one backed up (recreated or reverted): Velero warns instead of refusing.">
          <FormControlLabel control={<Switch checked={!!spec.allowExistingVolumeMismatch} onChange={e => set('allowExistingVolumeMismatch', e.target.checked || undefined)} />} label={spec.allowExistingVolumeMismatch ? 'Allowed' : 'Refused (default)'} />
        </Field>
        <Field label="Files the backup lacks" field={f('uploaderConfig.deleteExtraFiles')} help="In-place file restores only: delete files on the volume that are not in the backup.">
          <TriState value={spec.uploaderConfig?.deleteExtraFiles} onChange={x => set('uploaderConfig.deleteExtraFiles', x)} defaultWords="Keep them (Velero's default)" yes="Delete them" no="Keep them" />
        </Field>
        <Field label="Sparse files" field={f('uploaderConfig.writeSparseFiles')}>
          <TriState value={spec.uploaderConfig?.writeSparseFiles} onChange={x => set('uploaderConfig.writeSparseFiles', x)} defaultWords="Velero's default (no)" yes="Write files sparsely" no="Write every byte" />
        </Field>
        <Field label="Parallel downloads" field={f('uploaderConfig.parallelFilesDownload')} help="Files copied back at once. Empty: as many as the node has CPUs.">
          <NumberInput value={spec.uploaderConfig?.parallelFilesDownload} onChange={x => set('uploaderConfig.parallelFilesDownload', x)} />
        </Field>
      </FormSection>

      <FormSection title="Changes on the way in">
        <Field
          label="Resource modifiers"
          field={f('resourceModifier')}
          help={
            <>
              A ConfigMap of patches applied to objects before they are created (a storage class, an image, a label).{' '}
              <RLink to={hrefFor('restores', 'modifiers')}>Edit resource modifiers</RLink>
            </>
          }
        >
          <SelectInput value={spec.resourceModifier?.name} onChange={x => set('resourceModifier', x ? { kind: 'configmap', name: x } : undefined)} empty="None" options={cms.map(c => ({ value: c, label: c }))} />
        </Field>
        <Field
          label="The server's default modifiers"
          field={f('skipDefaultResourceModifier')}
          help={
            defaultModifier ? (
              <>
                The server applies <Mono>{defaultModifier}</Mono> to every restore that names no modifiers of its own.
              </>
            ) : (
              'The server names no default modifiers (--default-resource-modifier-configmap): this has no effect.'
            )
          }
        >
          <TriState value={spec.skipDefaultResourceModifier} onChange={x => set('skipDefaultResourceModifier', x)} defaultWords="Apply them (Velero's default)" yes="Skip them" no="Apply them" />
        </Field>
      </FormSection>

      <FormSection title="Hooks" intro="Commands run in restored pods (exec), or init containers added to them, to finish a restore. A list of rules: name, namespaces, resources, labelSelector, postHooks (init or exec).">
        <Field label="Hook rules" field={f('hooks')} problem={hooksOff ? "Your role cannot set hooks (cellar-admin: they run commands through Velero's cluster-admin account)." : null}>
          <YamlInput label="Restore hook rules as YAML" value={spec.hooks} onChange={x => set('hooks', x)} rows={5} disabled={hooksOff} />
        </Field>
      </FormSection>

      <FormSection title="Advanced">
        <Field label="Volume data timeout" field={f('itemOperationTimeout')} help="How long copies back and other plugin work may take. Velero's default: 4 hours.">
          <DurationInput value={spec.itemOperationTimeout} onChange={x => set('itemOperationTimeout', x)} placeholder="4h" />
        </Field>
        <Field label="Snapshot timeout" field={f('csiSnapshotTimeout')} help="How long a CSI snapshot may take to be ready. Velero's default: 30 minutes.">
          <DurationInput value={spec.csiSnapshotTimeout} onChange={x => set('csiSnapshotTimeout', x)} placeholder="30m" />
        </Field>
        <Field label="Labels of this restore" field="metadata.labels">
          <KeyValueInput value={value.metadata.labels} onChange={x => onChange(setAt(value, 'metadata.labels', x))} />
        </Field>
        <Field label="Annotations of this restore" field="metadata.annotations">
          <KeyValueInput value={getAt(value, 'metadata.annotations')} onChange={x => onChange(setAt(value, 'metadata.annotations', x))} />
        </Field>
      </FormSection>
    </Box>
  );
}
