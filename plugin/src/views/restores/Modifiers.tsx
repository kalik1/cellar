/*
 * Changes on the way in (/backup/restores/modifiers[/<configmap>]):
 *
 * - Resource modifier ConfigMaps (src/model/modifiers.ts): the list, and
 *   an editor per ConfigMap, rule by rule (what it applies to, then JSON
 *   patches, a merge patch or a strategic merge patch), from templates,
 *   with the YAML and Velero's own checks before saving. A restore names
 *   one in spec.resourceModifier; the server's default one applies to
 *   every restore that names none.
 * - The storage class mapping and the image mapping: the ConfigMaps of
 *   Velero's built-in restore actions, which apply to every restore.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import React from 'react';
import { readItems, useVelero, VeleroData } from '../../api/velero';
import {
  imageRule,
  isModifierConfigMap,
  JsonPatch,
  MODIFIER_TEMPLATES,
  modifierConfigMap,
  ModifierDoc,
  ModifierRule,
  modifierText,
  OPERATIONS,
  parseModifiers,
  PluginAction,
  pluginConfigMap,
  pluginConfigMaps,
  toModifierYaml,
} from '../../model/modifiers';
import { nameProblem } from '../../model/names';
import { Obj } from '../../model/types';
import { ListProblem } from '../../shell/Gate';
import { hrefFor, useNav, ViewProps } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { Field, FormSection, KeyValueInput, ListInput, RadioRows, TextInput, YamlInput } from '../../ui/form';
import { Action, Empty, IconAction, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { CONFIGMAPS_ROLE } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { deleteConfigMap, useNamedConfigMaps } from '../server/cm';

const editReason = (v: VeleroData) => (v.permissions.editConfigMaps === false ? 'Your role cannot change the ConfigMaps Velero reads (cellar-admin)' : null);

/* ------------------------------------------------------------ rule editor */

type PatchKind = 'patches' | 'mergePatches' | 'strategicPatches';

const kindOf = (r: ModifierRule): PatchKind => (r.mergePatches?.length ? 'mergePatches' : r.strategicPatches?.length ? 'strategicPatches' : 'patches');

