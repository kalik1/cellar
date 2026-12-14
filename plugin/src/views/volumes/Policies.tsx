/*
 * The volume policies Velero can read: the global ConfigMap the server
 * flag names (every backup reads it), and the resource policy ConfigMaps
 * of Velero's namespace that backups and schedules name in
 * spec.resourcePolicy, with who uses each and whether Velero accepts it.
 */

import Box from '@mui/material/Box';
import yaml from 'js-yaml';
import React from 'react';
import { readItems, useVelero } from '../../api/velero';
import { parsePolicies, policySummary } from '../../model/policies';
import { Obj } from '../../model/types';
import { VM_LABEL } from '../../model/vms';
import { ListProblem } from '../../shell/Gate';
import { hrefFor, useNav } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Empty, LinkAction, Mono, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { CONFIGMAPS_ROLE } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { ADMIN, Footnote,useConfigMapRights  } from '../server/cm';
import { FlagNote } from '../server/owner';

/** A ConfigMap that holds resource policies: one value whose YAML has a version and a policy key. */
export function looksLikePolicies(cm: Obj): boolean {
  const vals = Object.values(cm.data ?? {}) as string[];
  if (vals.length !== 1) return false;
  try {
    const d = yaml.load(vals[0]) as any;
    return !!d && typeof d === 'object' && 'version' in d && ['volumePolicies', 'includeExcludePolicy', 'namespacedFilterPolicies', 'clusterScopedFilterPolicy'].some(k => k in d);
  } catch {
    return false;
  }
}

export interface PolicyCm {
  cm: Obj | null;
  name: string;
  global: boolean;
  schedules: string[];
  backups: number;
  vm?: string;
}

/** Every resource policy ConfigMap Velero may read, with who uses it. */
export function usePolicyConfigMaps(): PolicyCm[] {
  const v = useVelero();
  const cms = readItems(v.configMaps) ?? [];
  const globalName = v.server.configMaps.globalVolumePolicies;
  return React.useMemo(() => {
    const ref = (spec: any) => ((spec?.resourcePolicy?.kind ?? '').toLowerCase() === 'configmap' ? (spec.resourcePolicy.name as string) : undefined);
    const names = new Set<string>();
    if (globalName) names.add(globalName);
    for (const s of v.schedules.items) if (ref(s.spec?.template)) names.add(ref(s.spec?.template) as string);
    for (const b of v.backups.items) if (ref(b.spec)) names.add(ref(b.spec) as string);
    for (const c of cms) if (looksLikePolicies(c)) names.add(c.metadata.name);
    return [...names].sort().map(name => ({
      name,
      cm: cms.find(c => c.metadata.name === name) ?? null,
      global: name === globalName,
      schedules: v.schedules.items.filter(s => ref(s.spec?.template) === name).map(s => s.metadata.name),
      backups: v.backups.items.filter(b => ref(b.spec) === name).length,
      vm: cms.find(c => c.metadata.name === name)?.metadata.labels?.[VM_LABEL],
    }));
  }, [cms, globalName, v.schedules.items, v.backups.items]);
}

export function Policies() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const rows = usePolicyConfigMaps();
  const rights = useConfigMapRights();
  const globalName = v.server.configMaps.globalVolumePolicies;
  // The ConfigMaps could not be read (the role): a policy is not "missing" then.
  const unread = readItems(v.configMaps) === null;
  const cols: Column<PolicyCm>[] = [
    { id: 'name', header: 'ConfigMap', sort: r => `${r.global ? 0 : 1}${r.name}`, cell: r => <Mono>{r.name}</Mono>, width: 300 },
    {
      id: 'state',
      header: 'Velero',
      sort: r => (r.cm ? parsePolicies(r.cm, r.global).problems.length : 99),
      cell: r => {
        if (!r.cm) return unread ? <StateLabel tone="idle">Cannot read</StateLabel> : <StateLabel tone="err">Missing</StateLabel>;
        const p = parsePolicies(r.cm, r.global);
        return p.problems.length ? <StateLabel tone="err" title={p.problems.join('\n')}>Refused: {p.problems[0]}</StateLabel> : <StateLabel tone={policySummary(p.doc) === 'No policy' ? 'idle' : 'ok'}>{policySummary(p.doc)}</StateLabel>;
      },
      width: 320,
    },
    {
      id: 'used',
      header: 'Read by',
      sort: r => (r.global ? 1000 : r.schedules.length * 10 + r.backups),
      cell: r =>
        r.global ? (
          'every backup (the global policies)'
        ) : r.vm ? (
          `backups of the virtual machine ${r.vm}`
        ) : r.schedules.length || r.backups ? (
          [r.schedules.length ? `schedules ${r.schedules.join(', ')}` : '', r.backups ? `${r.backups} backup${r.backups === 1 ? '' : 's'}` : ''].filter(Boolean).join('; ')
        ) : (
          <Box component="span" sx={{ color: t.muted }}>no backup or schedule names it</Box>
        ),
    },
  ];
  return (
    <Panel
      title="Volume policies"
      dense
      actions={
        <LinkAction to={hrefFor('volumes', 'policies', 'new')} icon="mdi:plus" reason={rights.create === false ? ADMIN : null}>
          New volume policy
        </LinkAction>
      }
    >
      <ListProblem list={v.configMaps} what="the ConfigMaps in Velero's namespace" role={CONFIGMAPS_ROLE} />
      <Footnote top={false} small={false}>
        A volume policy chooses, volume by volume, how a backup saves it (skip, snapshot, file copy) by its size, StorageClass, driver, labels. The first matching
        policy wins: a backup&apos;s own policy (its volume policy field) first, then the global one. <FlagNote flag="global-backup-volume-policies-configmap" value={globalName} />
      </Footnote>
      <DataTable
        label="Volume policy ConfigMaps"
        rows={rows}
        columns={cols}
        rowKey={r => r.name}
        onOpen={r => nav.go('volumes', 'policies', r.name)}
        initialSort={{ id: 'name', dir: 'asc' }}
        empty={<Empty icon="mdi:filter-off-outline" title="No volume policy">Backups save volumes by their own fields and the pod annotations.</Empty>}
      />
    </Panel>
  );
}
