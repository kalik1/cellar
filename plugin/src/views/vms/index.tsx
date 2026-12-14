/*
 * Virtual machines (only when kubevirt.io is served): each VM as a rack
 * row (its recovery points over time, the next runs of the schedules that
 * cover it); then each VM with what protects it, its last recovery point,
 * whether its disks can be snapshotted, whether its guest is frozen for
 * the snapshots, Back up this VM, Restore this VM, and a link to the VM's
 * page in the virtualization console when one is installed. Whether
 * Velero's KubeVirt plugin is loaded (without it a backup holds the VM
 * object without its disks' graph).
 *
 * Not live-tested on a real KubeVirt (the devlab has none): built from
 * KubeVirt's and Velero's code, with fixtures (src/model/vms.test.ts).
 */

import { KubeObject } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useNow, usePlaces, useVolumeWorld } from '../../api/derived';
import { useLabelDating } from '../../api/labelDating';
import { readItems, useListState, usePods, useVelero } from '../../api/velero';
import { dateTime, relative } from '../../model/format';
import { backupPhase } from '../../model/phase';
import { FUTURE_MS, RackWindow, WINDOW_MS } from '../../model/rack';
import { backupTime } from '../../model/runs';
import { Backup, LABELS, Obj } from '../../model/types';
import { FREEZE_WORDS, kubevirtPluginLoaded, vmHeldForSure, vmRackRows, VmRow, vmRows, vmsRecent } from '../../model/vms';
import { planVolume } from '../../model/volumes';
import { backupHref, headlampUrl, hrefFor, scheduleHref, useNav, ViewProps } from '../../shell/nav';
import { useSettings } from '../../shell/settings';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Band, Empty, KV, LinkAction, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { Glyph, StateLabel } from '../../ui/Mark';
import { BandToggle, RackView } from '../../ui/Rack';
import { backUpVmReason, EXCLUDE_LABEL, excludedNote, excludeWhere, labelDatingNote, mayNotHold, RESTORE_REASON } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { useRackWindow } from '../overview/useWindow';
import { backUpVm, restoreVm } from './actions';
import { SIBLING_VM_ROUTE } from './siblings';

class VirtualMachineInstance extends KubeObject<any> {
  static kind = 'VirtualMachineInstance';
  static apiName = 'virtualmachineinstances';
  static apiVersion = 'kubevirt.io/v1';
  static isNamespaced = true;
}

/** The VM rows: VMs, their running instances, what covers them. */
export function useVmRows(): { rows: VmRow[]; loaded: boolean } {
  const v = useVelero();
  const vmis = useListState(VirtualMachineInstance, { refetchInterval: 60_000 });
  const vmiItems = readItems(vmis);
  const ups = readItems(v.dataUploads);
  const pvbs = readItems(v.podVolumeBackups);
  // Namespaces of VMs labelled now: with a Velero older than 1.10.0, or of a version Cellar cannot read, dated by the label.
  const labelled = React.useMemo(
    () => v.namespaces.items.filter(n => n.metadata.labels?.[LABELS.excludeFromBackup] === 'true' && v.vms.items.some(vm => vm.metadata.namespace === n.metadata.name)),
    [v.namespaces.items, v.vms.items]
  );
  // Read only once the Deployment list (the server's version) answered: no GET while it may still say 1.10.0 or newer.
  const datingOf = useLabelDating(v.deployments.loaded ? labelled : [], v.server.version);
  const rows = React.useMemo(
    () =>
      vmRows({
        vms: v.vms.items,
        vmis: vmiItems ?? [],
        backups: v.backups.items,
        schedules: v.schedules.items,
        namespaces: v.namespaces.items,
        sourcesOf: () => ({ dataUploads: ups, podVolumeBackups: pvbs }),
        datingOf,
      }),
    [v.vms.items, vmiItems, v.backups.items, v.schedules.items, v.namespaces.items, ups, pvbs, datingOf]
  );
  return { rows, loaded: v.vms.loaded };
}

/** The virtualization console's page of a VM, when that console registers its route. */
export function siblingVmUrl(ns: string, name: string): string | null {
  return headlampUrl(SIBLING_VM_ROUTE, { view: 'vm', a: ns, b: name });
}