function RuleEditor({ rule, n, onChange, onRemove, namespaces }: { rule: ModifierRule; n: number; onChange: (r: ModifierRule) => void; onRemove: () => void; namespaces: string[] }) {
  const t = useTokens();
  const c = rule.conditions ?? { groupResource: '' };
  const setC = (p: Partial<ModifierRule['conditions']>) => onChange({ ...rule, conditions: { ...c, ...p } });
  const kind = kindOf(rule);
  const patches = rule.patches ?? [];
  const setPatch = (i: number, p: Partial<JsonPatch>) => onChange({ ...rule, patches: patches.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const merge = kind === 'mergePatches' ? rule.mergePatches ?? [] : rule.strategicPatches ?? [];
  return (
    <Box sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, p: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
        <Box sx={{ fontWeight: 600, flex: 1 }}>Rule {n}</Box>
        <IconAction icon="mdi:delete-outline" label={`Remove rule ${n}`} onClick={onRemove} />
      </Box>
      <Field label="Applies to" field="conditions.groupResource" help="A resource with its group: persistentvolumeclaims, deployments.apps; * is every core kind, *.apps every kind of apps, *.* everything." problem={c.groupResource ? null : 'Required.'}>
        <TextInput value={c.groupResource} onChange={x => setC({ groupResource: x ?? '' })} mono placeholder="deployments.apps" />
      </Field>
      <Field label="Names" field="conditions.resourceNameRegex" help="A regular expression on the object's name; empty: every name.">
        <TextInput value={c.resourceNameRegex} onChange={x => setC({ resourceNameRegex: x })} mono placeholder="^web-.*$" />
      </Field>
      <Field label="In namespaces" field="conditions.namespaces" help="As they were in the backup, not their new names. Empty: every namespace.">
        <ListInput value={c.namespaces} onChange={x => setC({ namespaces: x })} options={namespaces} placeholder="Every namespace" />
      </Field>
      <Field label="With labels" field="conditions.labelSelector.matchLabels">
        <KeyValueInput value={c.labelSelector?.matchLabels} onChange={x => setC({ labelSelector: x ? { ...(c.labelSelector ?? {}), matchLabels: x } : undefined })} keyLabel="Label" valueLabel="Value" />
      </Field>
      <Field label="Only when" field="conditions.matches" help="Each a path and the value it must have (a JSON Patch test): the rule applies when they all hold.">
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {(c.matches ?? []).map((m, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
              <TextField size="small" value={m.path} placeholder="/spec/storageClassName" onChange={e => setC({ matches: (c.matches ?? []).map((x, j) => (j === i ? { ...x, path: e.target.value } : x)) })} inputProps={{ 'aria-label': 'Path', spellCheck: false, style: { fontFamily: t.font.mono } }} />
              <TextField size="small" value={m.value ?? ''} placeholder="premium" onChange={e => setC({ matches: (c.matches ?? []).map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} inputProps={{ 'aria-label': 'Value', spellCheck: false, style: { fontFamily: t.font.mono } }} />
              <IconAction icon="mdi:close" label="Remove" onClick={() => setC({ matches: (c.matches ?? []).filter((_, j) => j !== i) })} />
            </Box>
          ))}
          <Box>
            <Action icon="mdi:plus" onClick={() => setC({ matches: [...(c.matches ?? []), { path: '', value: '' }] })}>
              Add a condition
            </Action>
          </Box>
        </Box>
      </Field>
      <Field label="Change" field={kind}>
        <RadioRows<PatchKind>
          name={`rule-${n}-kind`}
          label="Kind of patch"
          value={kind}
          onChange={k =>
            onChange({
              conditions: c,
              ...(k === 'patches' ? { patches: patches.length ? patches : [{ operation: 'replace', path: '', value: '' }] } : { [k]: merge.length ? merge : [{ patchData: '{}' }] }),
            })
          }
          choices={[
            { value: 'patches', title: 'JSON patches', text: 'Operations on paths: add, remove, replace, move, copy, test (a failed test skips the rest of the rule for that object).' },
            { value: 'mergePatches', title: 'A merge patch', text: 'A piece of the object, merged in; null removes a field.' },
            { value: 'strategicPatches', title: 'A strategic merge patch', text: "Like kubectl patch: lists of containers merge by name." },
          ]}
        />
      </Field>
      {kind === 'patches' ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, pl: { md: '256px' } }}>
          {patches.map((p, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
              <TextField select size="small" value={p.operation} onChange={e => setPatch(i, { operation: e.target.value })} inputProps={{ 'aria-label': 'Operation' }} sx={{ width: 120 }}>
                {OPERATIONS.map(o => (
                  <MenuItem key={o} value={o}>
                    {o}
                  </MenuItem>
                ))}
              </TextField>
              {['move', 'copy'].includes(p.operation) && (
                <TextField size="small" value={p.from ?? ''} placeholder="from /path" onChange={e => setPatch(i, { from: e.target.value })} inputProps={{ 'aria-label': 'From', spellCheck: false, style: { fontFamily: t.font.mono } }} />
              )}
              <TextField size="small" value={p.path} placeholder="/spec/path" onChange={e => setPatch(i, { path: e.target.value })} inputProps={{ 'aria-label': 'Path', spellCheck: false, style: { fontFamily: t.font.mono } }} />
              {!['remove', 'move', 'copy'].includes(p.operation) && (
                <TextField size="small" value={p.value ?? ''} placeholder="value" onChange={e => setPatch(i, { value: e.target.value })} inputProps={{ 'aria-label': 'Value', spellCheck: false, style: { fontFamily: t.font.mono } }} sx={{ flex: 1, minWidth: 180 }} />
              )}
              <IconAction icon="mdi:close" label="Remove the patch" onClick={() => onChange({ ...rule, patches: patches.filter((_, j) => j !== i) })} />
            </Box>
          ))}
          <Box>
            <Action icon="mdi:plus" onClick={() => onChange({ ...rule, patches: [...patches, { operation: 'replace', path: '', value: '' }] })}>
              Add a patch
            </Action>
          </Box>
          <Box sx={{ fontSize: t.type.small, color: t.muted }}>A value is text; for a number, an object or a list write its JSON, Velero decodes it.</Box>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, pl: { md: '256px' } }}>
          {merge.map((p, i) => (
            <TextField
              key={i}
              multiline
              minRows={3}
              value={p.patchData}
              onChange={e => onChange({ ...rule, [kind]: merge.map((x, j) => (j === i ? { patchData: e.target.value } : x)) })}
              inputProps={{ 'aria-label': `Patch ${i + 1}, JSON or YAML`, spellCheck: false, style: { fontFamily: t.font.mono, fontSize: t.type.small } }}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

/* ---------------------------------------------------- modifier ConfigMap */

function ModifierEditor({ name, initialName }: { name: string; initialName?: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const named = useNamedConfigMaps();
  const isNew = name === 'new';
  const live = isNew ? null : v.configMaps.items.find(c => c.metadata.name === name) ?? null;
  const text = live ? modifierText(live) : null;
  const initial = React.useMemo<ModifierDoc>(() => {
    if (text && 'text' in text) {
      const p = parseModifiers(text.text);
      if (p.doc && Array.isArray(p.doc.resourceModifierRules)) return p.doc;
    }
    return { version: 'v1', resourceModifierRules: [] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live?.metadata.resourceVersion]);
  const [doc, setDoc] = React.useState<ModifierDoc>(initial);
  const [cmName, setCmName] = React.useState(isNew ? initialName ?? 'restore-modifiers' : name);
  const [tab, setTab] = React.useState<'form' | 'yaml'>('form');
  React.useEffect(() => setDoc(initial), [initial]);
  if (!isNew && !live) {
    if (!v.configMaps.loaded) return <Page>{null}</Page>;
    return (
      <Page>
        <Empty icon="mdi:file-document-remove-outline" title={`No ConfigMap ${name}`} action={<LinkAction to={hrefFor('restores', 'modifiers')}>All modifiers</LinkAction>}>
          {v.server.configMaps.defaultResourceModifier === name ? "The server names it as its default modifiers but it does not exist: Velero warns and restores without them." : `There is no ConfigMap ${name} in ${v.ns}.`}
        </Empty>
        {v.server.configMaps.defaultResourceModifier === name && (
          <Box>
            <LinkAction to={hrefFor('restores', 'modifiers', 'new', undefined, { name })} variant="contained">
              Create it
            </LinkAction>
          </Box>
        )}
      </Page>
    );
  }
  const problems = parseModifiers(toModifierYaml(doc)).problems;
  const badName = isNew ? nameProblem(cmName, 253) ?? (v.configMaps.items.some(c => c.metadata.name === cmName) ? `A ConfigMap ${cmName} exists.` : null) : null;
  const keyProblem = text && 'problem' in text ? text.problem : null;
  const usedBy = v.restores.items.filter(r => r.spec?.resourceModifier?.name === name).length;
  const isDefault = v.server.configMaps.defaultResourceModifier === (isNew ? cmName : name);
  const namespaces = v.namespaces.items.map(n => n.metadata.name).sort();
  const save = () => {
    const key = text && 'key' in text ? text.key : 'resource-modifiers.yaml';
    const after = modifierConfigMap(isNew ? cmName : name, v.ns, doc, key, live ?? undefined);
    previewChange({
      title: isNew ? `Create resource modifiers ${cmName}` : `Change resource modifiers ${name}`,
      op: isNew ? 'create' : 'update',
      before: live,
      after,
      action: isNew ? 'Create' : 'Save',
      consequences: [
        `${doc.resourceModifierRules.length} ${doc.resourceModifierRules.length === 1 ? 'rule' : 'rules'}, applied in order to each object a restore brings back, before it is created.`,
        isDefault ? 'The server applies it to every restore that names no modifiers of its own.' : 'It applies to the restores that name it (spec.resourceModifier); restores already done are not changed.',
      ],
      note: 'Velero reads it when a restore that uses it starts.',
      onDone: () => {
        if (isNew) nav.go('restores', 'modifiers', cmName);
      },
    });
  };
  const reason = editReason(v) ?? badName ?? (problems.length ? 'Fix the problems first' : null);
  const remove = () =>
    live &&
    deleteConfigMap({
      cm: live,
      what: 'resource modifiers',
      consequences: [
        usedBy ? `${usedBy} ${usedBy === 1 ? 'restore names' : 'restores name'} it: they are done, and keep what it changed.` : 'No restore names it.',
        'A restore that names it from now on fails validation.',
      ],
      onDone: () => nav.go('restores', 'modifiers'),
    });
  return (
    <Page
      title={isNew ? 'New resource modifiers' : `Resource modifiers ${name}`}
      subtitle="Rules that change objects as a restore brings them back: another storage class, fewer replicas, an annotation removed. Each rule says what it applies to, then how to change it."
    >
      {keyProblem && <Notice tone="err" title="Velero cannot read this ConfigMap">{keyProblem} Saving writes the rules under one key.</Notice>}
      {isDefault && <Notice tone="idle" title="The server's default modifiers">Velero applies them to every restore that names no modifiers of its own (unless it skips them).</Notice>}
      <Panel dense>
        <Box sx={{ px: 2, pt: 1 }}>
          {isNew && (
            <Field label="Name" field="metadata.name" problem={badName}>
              <TextInput value={cmName} onChange={x => setCmName((x ?? '').trim())} mono width={360} />
            </Field>
          )}
          {!isNew && usedBy > 0 && <Box sx={{ fontSize: t.type.small, color: t.muted, py: 1 }}>Named by {usedBy} {usedBy === 1 ? 'restore' : 'restores'}.</Box>}
        </Box>
        <Tabs value={tab} onChange={(_e, x) => setTab(x)} aria-label="Form or YAML" sx={{ px: 2, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none', fontSize: t.type.body } }}>
          <Tab value="form" label="Rules" />
          <Tab value="yaml" label="YAML" />
        </Tabs>
        <Box sx={{ px: 2, pb: 2 }}>
          {tab === 'form' ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1.5 }}>
              {doc.resourceModifierRules.map((r, i) => (
                <RuleEditor
                  key={i}
                  n={i + 1}
                  rule={r}
                  namespaces={namespaces}
                  onChange={x => setDoc({ ...doc, resourceModifierRules: doc.resourceModifierRules.map((y, j) => (j === i ? x : y)) })}
                  onRemove={() => setDoc({ ...doc, resourceModifierRules: doc.resourceModifierRules.filter((_, j) => j !== i) })}
                />
              ))}
              <FormSection title="Add a rule" intro="From a template, then adjust it.">
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, pt: 1 }}>
                  {MODIFIER_TEMPLATES.map(m => (
                    <Box key={m.id} sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', flexWrap: 'wrap' }}>
                      <Action icon="mdi:plus" onClick={() => setDoc({ ...doc, resourceModifierRules: [...doc.resourceModifierRules, JSON.parse(JSON.stringify(m.rule))] })}>
                        {m.title}
                      </Action>
                      <Box sx={{ fontSize: t.type.small, color: t.muted }}>{m.text}</Box>
                    </Box>
                  ))}
                  <Box>
                    <Action icon="mdi:plus" onClick={() => setDoc({ ...doc, resourceModifierRules: [...doc.resourceModifierRules, { conditions: { groupResource: '' }, patches: [{ operation: 'replace', path: '', value: '' }] }] })}>
                      An empty rule
                    </Action>
                  </Box>
                </Box>
              </FormSection>
            </Box>
          ) : (
            <Box sx={{ pt: 2 }}>
              <YamlInput label="The rules as YAML" rows={22} value={doc} onChange={x => x && typeof x === 'object' && setDoc(x as ModifierDoc)} />
            </Box>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', borderTop: `1px solid ${t.rule}`, px: 2, py: 1.5 }}>
          {problems.length > 0 && (
            <Box sx={{ flex: '1 1 300px', fontSize: t.type.small }}>
              {problems.slice(0, 6).map(p => (
                <Box key={p}>
                  <StateLabel tone="err">{p}</StateLabel>
                </Box>
              ))}
            </Box>
          )}
          <Box sx={{ flex: 1 }} />
          {!isNew && (
            <Action color="error" icon="mdi:delete-outline" onClick={remove} reason={editReason(v) ?? (named.has(name) ? `The server flag --default-resource-modifier-configmap names it: Velero would not start without it` : null)}>
              Delete
            </Action>
          )}
          <LinkAction to={hrefFor('restores', 'modifiers')} variant="text">
            Cancel
          </LinkAction>
          <Action variant="contained" onClick={save} reason={reason}>
            {isNew ? 'Create' : 'Save'}
          </Action>
        </Box>
      </Panel>
    </Page>
  );
}

/* ------------------------------------------------------ plugin mappings */

function PluginMapping({ action }: { action: PluginAction }) {
  const t = useTokens();
  const v = useVelero();
  const found = pluginConfigMaps(v.configMaps.items, action);
  const live = found.length === 1 ? found[0] : null;
  const [data, setData] = React.useState<Record<string, string>>(live?.data ?? {});
  React.useEffect(() => setData(live?.data ?? {}), [live?.metadata.resourceVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const classes = v.storageClasses.items.map(c => c.metadata.name).sort();
  const isClass = action === 'change-storage-class';
  const save = () => {
    const after: Obj = live ? { ...live, data: Object.keys(data).length ? data : undefined } : pluginConfigMap(action, v.ns, data);
    previewChange({
      title: `${live ? 'Change' : 'Create'} the ${isClass ? 'storage class' : 'image'} mapping`,
      op: live ? 'update' : 'create',
      before: live,
      after,
      action: live ? 'Save' : 'Create',
      consequences: [
        'It applies to every restore from now on, whatever backup it reads.',
        isClass ? 'Claims, volumes and StatefulSet claim templates of a listed class get the new one.' : 'Images of pods and their controllers that contain the old part get it replaced by the new one.',
      ],
      note: 'Velero reads it by its labels, at each restore.',
    });
  };
  const remove = (cm: Obj) =>
    deleteConfigMap({
      cm,
      what: `the ${isClass ? 'storage class' : 'image'} mapping`,
      consequences: [
        found.length > 1 ? 'The other ConfigMap with the label is then the only one: Velero uses it from the next restore.' : `Restores from now on keep ${isClass ? 'the storage classes' : 'the images'} of the backup.`,
        'Restores already done are not changed.',
      ],
    });
  const bad = isClass ? Object.entries(data).filter(([, to]) => to && !classes.includes(to)) : Object.entries(data).filter(([, x]) => !imageRule(x));
  return (
    <Panel
      id={action}
      title={isClass ? 'Storage class mapping' : 'Image mapping'}
      actions={live ? <Mono muted>{live.metadata.name}</Mono> : undefined}
    >
      <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '80ch', mb: 1.5 }}>
        {isClass
          ? "Velero's built-in action: a volume of one of these classes is restored with the other. For restoring into a cluster whose storage differs. It applies to every restore."
          : "Velero's built-in action: in the images of pods, Deployments, StatefulSets, DaemonSets, ReplicaSets, Jobs and CronJobs, the old part is replaced by the new one. For another registry. It applies to every restore."}
      </Box>
      {found.length > 1 ? (
        <Notice tone="err" title="Two ConfigMaps carry its label">
          Velero refuses both: every restore fails on the objects this action handles. Keep one of {found.map(c => c.metadata.name).join(', ')} and delete the others.
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
            {found.map(c => (
              <Action key={c.metadata.name} color="error" icon="mdi:delete-outline" onClick={() => remove(c)} reason={editReason(v)}>
                {`Delete ${c.metadata.name}`}
              </Action>
            ))}
          </Box>
        </Notice>
      ) : (
        <>
          {isClass ? (
            <KeyValueInput value={data} onChange={x => setData(x ?? {})} keyLabel="Class in the backup" valueLabel={`Class in this cluster${classes.length ? ` (${classes.slice(0, 3).join(', ')}…)` : ''}`} />
          ) : (
            <KeyValueInput value={data} onChange={x => setData(x ?? {})} keyLabel="Rule name" valueLabel="old part,new part" />
          )}
          {bad.length > 0 && (
            <Box sx={{ mt: 1, fontSize: t.type.small }}>
              <StateLabel tone="warn">
                {isClass ? `Not a class of this cluster: ${bad.map(([, x]) => x).join(', ')}.` : `Write each as "old part,new part": ${bad.map(([k]) => k).join(', ')}.`}
              </StateLabel>
            </Box>
          )}
          <Box sx={{ mt: 1.5, display: 'flex', gap: 1 }}>
            <Action variant="contained" onClick={save} reason={editReason(v) ?? (JSON.stringify(data) === JSON.stringify(live?.data ?? {}) ? 'Nothing changed' : null)}>
              {live ? 'Save' : 'Create'}
            </Action>
            {live && (
              <Action color="error" icon="mdi:delete-outline" onClick={() => remove(live)} reason={editReason(v)}>
                Delete
              </Action>
            )}
          </Box>
        </>
      )}
    </Panel>
  );
}

/* ----------------------------------------------------------------- list */

function ModifierList({ show }: { show: string | null }) {
  const t = useTokens();
  const v = useVelero();
  const mods = v.configMaps.items.filter(isModifierConfigMap).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  const def = v.server.configMaps.defaultResourceModifier;
  // Not read (the role, an error): nothing is said missing.
  const read = readItems(v.configMaps) !== null;
  React.useEffect(() => {
    if (show) document.getElementById(show)?.scrollIntoView({ block: 'start' });
  }, [show]);
  return (
    <Page
      title="Changes on the way in"
      subtitle="What Velero changes in objects as a restore brings them back: resource modifiers named by a restore (or the server's default), and two mappings Velero applies to every restore."
      actions={
        <LinkAction to={hrefFor('restores', 'modifiers', 'new')} variant="contained" reason={editReason(v)}>
          New resource modifiers
        </LinkAction>
      }
    >
      <Panel title="Resource modifiers" dense>
        <ListProblem list={v.configMaps} what="the ConfigMaps in Velero's namespace" role={CONFIGMAPS_ROLE} />
        {read && def && !v.configMaps.items.some(c => c.metadata.name === def) && (
          <Box sx={{ p: 2, borderBottom: `1px solid ${t.rule}` }}>
            <StateLabel tone="idle">
              The server names <Mono>{def}</Mono> as its default modifiers; it does not exist, so restores run without default changes.
            </StateLabel>{' '}
            <RLink to={hrefFor('restores', 'modifiers', 'new', undefined, { name: def })}>Create it</RLink>
          </Box>
        )}
        {!mods.length && read ? (
          <Empty icon="mdi:file-document-edit-outline" title="No resource modifiers">
            A restore can name a ConfigMap of rules that change objects before they are created.
          </Empty>
        ) : (
          mods.map((c, i) => {
            const p = 'text' in modifierText(c) ? parseModifiers((modifierText(c) as { text: string }).text) : { doc: null, problems: [(modifierText(c) as { problem: string }).problem] };
            const used = v.restores.items.filter(r => r.spec?.resourceModifier?.name === c.metadata.name).length;
            return (
              <Box key={c.metadata.name} sx={{ px: 2, py: 1.25, borderTop: i ? `1px solid ${t.rule}` : 'none', display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <RLink to={hrefFor('restores', 'modifiers', c.metadata.name)}>
                  <Mono>{c.metadata.name}</Mono>
                </RLink>
                {c.metadata.name === def && <Box sx={{ fontSize: t.type.small, color: t.muted }}>the server&apos;s default</Box>}
                <Box sx={{ flex: 1, fontSize: t.type.body, color: t.muted }}>
                  {p.problems.length ? (
                    <StateLabel tone="err">{p.problems[0]}</StateLabel>
                  ) : (
                    `${p.doc?.resourceModifierRules.length} ${p.doc?.resourceModifierRules.length === 1 ? 'rule' : 'rules'}: ${p.doc?.resourceModifierRules.map(r => r.conditions?.groupResource).join(', ')}`
                  )}
                </Box>
                <Box sx={{ fontSize: t.type.small, color: t.muted }}>{used ? `named by ${used} ${used === 1 ? 'restore' : 'restores'}` : ''}</Box>
              </Box>
            );
          })
        )}
      </Panel>
      <PluginMapping action="change-storage-class" />
      <PluginMapping action="change-image-name" />
    </Page>
  );
}

export function ModifiersView({ b, query }: ViewProps) {
  if (b === 'new') return <ModifierEditor name="new" initialName={query.get('name') ?? undefined} />;
  if (b) return <ModifierEditor key={b} name={b} />;
  return <ModifierList show={query.get('show')} />;
}
