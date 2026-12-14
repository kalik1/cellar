/*
 * Every volume (PVC) with what saves it: its StorageClass and size, the
 * pods or virtual machine that use it, the pod annotations that opt it in
 * or out of file copy, and the method each schedule that covers its
 * namespace gives it (planWithPolicies: the schedule's fields, its volume
 * policy and the global one, the pods, the snapshot classes), ready or
 * why not.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useVolumeWorld } from '../../api/derived';
import { readItems, usePods, useVelero } from '../../api/velero';
import { bytes, parseQuantity } from '../../model/format';
import { coverage } from '../../model/scope';
import { ANNOTATIONS, Obj, Schedule } from '../../model/types';
import { planWithPolicies,PolicyPlan } from '../../model/volumePlan';
import { METHOD_WORDS, methodOf } from '../../model/volumes';
import { newBackupHref } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Empty, Mono, Panel, RLink, Toolbar } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { Footnote } from '../server/cm';
import { usePolicySources } from './policySources';

const list = (s: string | undefined) => (s ?? '').split(',').map(x => x.trim()).filter(Boolean);

interface Row {
  pvc: Obj;
  key: string;
  ns: string;
  users: Obj[];
  vm?: string;
  optIn: boolean;
  optOut: boolean;
  plans: { schedule: Schedule; plan: PolicyPlan }[];
}

function planWords(p: PolicyPlan): string {
  const how = p.custom ? 'Custom' : METHOD_WORDS[p.method];
  return p.policy ? `${how} (policy ${p.policy.index + 1} of ${p.policy.source.name})` : how;
}

export function VolumeTable() {
  const t = useTokens();
  const v = useVelero();
  const pods = usePods();
  const podItems = readItems(pods);
  const world = useVolumeWorld(podItems);
  const sources = usePolicySources();
  const [ns, setNs] = React.useState('');
  const [q, setQ] = React.useState('');
  const d = v.server.defaults;
  const rows: Row[] = React.useMemo(
    () =>
      v.pvcs.items.map(pvc => {
        const pns = pvc.metadata.namespace ?? '';
        const nsObj = v.namespaces.items.find(n => n.metadata.name === pns);
        const users = (podItems ?? []).filter(p => p.metadata.namespace === pns && (p.spec?.volumes ?? []).some((x: any) => x.persistentVolumeClaim?.claimName === pvc.metadata.name));
        const volName = (p: Obj) => (p.spec?.volumes ?? []).find((x: any) => x.persistentVolumeClaim?.claimName === pvc.metadata.name)?.name;
        const plans = v.schedules.items
          .filter(s => coverage(s.spec?.template, pns, nsObj) !== 'none')
          .map(s => {
            const tpl = s.spec?.template;
            return { schedule: s, plan: planWithPolicies(pvc, methodOf(tpl, d), tpl?.snapshotMoveData ?? d.snapshotMoveData, sources.of(tpl), { ...world, backupAnnotations: tpl?.metadata?.annotations ?? s.metadata.annotations }) };
          });
        return {
          pvc,
          key: `${pns}/${pvc.metadata.name}`,
          ns: pns,
          users,
          vm: users.map(p => p.metadata.labels?.['vm.kubevirt.io/name'] ?? p.metadata.labels?.['kubevirt.io/vm']).find(Boolean),
          optIn: users.some(p => list(p.metadata.annotations?.[ANNOTATIONS.fsBackupVolumes]).includes(volName(p))),
          optOut: users.some(p => list(p.metadata.annotations?.[ANNOTATIONS.fsBackupExcludes]).includes(volName(p))),
          plans,
        };
      }),
    [v.pvcs.items, v.namespaces.items, v.schedules.items, podItems, world, sources, d]
  );
  const namespaces = [...new Set(rows.map(r => r.ns))].sort();
  const ql = q.trim().toLowerCase();
  const shown = rows.filter(r => (!ns || r.ns === ns) && (!ql || `${r.key} ${r.pvc.spec?.storageClassName ?? ''}`.toLowerCase().includes(ql)));
  const cols: Column<Row>[] = [
    { id: 'pvc', header: 'Volume', sort: r => r.key, cell: r => <Mono>{r.key}</Mono>, width: 300 },
    { id: 'sc', header: 'StorageClass', sort: r => r.pvc.spec?.storageClassName ?? '', cell: r => <Mono>{r.pvc.spec?.storageClassName ?? '—'}</Mono> },
    {
      id: 'size',
      header: 'Size',
      align: 'right',
      sort: r => parseQuantity(r.pvc.status?.capacity?.storage ?? r.pvc.spec?.resources?.requests?.storage) ?? 0,
      cell: r => bytes(parseQuantity(r.pvc.status?.capacity?.storage ?? r.pvc.spec?.resources?.requests?.storage)),
    },
    {
      id: 'users',
      header: 'Used by',
      sort: r => r.vm ?? r.users[0]?.metadata.name ?? '',
      cell: r =>
        r.vm ? (
          <span>virtual machine <Mono>{r.vm}</Mono></span>
        ) : r.users.length ? (
          <Mono>{r.users.map(p => p.metadata.name).join(', ')}</Mono>
        ) : (
          <Box component="span" sx={{ color: t.muted }}>{podItems ? 'no running pod' : '—'}</Box>
        ),
      minWidth: 760,
    },
    {
      id: 'fsb',
      header: 'File copy annotation',
      sort: r => (r.optIn ? 2 : r.optOut ? 1 : 0),
      cell: r => (r.optIn ? 'Opted in' : r.optOut ? 'Opted out' : <Box component="span" sx={{ color: t.muted }}>none</Box>),
      minWidth: 1100,
    },
    {
      id: 'plans',
      header: 'Saved by',
      sort: r => r.plans.length,
      cell: r =>
        r.plans.length ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, whiteSpace: 'normal' }}>
            {r.plans.map(({ schedule, plan }) => (
              <Box key={schedule.metadata.name} title={plan.problem ? `${plan.problem} ${plan.fix ?? ''}` : plan.classWhy ? `class ${plan.snapshotClass}: ${plan.classWhy}` : undefined}>
                <StateLabel tone={plan.ready ? (plan.method === 'skip' ? 'idle' : 'ok') : 'err'}>
                  <Mono>{schedule.metadata.name}</Mono>: {planWords(plan)}
                  {!plan.ready && plan.problem ? `, ${plan.problem.replace(/\.$/, '').toLowerCase()}` : ''}
                </StateLabel>
              </Box>
            ))}
          </Box>
        ) : (
          <Box component="span" sx={{ display: 'inline-flex', gap: 1, alignItems: 'center' }}>
            <StateLabel tone="idle">No schedule</StateLabel>
            <RLink to={newBackupHref({ namespace: r.ns })}>Back up now</RLink>
          </Box>
        ),
      width: 460,
    },
  ];
  return (
    <Panel title="Volumes" icon="mdi:database-outline" dense>
      <Toolbar sx={{ gap: 1.5, py: 1.25 }}>
        <TextField select size="small" label="Namespace" value={ns} onChange={e => setNs(e.target.value)} sx={{ minWidth: 180 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          <MenuItem value="">All</MenuItem>
          {namespaces.map(n => (
            <MenuItem key={n} value={n}>
              {n}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label="Search" value={q} onChange={e => setQ(e.target.value)} inputProps={{ spellCheck: false }} />
        <Box sx={{ flex: 1 }} />
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>{shown.length === 1 ? '1 volume' : `${shown.length} volumes`}</Box>
      </Toolbar>
      {sources.globalProblem && (
        <Box sx={{ px: 2, py: 1, fontSize: t.type.small }}>
          <StateLabel tone="err">{sources.globalProblem}</StateLabel>
        </Box>
      )}
      <DataTable
        label="Volumes and the method each schedule gives them"
        rows={shown}
        columns={cols}
        rowKey={r => r.key}
        initialSort={{ id: 'pvc', dir: 'asc' }}
        empty={<Empty icon="mdi:database-off-outline" title={v.pvcs.loaded ? 'No volume' : 'Loading volumes'} />}
      />
      <Footnote>
        Each schedule saves the volumes of the namespaces it covers: its volume fields, its volume policy and the global one, the pods&apos; file copy annotations (
        <Mono>{ANNOTATIONS.fsBackupVolumes}</Mono> opts a volume in, <Mono>{ANNOTATIONS.fsBackupExcludes}</Mono> out when a backup copies every volume as files). A
        matching volume policy overrides the annotations.
      </Footnote>
    </Panel>
  );
}