export default function VmsView({ a, b }: ViewProps) {
  if (a && b) return <VmPage ns={a} name={b} />;
  return <VmsHome />;
}

function VmsHome() {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const now = useNow(30_000);
  const [, update] = useSettings();
  const win = useRackWindow(now);
  const { rows, loaded } = useVmRows();
  const plugin = kubevirtPluginLoaded(v.server.plugins);
  const rack = React.useMemo(() => {
    const from = now - WINDOW_MS[win];
    const to = now + FUTURE_MS[win];
    return {
      from,
      to,
      now,
      window: win,
      rows: vmRackRows(rows, { from, to, now, allBackups: v.backups.items, defaultTtlMs: v.server.defaults.backupTTLms }),
      verdict: { tone: 'ok' as const, sentences: [], protectedNamespaces: 0, namespaces: 0 },
    };
  }, [rows, now, win, v.backups.items, v.server.defaults.backupTTLms]);
  // A VM labelled itself never counts: Cellar cannot tell whether its newest backup holds it.
  const recent = vmsRecent(rows, now);
  const noAgent = rows.filter(r => r.freeze === 'no-agent' || r.freeze === 'skipped').length;
  const left = rows.filter(r => r.excluded).length;
  const tone = !plugin || (rows.length && !recent) ? 'err' : recent < rows.length || noAgent || left ? 'warn' : 'ok';
  const sentence = !rows.length
    ? 'No virtual machine in this cluster.'
    : `${recent === rows.length ? (rows.length === 1 ? 'The virtual machine has' : `All ${rows.length} virtual machines have`) : `${recent} of ${rows.length} virtual machines have`} a recovery point from the last 24 hours.`;
  const more = [
    !plugin ? 'Velero has no KubeVirt plugin: a backup made for one VM holds the VM object only, so Back up this VM backs up its namespace instead.' : '',
    noAgent ? `${noAgent === 1 ? 'One VM is' : `${noAgent} VMs are`} not frozen during snapshots: crash-consistent copies.` : '',
    left ? `${left === 1 ? 'One VM is' : `${left} VMs are`} left out of every new backup (${EXCLUDE_LABEL}).` : '',
  ].filter(Boolean);
  return (
    <Page>
      {loaded && (
        <Band label="Virtual machines and their recovery points">
          <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'baseline', mb: 2, flexWrap: 'wrap' }}>
            <Box sx={{ alignSelf: 'center' }}>
              <Glyph tone={tone} size={14} title={tone === 'ok' ? 'Protected' : 'Needs attention'} />
            </Box>
            <Typography component="h1" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.35, maxWidth: '75ch', flex: 1, minWidth: 240 }}>
              {sentence}
              {more.length > 0 && (
                <Box component="span" sx={{ color: t.vaultMuted }}>
                  {' '}
                  {more.join(' ')}
                </Box>
              )}
            </Typography>
          </Box>
          {rows.length > 0 && (
            <RackView
              rack={rack}
              label="Recovery points by virtual machine"
              onOpen={name => nav.go('backups', name)}
              controls={
                <BandToggle<RackWindow>
                  label="Time window"
                  value={win}
                  onChange={x => update({ rackWindow: x })}
                  options={[
                    { value: '24h', label: '24 hours' },
                    { value: '7d', label: '7 days' },
                    { value: '30d', label: '30 days' },
                  ]}
                />
              }
            />
          )}
        </Band>
      )}
      {!plugin && v.server.found && (
        <Notice tone="err" title="Velero runs without the KubeVirt plugin">
          Without kubevirt-velero-plugin, a backup made for one VM holds the VirtualMachine object only, not its disks: such a backup is not counted as the VM&apos;s recovery
          point, and Back up this VM backs up the VM&apos;s whole namespace instead. That holds the claims and their data, but not the plugin&apos;s handling of a VM&apos;s graph:
          its DataVolumes, the running instance and the launcher pod (a restore may import a DataVolume again: read from KubeVirt&apos;s code, not verified here). The plugin is
          an initContainer of the Velero Deployment (quay.io/kubevirt/kubevirt-velero-plugin), added by whoever installed Velero; on k4all, with virtualization on.
        </Notice>
      )}
      <VmTable rows={rows} now={now} />
    </Page>
  );
}

