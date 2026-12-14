/*
 * Changes Velero makes to objects as it restores them:
 *
 * - Resource modifiers (pkg/resourcemodifiers at v1.19.0): a ConfigMap in
 *   Velero's namespace with exactly one data key holding YAML
 *   `version: v1` and `resourceModifierRules`, read with UnmarshalStrict
 *   (unknown keys refused). A rule matches on conditions (groupResource
 *   required, a glob with "." as separator: "*", "*.apps"; namespaces are
 *   the backup's, not the new names; resourceNameRegex; labelSelector;
 *   matches, each a JSON Patch "test") and applies one kind of patch:
 *   JSON patches (operation add, remove, replace, move, copy, test; path;
 *   from; value, a string), merge patches or strategic merge patches
 *   (patchData, YAML or JSON). A restore names it in spec.resourceModifier;
 *   the server may apply a default one (--default-resource-modifier-configmap).
 *   A per-restore modifier that does not validate fails the restore.
 * - The plugin ConfigMaps of the built-in restore actions
 *   (pkg/restore/actions): labelled velero.io/plugin-config and
 *   velero.io/change-storage-class or velero.io/change-image-name =
 *   RestoreItemAction; they apply to every restore, and Velero fails
 *   when two ConfigMaps carry the same label.
 */

import yaml from 'js-yaml';
import { Obj } from './types';

export interface JsonPatch {
  operation: string;
  path: string;
  from?: string;
  value?: string;
}

export interface ModifierRule {
  conditions: {
    groupResource: string;
    resourceNameRegex?: string;
    namespaces?: string[];
    labelSelector?: { matchLabels?: Record<string, string>; matchExpressions?: unknown[] };
    matches?: { path: string; value?: string }[];
  };
  patches?: JsonPatch[];
  mergePatches?: { patchData: string }[];
  strategicPatches?: { patchData: string }[];
}

export interface ModifierDoc {
  version: string;
  resourceModifierRules: ModifierRule[];
}

export const OPERATIONS = ['add', 'remove', 'replace', 'move', 'copy', 'test'];

const RULE_KEYS = ['conditions', 'patches', 'mergePatches', 'strategicPatches'];
const CONDITION_KEYS = ['groupResource', 'resourceNameRegex', 'namespaces', 'labelSelector', 'matches'];
const PATCH_KEYS = ['operation', 'path', 'from', 'value'];

/** The YAML of a modifier ConfigMap's only data key, or why it is not one. */
export function modifierText(cm: Obj): { key: string; text: string } | { problem: string } {
  const keys = Object.keys(cm.data ?? {});
  if (keys.length !== 1) return { problem: `Velero needs exactly one data key in the ConfigMap; it has ${keys.length}.` };
  return { key: keys[0], text: String(cm.data[keys[0]]) };
}

/** Problems Velero would refuse the modifiers for, in words (empty: valid). */
export function modifierProblems(doc: unknown): string[] {
  const out: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['Not a resource modifiers document: it needs version and resourceModifierRules.'];
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!['version', 'resourceModifierRules'].includes(k)) out.push(`Unknown key ${k}: Velero refuses unknown keys.`);
  if (String(d.version ?? '').toLowerCase() !== 'v1') out.push('version must be v1.');
  const rules = d.resourceModifierRules;
  if (!Array.isArray(rules) || !rules.length) {
    out.push('It needs at least one rule.');
    return out;
  }
  rules.forEach((r: any, i: number) => {
    const n = `Rule ${i + 1}`;
    if (!r || typeof r !== 'object') return out.push(`${n}: not a rule.`);
    for (const k of Object.keys(r)) if (!RULE_KEYS.includes(k)) out.push(`${n}: unknown key ${k}.`);
    const c = r.conditions ?? {};
    for (const k of Object.keys(c)) if (!CONDITION_KEYS.includes(k)) out.push(`${n}: unknown condition ${k}.`);
    if (!c.groupResource) out.push(`${n}: which resources it applies to (groupResource) is required.`);
    if (c.resourceNameRegex) {
      try {
        new RegExp(c.resourceNameRegex);
      } catch {
        out.push(`${n}: the name pattern is not a regular expression.`);
      }
    }
    for (const m of c.matches ?? []) if (!m?.path) out.push(`${n}: a match without a path.`);
    const kinds = [r.patches, r.mergePatches, r.strategicPatches].filter(x => Array.isArray(x) && x.length).length;
    if (kinds > 1) out.push(`${n}: only one kind of patch per rule (JSON patches, merge patches or strategic patches).`);
    if (kinds === 0) out.push(`${n}: no patch: Velero reports an error for every object it matches.`);
    for (const p of r.patches ?? []) {
      for (const k of Object.keys(p ?? {})) if (!PATCH_KEYS.includes(k)) out.push(`${n}: unknown patch key ${k}.`);
      if (!OPERATIONS.includes(String(p?.operation ?? '').toLowerCase())) out.push(`${n}: "${p?.operation ?? ''}" is not a JSON Patch operation.`);
      if (!p?.path) out.push(`${n}: a patch without a path.`);
      if (p?.value !== undefined && typeof p.value !== 'string') out.push(`${n}: the value of ${p.path} must be text (quote it; for an object or a list, write its JSON as text).`);
      if (['move', 'copy'].includes(String(p?.operation).toLowerCase()) && !p?.from) out.push(`${n}: ${p.operation} needs from.`);
    }
    for (const p of [...(r.mergePatches ?? []), ...(r.strategicPatches ?? [])]) if (typeof p?.patchData !== 'string' || !p.patchData.trim()) out.push(`${n}: a merge patch without patchData.`);
  });
  return out;
}

