import fs from 'fs';
import yaml from 'js-yaml';
import path from 'path';
import { CONFIGMAP_KEYS, COVERAGE, coverOf, pendingByView } from './coverage';

// Spec §4.1: every spec field of every Velero CRD of the pinned version is
// mapped to the screen that shows and edits it. The CRDs are vendored from
// the v1.19.0 CLI (test/crds/v1.19.0); a new Velero version gets a new
// directory and this test says which fields are new.

const DIR = path.resolve('test', 'crds', 'v1.19.0');

interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  additionalProperties?: Schema | boolean;
}

/** Every field path under spec: "spec.a.b", "spec.list[].x", "spec.map{}". */
function paths(s: Schema | undefined, base: string, out: string[] = []): string[] {
  if (!s) return out;
  for (const [k, v] of Object.entries(s.properties ?? {})) {
    const p = `${base}.${k}`;
    out.push(p);
    paths(v, p, out);
    if (v.type === 'array' && v.items) {
      out.push(`${p}[]`);
      paths(v.items, `${p}[]`, out);
    }
    if (v.additionalProperties && typeof v.additionalProperties === 'object') {
      out.push(`${p}{}`);
      paths(v.additionalProperties, `${p}{}`, out);
    }
  }
  return out;
}

const crds = fs
  .readdirSync(DIR)
  .filter(f => f.endsWith('.yaml'))
  .map(f => yaml.load(fs.readFileSync(path.join(DIR, f), 'utf8')) as any);

const fields = new Map<string, string[]>(
  crds.map(c => [c.spec.names.kind as string, paths(c.spec.versions.find((v: any) => v.storage).schema.openAPIV3Schema.properties.spec, 'spec')])
);

describe('coverage of the Velero v1.19.0 CRDs', () => {
  it('has the 13 kinds of the vendored CRDs, and a table for each', () => {
    expect([...fields.keys()].sort()).toEqual(Object.keys(COVERAGE).sort());
    expect(fields.size).toBe(13);
  });

  it('maps every spec field to a screen', () => {
    const unmapped: string[] = [];
    for (const [kind, list] of fields) for (const p of list) if (!coverOf(kind, p)) unmapped.push(`${kind} ${p}`);
    expect(unmapped).toEqual([]);
  });

  it('maps nothing the CRDs do not have', () => {
    const stale: string[] = [];
    // "spec" itself is allowed: a screen that shows a whole spec Velero writes.
    for (const [kind, entries] of Object.entries(COVERAGE)) for (const e of entries) if (e.path !== 'spec' && !(fields.get(kind) ?? []).includes(e.path)) stale.push(`${kind} ${e.path}`);
    expect(stale).toEqual([]);
  });

  it('maps each field once', () => {
    for (const [kind, entries] of Object.entries(COVERAGE)) {
      const seen = entries.map(e => e.path);
      expect(seen.length, kind).toBe(new Set(seen).size);
    }
  });

  it('the Backups, Schedules, Restores and Locations screens are built; the rest says which screen is pending', () => {
    for (const kind of ['Backup', 'DeleteBackupRequest', 'Schedule', 'Restore', 'BackupStorageLocation', 'VolumeSnapshotLocation'])
      expect(COVERAGE[kind].filter(e => e.status !== 'done').map(e => `${kind} ${e.path}`)).toEqual([]);
    for (const view of ['schedules', 'restores', 'locations']) expect(Object.keys(pendingByView())).not.toContain(view);
    expect(CONFIGMAP_KEYS.filter(k => k.view === 'restores' && k.status !== 'done')).toEqual([]);
  });

  it('lists the keys of the ConfigMaps Velero reads', () => {
    expect(CONFIGMAP_KEYS.length).toBeGreaterThan(15);
    expect(CONFIGMAP_KEYS.map(k => k.key)).toEqual(expect.arrayContaining(['loadConcurrency', 'backupPVC', 'privilegedFsBackup', 'volumePolicies', 'resourceModifierRules']));
  });
});