function lastWords(r: VmRow, now: number): React.ReactNode {
  const only = r.objectOnly;
  const objectOnly = only ? (
    <Box component="span" sx={{ display: 'block' }}>
      <StateLabel tone="warn" wrap>
        {relative(backupTime(only), now)}: the VM object only, no disk
      </StateLabel>{' '}
      <RLink to={backupHref(only.metadata.name)} muted>
        {only.metadata.name}
      </RLink>
    </Box>
  ) : null;
  if (!r.last) return objectOnly ?? <StateLabel tone="idle">None</StateLabel>;
  const p = backupPhase(r.last);
  // The VM labelled itself: never shown as a sure recovery point.
  const sure = vmHeldForSure(r);
  return (
    <span>
      <StateLabel tone={sure || p.tone !== 'ok' ? p.tone : 'warn'}>{relative(backupTime(r.last), now)}</StateLabel>{' '}
      <RLink to={backupHref(r.last.metadata.name)} muted>
        {r.last.metadata.name}
      </RLink>
      {!sure && (
        <Box component="span" sx={{ display: 'block' }}>
          <StateLabel tone="warn" wrap>
            This backup {mayNotHold('VM')}
          </StateLabel>
        </Box>
      )}
      {objectOnly}
    </span>
  );
}

/** Whether a VM's disks can be snapshotted (the matrix for its claims). */
function useDiskWords(): (r: VmRow) => { tone: 'ok' | 'err' | 'idle'; words: string; problems: string[] } {
  const v = useVelero();
  const pods = usePods();
  const world = useVolumeWorld(readItems(pods));
  return React.useCallback(
    (r: VmRow) => {
      const pvcs = r.claims.map(c => v.pvcs.items.find(p => p.metadata.namespace === r.vm.metadata.namespace && p.metadata.name === c)).filter((x): x is Obj => !!x);
      if (!r.claims.length) return { tone: 'idle' as const, words: 'No persistent disk', problems: [] };
      const plans = pvcs.map(p => ({ p, plan: planVolume(p, 'snapshot', world) }));
      const bad = plans.filter(x => !x.plan.ready);
      const missing = r.claims.filter(c => !pvcs.some(p => p.metadata.name === c));
      if (!bad.length && !missing.length) return { tone: 'ok' as const, words: `${r.claims.length === 1 ? 'Its disk' : `All ${r.claims.length} disks`} can be snapshotted`, problems: [] };
      return {
        tone: 'err' as const,
        words:
          r.claims.length === 1
            ? missing.length
              ? 'Its claim does not exist'
              : 'Its disk cannot be snapshotted'
            : `${bad.length + missing.length} of ${r.claims.length} disks cannot be snapshotted`,
        problems: [...bad.map(x => `${x.p.metadata.name}: ${x.plan.problem ?? ''} ${x.plan.fix ?? ''}`), ...missing.map(c => `${c}: no such claim in ${r.vm.metadata.namespace}`)],
      };
    },
    [v.pvcs.items, world]
  );
}