/** Parses the YAML of a modifier document. */
export function parseModifiers(text: string): { doc: ModifierDoc | null; problems: string[] } {
  let doc: unknown;
  try {
    doc = yaml.load(text);
  } catch (e) {
    return { doc: null, problems: [`Not valid YAML: ${(e as Error).message.split('\n')[0]}`] };
  }
  const problems = modifierProblems(doc);
  return { doc: (doc as ModifierDoc) ?? null, problems };
}

export const toModifierYaml = (d: ModifierDoc) => yaml.dump(d, { lineWidth: 120, noRefs: true, quotingType: '"' });

/** A ConfigMap for a modifier document (one data key). */
export function modifierConfigMap(name: string, namespace: string, doc: ModifierDoc, key = 'resource-modifiers.yaml', base?: Obj): Obj {
  return {
    ...(base ?? {}),
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { ...(base?.metadata ?? { name, namespace }), name, namespace, labels: { ...(base?.metadata.labels ?? {}), 'cellar.magesgate.com/kind': 'resource-modifiers' } },
    data: { [key]: toModifierYaml(doc) },
  };
}

/** Is this ConfigMap a resource modifiers document? */
export function isModifierConfigMap(cm: Obj): boolean {
  if (cm.metadata.labels?.['cellar.magesgate.com/kind'] === 'resource-modifiers') return true;
  const t = modifierText(cm);
  return 'text' in t && /resourceModifierRules\s*:/.test(t.text);
}

export interface ModifierTemplate {
  id: string;
  title: string;
  text: string;
  rule: ModifierRule;
}

export const MODIFIER_TEMPLATES: ModifierTemplate[] = [
  {
    id: 'storage-class',
    title: 'Another storage class for some claims',
    text: 'Volume claims of the class standard get premium instead (only when they have it).',
    rule: {
      conditions: { groupResource: 'persistentvolumeclaims', resourceNameRegex: '.*' },
      patches: [
        { operation: 'test', path: '/spec/storageClassName', value: 'standard' },
        { operation: 'replace', path: '/spec/storageClassName', value: 'premium' },
      ],
    },
  },
  {
    id: 'scale-down',
    title: 'Restore Deployments stopped',
    text: 'Every Deployment comes back with 0 replicas, to look at it before it runs.',
    rule: { conditions: { groupResource: 'deployments.apps' }, mergePatches: [{ patchData: '{"spec": {"replicas": 0}}' }] },
  },
  {
    id: 'drop-annotation',
    title: 'Remove an annotation',
    text: 'Removes an annotation (here example.com/owner) from every Pod.',
    rule: { conditions: { groupResource: 'pods' }, mergePatches: [{ patchData: '{"metadata": {"annotations": {"example.com/owner": null}}}' }] },
  },
  {
    id: 'image',
    title: "Another image for a container",
    text: 'The container named app of Deployments named web gets another image (strategic merge by container name).',
    rule: { conditions: { groupResource: 'deployments.apps', resourceNameRegex: '^web$' }, strategicPatches: [{ patchData: '{"spec": {"template": {"spec": {"containers": [{"name": "app", "image": "registry.example.com/web:1.2"}]}}}}' }] },
  },
];

/* ------------------------------------------------- plugin ConfigMaps */

export type PluginAction = 'change-storage-class' | 'change-image-name';

export const PLUGIN_LABEL = 'velero.io/plugin-config';
export const actionLabel = (a: PluginAction) => `velero.io/${a}`;

/** The ConfigMaps Velero would read for a built-in restore action (two or more: it fails). */
export function pluginConfigMaps(cms: Obj[], a: PluginAction): Obj[] {
  return cms.filter(c => c.metadata.labels && PLUGIN_LABEL in c.metadata.labels && c.metadata.labels[actionLabel(a)] === 'RestoreItemAction');
}

/** A new plugin ConfigMap, labelled as Velero looks for it. */
export function pluginConfigMap(a: PluginAction, namespace: string, data: Record<string, string>): Obj {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: `${a}-config`, namespace, labels: { [PLUGIN_LABEL]: '', [actionLabel(a)]: 'RestoreItemAction' } },
    data,
  };
}

/** Image rules: "<old part>,<new part>" (Velero splits at the first comma). */
export function imageRule(value: string): { from: string; to: string } | null {
  const i = value.indexOf(',');
  if (i < 0) return null;
  return { from: value.slice(0, i).trim(), to: value.slice(i + 1).trim() };
}
