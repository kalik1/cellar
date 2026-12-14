import { imageRule, isModifierConfigMap, MODIFIER_TEMPLATES, modifierConfigMap, modifierProblems, modifierText, parseModifiers, pluginConfigMap, pluginConfigMaps } from './modifiers';

const DOC = `version: v1
resourceModifierRules:
- conditions:
    groupResource: persistentvolumeclaims
    resourceNameRegex: "^mysql.*$"
    namespaces: [bar, foo]
    labelSelector:
      matchLabels: {foo: bar}
  patches:
  - operation: replace
    path: "/spec/storageClassName"
    value: "premium"
  - operation: remove
    path: "/metadata/labels/test"
`;

describe('resource modifiers, as Velero 1.19 validates them', () => {
  it("accepts the docs' example", () => {
    expect(parseModifiers(DOC).problems).toEqual([]);
  });

  it('refuses what Velero refuses', () => {
    expect(modifierProblems({ version: 'v2', resourceModifierRules: [] })).toEqual(['version must be v1.', 'It needs at least one rule.']);
    expect(modifierProblems({ version: 'v1', resourceModifierRules: [{ conditions: {}, patches: [{ operation: 'replace', path: '/x', value: 'y' }] }] })[0]).toMatch(/groupResource/);
    expect(modifierProblems({ version: 'v1', resourceModifierRules: [{ conditions: { groupResource: 'pods' }, patches: [{ operation: 'put', path: '/x' }] }] })[0]).toMatch(/not a JSON Patch operation/);
    expect(modifierProblems({ version: 'v1', resourceModifierRules: [{ conditions: { groupResource: 'pods' }, patches: [{ operation: 'add', path: '/spec/replicas', value: 3 }] }] })[0]).toMatch(/must be text/);
    expect(modifierProblems({ version: 'v1', resourceModifierRules: [{ conditions: { groupResource: 'pods' }, patches: [{ operation: 'add', path: '/a', value: 'b' }], mergePatches: [{ patchData: '{}' }] }] })[0]).toMatch(/only one kind/);
    expect(modifierProblems({ version: 'v1', resourceModifierRules: [{ conditions: { groupResource: 'pods', colour: 'red' }, mergePatches: [{ patchData: '{}' }] }] })[0]).toMatch(/unknown condition colour/);
    expect(modifierProblems({ version: 'v1', extra: 1, resourceModifierRules: [{ conditions: { groupResource: 'pods' }, mergePatches: [{ patchData: '{}' }] }] })[0]).toMatch(/Unknown key extra/);
    expect(parseModifiers('version: [').problems[0]).toMatch(/Not valid YAML/);
  });

  it('every template is valid', () => {
    for (const t of MODIFIER_TEMPLATES) expect(modifierProblems({ version: 'v1', resourceModifierRules: [t.rule] }), t.id).toEqual([]);
  });

  it('a ConfigMap with exactly one data key, values written as text', () => {
    const cm = modifierConfigMap('mods', 'velero', parseModifiers(DOC).doc!);
    expect(Object.keys(cm.data)).toEqual(['resource-modifiers.yaml']);
    // A text that looks like a number stays text when written (Velero reads value as a string).
    const three = modifierConfigMap('m', 'velero', { version: 'v1', resourceModifierRules: [{ conditions: { groupResource: 'deployments.apps' }, patches: [{ operation: 'replace', path: '/spec/replicas', value: '3' }] }] });
    expect(parseModifiers(three.data['resource-modifiers.yaml']).problems).toEqual([]);
    expect(parseModifiers(cm.data['resource-modifiers.yaml']).doc?.resourceModifierRules[0].patches?.[0].value).toBe('premium');
    expect(isModifierConfigMap(cm)).toBe(true);
    expect(modifierText({ metadata: { name: 'x' }, data: { a: '1', b: '2' } })).toHaveProperty('problem');
    expect(isModifierConfigMap({ metadata: { name: 'x' }, data: { 'policy.yaml': 'version: v1\nvolumePolicies: []' } })).toBe(false);
  });
});

describe('the plugin ConfigMaps of the built-in restore actions', () => {
  it('found by their labels, as Velero looks for them', () => {
    const sc = pluginConfigMap('change-storage-class', 'velero', { standard: 'premium' });
    expect(sc.metadata.labels).toEqual({ 'velero.io/plugin-config': '', 'velero.io/change-storage-class': 'RestoreItemAction' });
    expect(pluginConfigMaps([sc, pluginConfigMap('change-image-name', 'velero', {})], 'change-storage-class').length).toBe(1);
  });

  it('image rules split at the first comma', () => {
    expect(imageRule('1.1.1.1:5000,2.2.2.2:3000')).toEqual({ from: '1.1.1.1:5000', to: '2.2.2.2:3000' });
    expect(imageRule('nocomma')).toBeNull();
  });
});