function VmTable({ rows, now }: { rows: VmRow[]; now: number }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const disks = useDiskWords();
  const places = usePlaces();
  const cols: Column<VmRow>[] = [
    { id: 'vm', header: 'Virtual machine', sort: r => r.key, cell: r => <Mono>{r.key}</Mono>, width: 260 },
    { id: 'state', header: 'State', sort: r => r.vm.status?.printableStatus ?? '', cell: r => r.vm.status?.printableStatus ?? '—', minWidth: 760 },
    {
      id: 'by',
      header: 'Protected by',
      sort: r => r.schedules.length,
      cell: r =>
        r.excluded ? (
          <StateLabel tone="warn" wrap>
            Left out of new backups: {EXCLUDE_LABEL} {excludeWhere(r.excluded, 'VM', r.vm.metadata.namespace ?? '')}
            {r.dated ? (r.dated.since === null ? '; no backup counted (the label cannot be dated)' : `; backups counted up to about ${dateTime(r.dated.since, now)}`) : ''}
          </StateLabel>
        ) : r.schedules.length ? (
          <Box sx={{ whiteSpace: 'normal' }}>
            {r.schedules.map(s => (
              <Box key={s.schedule.metadata.name}>
                <RLink to={scheduleHref(s.schedule.metadata.name)}>{s.schedule.metadata.name}</RLink>
                {s.cover === 'part' ? (
                  <Box component="span" sx={{ color: t.muted }}>
                    {' '}
                    (part of the namespace: may miss it)
                  </Box>
                ) : s.cover === 'vm' ? (
                  <Box component="span" sx={{ color: t.muted }}>
                    {' '}
                    (this VM)
                  </Box>
                ) : null}
              </Box>
            ))}
          </Box>
        ) : (
          <StateLabel tone="warn">No schedule</StateLabel>
        ),
    },
    {
      id: 'last',
      header: 'Last recovery point',
      sort: r => (r.last ? backupTime(r.last) : 0),
      cell: r => (
        <Box sx={{ whiteSpace: 'normal' }}>
          {lastWords(r, now)}
          {r.last && <Box sx={{ fontSize: t.type.small, color: t.muted }}>{places.get(r.last.spec?.storageLocation ?? '')?.where === 'outside' ? 'outside this cluster' : 'in this cluster, or cannot tell'}</Box>}
        </Box>
      ),
    },
    {
      id: 'disks',
      header: 'Disks',
      sort: r => disks(r).tone,
      cell: r => {
        const d = disks(r);
        return (
          <StateLabel tone={d.tone} title={d.problems.join('\n') || undefined}>
            {d.words}
          </StateLabel>
        );
      },
      minWidth: 900,
    },
    { id: 'freeze', header: 'Guest', sort: r => r.freeze, cell: r => <StateLabel tone={FREEZE_WORDS[r.freeze].tone} title={FREEZE_WORDS[r.freeze].text}>{FREEZE_WORDS[r.freeze].word}</StateLabel> },
    {
      id: 'act',
      header: '',
      align: 'right',
      cell: r => (
        <Action variant="text" onClick={() => backUpVm(v, r.vm)} reason={backUpVmReason(v.permissions.createBackup, r.excluded, r.vm.metadata.namespace ?? '')}>
          Back up
        </Action>
      ),
    },
  ];
  return (
    <Panel title="Virtual machines" dense>
      <DataTable
        label="Virtual machines"
        rows={rows}
        columns={cols}
        rowKey={r => r.key}
        onOpen={r => nav.go('vms', r.vm.metadata.namespace, r.vm.metadata.name)}
        initialSort={{ id: 'vm', dir: 'asc' }}
        empty={<Empty icon="mdi:monitor-off" title={v.vms.loaded ? 'No virtual machine' : 'Loading'} />}
      />
    </Panel>
  );
}

/* ---------------------------------------------------------------- one VM */

function VmPage({ ns, name }: { ns: string; name: string }) {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(30_000);
  const { rows, loaded } = useVmRows();
  const disks = useDiskWords();
  const r = rows.find(x => x.vm.metadata.namespace === ns && x.vm.metadata.name === name);
  const plugin = kubevirtPluginLoaded(v.server.plugins);
  if (!r)
    return (
      <Page title={`${ns}/${name}`}>
        <Notice tone={loaded ? 'err' : 'idle'} title={loaded ? `No virtual machine ${name} in ${ns}` : 'Loading'} action={<LinkAction to={hrefFor('vms')}>Back to Virtual machines</LinkAction>} />
      </Page>
    );
  const d = disks(r);
  const sibling = siblingVmUrl(ns, name);
  const cols: Column<{ backup: Backup; cover: string; disks: boolean }>[] = [
    { id: 'name', header: 'Backup', sort: x => x.backup.metadata.name, cell: x => <RLink to={backupHref(x.backup.metadata.name)}>{x.backup.metadata.name}</RLink>, width: 320 },
    { id: 'when', header: 'Taken', sort: x => backupTime(x.backup), cell: x => relative(backupTime(x.backup), now) },
    { id: 'result', header: 'Result', sort: x => backupPhase(x.backup).word, cell: x => <StateLabel tone={backupPhase(x.backup).tone}>{backupPhase(x.backup).word}</StateLabel> },
    {
      id: 'cover',
      header: 'Holds',
      sort: x => x.cover,
      cell: x => {
        const holds = x.cover === 'vm' ? (x.disks ? 'This VM, with its disks' : 'The VM object only, no disk') : x.cover === 'all' ? 'Its whole namespace' : 'Part of its namespace (may miss it)';
        // The VM labelled itself: no backup surely holds it, whatever it covers.
        return vmHeldForSure(r) ? (
          holds
        ) : (
          <StateLabel tone="warn" wrap>
            {holds}; may not hold the VM (the label on it)
          </StateLabel>
        );
      },
    },
  ];
  return (
    <Page
      title={`Virtual machine ${name}`}
      subtitle={`In the namespace ${ns}.`}
      actions={
        <>
          <LinkAction to={hrefFor('vms')} variant="text">
            Back to Virtual machines
          </LinkAction>
          {sibling && (
            <LinkAction to={sibling} icon="mdi:monitor">
              Open the VM
            </LinkAction>
          )}
          <Action icon="mdi:backup-restore" onClick={() => restoreVm(v, r)} reason={v.permissions.createRestore === false ? RESTORE_REASON : !r.backups.length ? 'No recovery point holds it' : null}>
            Restore this VM…
          </Action>
          <Action variant="contained" icon="mdi:archive-arrow-down-outline" onClick={() => backUpVm(v, r.vm)} reason={backUpVmReason(v.permissions.createBackup, r.excluded, ns)}>
            Back up this VM
          </Action>
        </>
      }
    >
      {r.excluded && (
        <Notice tone="warn" title="Velero leaves this VM out of every new backup">
          <Mono>{EXCLUDE_LABEL}</Mono> is set {excludeWhere(r.excluded, 'VM', ns)}. {excludedNote(r.excluded, 'VM')}
          {r.dated && ` ${labelDatingNote(r.dated, v.server.version, at => dateTime(at, now))}`}
        </Notice>
      )}
      {!plugin && (
        <Notice tone="err" title="Velero runs without the KubeVirt plugin">
          A backup made for this VM would hold the VM object only, without its disks and running instance: Back up this VM backs up its whole namespace instead, which holds its
          claims.
        </Notice>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
        <Panel title="Protection">
          <KV
            labelWidth={200}
            rows={[
              ['Last recovery point', lastWords(r, now)],
              [
                'Protected by',
                r.excluded ? (
                  <StateLabel key="p" tone="warn" wrap>
                    No schedule: left out of new backups
                  </StateLabel>
                ) : r.schedules.length ? (
                  r.schedules.map(s => s.schedule.metadata.name).join(', ')
                ) : (
                  'No schedule'
                ),
              ],
              ['Disks', <StateLabel key="d" tone={d.tone} wrap>{d.words}</StateLabel>],
              d.problems.length ? ['Why', d.problems.join('; ')] : null,
              ['Claims', r.claims.length ? <Mono key="c">{r.claims.join(', ')}</Mono> : 'none'],
            ]}
          />
        </Panel>
        <Panel title="Guest consistency">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, fontSize: t.type.body }}>
            <StateLabel tone={FREEZE_WORDS[r.freeze].tone}>{FREEZE_WORDS[r.freeze].word}</StateLabel>
            <Box sx={{ color: t.muted, maxWidth: '70ch' }}>{FREEZE_WORDS[r.freeze].text}</Box>
            <Box sx={{ color: t.muted, fontSize: t.type.small, maxWidth: '70ch' }}>
              KubeVirt puts Velero&apos;s backup hooks on the VM&apos;s launcher pod (virt-freezer, 60 s): the guest file systems are frozen while the disks are snapshotted. It needs
              the QEMU guest agent in the guest; <Mono>kubevirt.io/skip-backup-hooks: &quot;true&quot;</Mono> on the instance turns it off.
            </Box>
          </Box>
        </Panel>
      </Box>
      <Panel title="Recovery points" dense>
        <DataTable label="Recovery points of the VM" rows={r.backups} columns={cols} rowKey={x => x.backup.metadata.name} initialSort={{ id: 'when', dir: 'desc' }} empty={<Empty icon="mdi:archive-off-outline" title="No backup holds it yet" />} />
      </Panel>
    </Page>
  );
}
