/*
 * Back up this VM and Restore this VM.
 *
 * Back up: a Backup of the VM's namespace whose resource policy names the
 * VM (namespacedFilterPolicies, Velero 1.19; src/model/vms.ts says why not
 * a label selector or narrowed resources). The policy ConfigMap is made
 * once per VM (create, previewed), then the Backup (previewed, a task
 * that waits for Velero's result). Without Velero's KubeVirt plugin such a
 * backup holds the VirtualMachine object only: the dialog backs up the
 * VM's whole namespace instead, and says why.
 *
 * Restore: from a backup made for the VM, Cellar's own simple restore
 * (to its namespace or another one); from a backup of its namespace, the
 * restore wizard with the backup and the namespace chosen.
 */

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import React from 'react';
import { useArtifact } from '../../api/artifacts';
import { readItems, useVelero, VeleroData } from '../../api/velero';
import { backupFromChoices, KEEP_CHOICES } from '../../model/backupSpec';
import { relative, spanWords, toGoDuration } from '../../model/format';
import { suggestName } from '../../model/names';
import { isRestorable } from '../../model/phase';
import { backupTime } from '../../model/runs';
import { excludedBy } from '../../model/scope';
import { Backup, Obj } from '../../model/types';
import { kubevirtPluginLoaded, vmBackup, vmBackupHolds, vmHeldForSure, vmMethodChoices, vmPolicyConfigMap, vmPolicyName, vmRestore, VmRow } from '../../model/vms';
import { Method, METHOD_MEANING, METHOD_WORDS, methodSpec } from '../../model/volumes';
import { backupHref, restoreFromHref } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { openDialog } from '../../ui/dialogs';
import { RadioRows, SelectInput, TextInput } from '../../ui/form';
import { Action, LinkAction, Mono, Notice } from '../../ui/kit';
import { excludedReason, mayNotHold } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { artifactContext } from '../backups/actions';
import { RestoreWaitNote, useRestoreWaits, waitConsequences } from '../restores/WaitCheck';

/* ------------------------------------------------------------- back up */

export function backUpVm(v: VeleroData, vm: Obj): void {
  openDialog(close => <BackUpDialog v={v} vm={vm} close={close} />);
}

function BackUpDialog({ v: opened, vm, close }: { v: VeleroData; vm: Obj; close: () => void }) {
  const t = useTokens();
  // The dialog lives in the shell's dialog host: read the lists live, not as they were when it opened.
  const live = useVelero();
  const v = live ?? opened;
  const cms = readItems(v.configMaps) ?? [];
  const agents = v.nodeAgents.present && v.nodeAgents.ready > 0;
  const ways = vmMethodChoices({ agents, csiEnabled: v.server.csiEnabled });
  const methods = ways.choices.map(c => ({ ...c, title: METHOD_WORDS[c.value], text: METHOD_MEANING[c.value] }));
  // Start on the first way that can be used; Review stays off while the chosen one cannot.
  const [method, setMethod] = React.useState<Method>(ways.start);
  const methodReason = methods.find(m => m.value === method)?.reason ?? null;
  const [location, setLocation] = React.useState<string | undefined>(v.defaultLocation?.metadata.name ?? v.locations.items[0]?.metadata.name);
  const [ttl, setTtl] = React.useState(v.server.defaults.backupTTLms);
  const ns = vm.metadata.namespace ?? '';
  // Velero leaves the VM out (its label, or its namespace's, as they are now): Review stays off. Without the
  // plugin the namespace backup would hold its claims but not the VM, or be refused when the namespace is labelled.
  const liveVm = v.vms.items.find(x => x.metadata.namespace === ns && x.metadata.name === vm.metadata.name) ?? vm;
  const excluded = excludedBy(liveVm, v.namespaces.items.find(n => n.metadata.name === ns));
  const excludedWhy = excluded ? excludedReason(excluded, 'VM', ns) : null;
  const policyName = vmPolicyName(ns, vm.metadata.name);
  const want = vmPolicyConfigMap(vm, v.ns);
  const existing = cms.find(c => c.metadata.name === policyName) ?? null;
  // A ConfigMap of that name that says something else is replaced: a wrong policy would back up the whole namespace.
  const hasPolicy = !!existing && JSON.stringify(existing.data ?? {}) === JSON.stringify(want.data);
  const plugin = kubevirtPluginLoaded(v.server.plugins);
  /** Without the plugin: a backup of the VM's whole namespace, which holds its claims with their data. */
  const backUpNamespace = () => {
    close();
    const name = suggestName(ns, Date.now());
    const b = backupFromChoices({ what: { kind: 'namespaces', namespaces: [ns] }, method, location, ttlMs: ttl }, { name, namespace: v.ns });
    previewChange({
      title: `Back up the namespace ${ns}, for the VM ${vm.metadata.name}`,
      op: 'create',
      after: b,
      action: 'Back up now',
      consequences: [
        `The whole namespace ${ns}: the VM ${vm.metadata.name}, its claims with their data (${METHOD_WORDS[method].toLowerCase()}), and every other object in it.`,
        "Without Velero's KubeVirt plugin, not the plugin's handling of the VM's graph (DataVolumes, the running instance): a restore may import a DataVolume again (read from KubeVirt's code, not verified here).",
        `Kept for ${spanWords(ttl)}.`,
      ],
      until: { type: 'phase', kind: 'Backup', namespace: v.ns, name, done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'], missingMs: 60_000 },
    });
  };
  const go = async () => {
    if (!plugin) return backUpNamespace();
    close();
    if (!hasPolicy) {
      const cm = existing ? { ...existing, apiVersion: 'v1', kind: 'ConfigMap', data: want.data, metadata: { ...existing.metadata, labels: { ...(existing.metadata.labels ?? {}), ...(want.metadata.labels ?? {}) } } } : want;
      const ok = await previewChange({
        title: `${existing ? 'Fix' : 'Create'} the policy that picks the VM ${vm.metadata.name}`,
        op: existing ? 'update' : 'create',
        before: existing ? { ...existing, apiVersion: 'v1', kind: 'ConfigMap' } : undefined,
        after: cm,
        action: existing ? 'Fix policy' : 'Create policy',
        consequences: [
          `A resource policy in ${v.ns}: in the namespace ${ns}, a backup naming it starts from the VirtualMachine ${vm.metadata.name} only; ${plugin ? 'the KubeVirt plugin adds what the VM needs' : 'without the KubeVirt plugin, nothing is added to it'}.`,
          'Made once per VM, reused by its later backups. Next: the backup itself.',
        ],
      });
      if (!ok) return;
    }
    const name = suggestName(vm.metadata.name, Date.now());
    const b = vmBackup(vm, { name, veleroNs: v.ns, volumes: methodSpec(method), storageLocation: location, ttl: toGoDuration(ttl) });
    previewChange({
      title: `Back up the VM ${vm.metadata.name}`,
      op: 'create',
      after: b,
      action: 'Back up now',
      consequences: [...vmBackupHolds(plugin), plugin ? `Volumes: ${METHOD_WORDS[method].toLowerCase()}. Kept for ${spanWords(ttl)}.` : `Kept for ${spanWords(ttl)}.`],
      // Velero 1.19 resolves a policy kind with discovery from the resource name alone
      // (ResourceFor(GVR{Resource: kind}), pkg/backup/backup.go): the full name
      // virtualmachines.kubevirt.io does not resolve, is used as it is and still picks the VM, with a
      // warning (seen live, Velero 1.19.0). The full name stays: it names KubeVirt's API group.
      note: 'Velero adds one warning to each VM backup, "Cannot resolve kind via discovery, using as-is": expected, the policy names VirtualMachines by their full name and still picks the VM. Velero reads which kinds the cluster serves every 5 minutes: right after KubeVirt is installed, back up again a few minutes later.',
      until: { type: 'phase', kind: 'Backup', namespace: v.ns, name, done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'], missingMs: 60_000 },
    });
  };
  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth aria-labelledby="cellar-vm-backup">
      <DialogTitle id="cellar-vm-backup" sx={{ fontSize: t.type.title }}>
        Back up the VM {vm.metadata.name}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {plugin ? (
          <Box sx={{ fontSize: t.type.body, color: t.muted }}>
            The VM with its disks, running instance and what it references, from the namespace <Mono>{ns}</Mono>; nothing else of the namespace.
          </Box>
        ) : (
          <Box sx={{ fontSize: t.type.body, color: t.muted }}>
            The whole namespace <Mono>{ns}</Mono>, the VM&apos;s disks with it: without Velero&apos;s KubeVirt plugin a backup made for one VM would hold its VirtualMachine object
            only.
          </Box>
        )}
        <RadioRows<Method> name="vm-method" label="How its disks are saved" value={method} onChange={setMethod} choices={methods} />
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>File copy is not offered: VM disks are often block volumes, which have no files to copy.</Box>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <SelectInput value={location} onChange={setLocation} options={v.locations.items.map(l => ({ value: l.metadata.name, label: `${l.metadata.name}${l.spec?.default ? ' (default)' : ''}` }))} empty="Storage location" />
          <SelectInput
            value={String(ttl)}
            onChange={x => x && setTtl(Number(x))}
            options={[...KEEP_CHOICES, ...(KEEP_CHOICES.some(k => k.ms === ttl) ? [] : [{ ms: ttl, words: spanWords(ttl) }])].map(k => ({ value: String(k.ms), label: `Keep ${k.words}` }))}
          />
        </Box>
        {excludedWhy && <Notice tone="warn">{excludedWhy}.</Notice>}
        {plugin && !hasPolicy && (
          <Notice tone="idle">
            First Cellar creates the policy that picks this VM (<Mono>{policyName}</Mono>); you see both changes before they are made.
          </Notice>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} color="inherit" sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Action variant="contained" onClick={go} reason={excludedWhy ?? (!location ? 'Choose a storage location' : methodReason)}>
          Review
        </Action>
      </DialogActions>
    </Dialog>
  );
}

/* ------------------------------------------------------------- restore */

export function restoreVm(v: VeleroData, r: VmRow): void {
  openDialog(close => <RestoreDialog v={v} r={r} close={close} />);
}

function RestoreDialog({ v, r, close }: { v: VeleroData; r: VmRow; close: () => void }) {
  const t = useTokens();
  const points = r.backups.filter(x => isRestorable(x.backup));
  // Start on the newest point that surely holds the VM (made for it, or its whole namespace).
  const [pick, setPick] = React.useState<string | undefined>((points.find(x => x.disks) ?? points.find(x => x.cover !== 'part') ?? points[0])?.backup.metadata.name);
  const ns = r.vm.metadata.namespace ?? '';
  const [target, setTarget] = React.useState<string | undefined>(ns);
  const chosen = points.find(x => x.backup.metadata.name === pick);
  const now = Date.now();
  const plugin = kubevirtPluginLoaded(v.server.plugins);
  // Would the restore wait for a disk nothing uses (this VM stopped at the backup)? Asked for the simple restore only: the wizard asks on its own.
  const own = plugin && chosen?.cover === 'vm' ? chosen.backup : null;
  const ctx = own ? artifactContext(v, own) : null;
  const list = useArtifact(ctx, 'BackupResourceList', own?.metadata.name ?? '', !!own);
  const infos = useArtifact(ctx, 'BackupVolumeInfos', own?.metadata.name ?? '', !!own);
  const waits = useRestoreWaits(own, vmRestore(chosen?.backup ?? ({ metadata: { name: '' } } as Backup), r.vm, { name: 'x', veleroNs: v.ns, targetNamespace: target }).spec, undefined, list, infos);
  const restore = (b: Backup) => {
    close();
    const name = suggestName(`${r.vm.metadata.name}-restore`, Date.now());
    const obj = vmRestore(b, r.vm, { name, veleroNs: v.ns, targetNamespace: target });
    previewChange({
      title: `Restore the VM ${r.vm.metadata.name} from ${b.metadata.name}`,
      op: 'create',
      after: obj,
      action: 'Restore',
      // The row comes from the live list: the VM is there, whatever its status says.
      warning:
        target === ns ? `The VM still exists in ${ns}: Velero does not overwrite what exists, it skips it with a warning. Delete the VM first, or restore to another namespace.` : undefined,
      consequences: plugin
        ? [
            `Velero creates the VM, its DataVolumes and claims in ${target || ns}; the KubeVirt plugin leaves the running instance and launcher pod out and starts the VM as its run strategy says.`,
            'Disks that were copied out are written while the restore runs, once something uses them; disks kept as snapshots are filled when the VM starts, after the restore has completed.',
            ...waitConsequences(waits),
          ]
        : [
            `Velero runs without its KubeVirt plugin: a backup made for a VM without it holds the VirtualMachine object only. Velero creates the VM in ${target || ns} without its disks${
              r.claims.length === 1 ? `; it uses the claim ${r.claims[0]} if it exists there` : r.claims.length ? `; it uses the claims ${r.claims.join(', ')} if they exist there` : ''
            }.`,
          ],
      until: { type: 'phase', kind: 'Restore', namespace: v.ns, name, done: ['Completed'], warn: ['PartiallyFailed'], failed: ['Failed', 'FailedValidation'], missingMs: 60_000 },
    });
  };
  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth aria-labelledby="cellar-vm-restore">
      <DialogTitle id="cellar-vm-restore" sx={{ fontSize: t.type.title }}>
        Restore the VM {r.vm.metadata.name}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {!vmHeldForSure(r) && points.length > 0 && (
          <Notice tone="warn" title="These backups may not hold the VM">
            Each of them {mayNotHold('VM')}
          </Notice>
        )}
        {!points.length ? (
          <Notice tone="warn" title="No recovery point holds this VM" />
        ) : (
          <RadioRows<string>
            name="vm-point"
            label="Recovery point"
            value={pick}
            onChange={setPick}
            choices={points.slice(0, 8).map(x => ({
              value: x.backup.metadata.name,
              title: `${x.backup.metadata.name}, ${relative(backupTime(x.backup), now)}`,
              text: `${
                x.cover === 'vm'
                  ? x.disks
                    ? 'Made for this VM, with its disks.'
                    : 'Made for this VM: the VM object only, no disk.'
                  : x.cover === 'all'
                  ? 'A backup of its whole namespace: the restore wizard picks what to bring back.'
                  : 'Part of its namespace: it may not hold the VM.'
              }${vmHeldForSure(r) ? '' : ' It may not hold the VM (the label on it).'}`,
            }))}
          />
        )}
        {chosen?.cover === 'vm' && (
          <Box>
            <Box sx={{ fontSize: t.type.body, mb: 0.5 }}>Into the namespace</Box>
            <TextInput value={target} onChange={setTarget} mono width={320} />
            <Box sx={{ fontSize: t.type.small, color: t.muted, mt: 0.5 }}>{target && target !== ns ? `A copy in ${target} (namespace mapping).` : `Back into ${ns}.`}</Box>
          </Box>
        )}
        <RestoreWaitNote w={waits} />
      </DialogContent>
      <DialogActions>
        <Button onClick={close} color="inherit" sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        {chosen && chosen.cover !== 'vm' ? (
          <LinkAction to={restoreFromHref(chosen.backup.metadata.name, ns)} variant="contained" onClick={close}>
            Open the restore wizard
          </LinkAction>
        ) : (
          <Button onClick={() => chosen && restore(chosen.backup)} variant="contained" disabled={!chosen || !target} sx={{ textTransform: 'none' }}>
            Review
          </Button>
        )}
        {chosen && (
          <LinkAction to={backupHref(chosen.backup.metadata.name)} variant="text" onClick={close}>
            Open the backup
          </LinkAction>
        )}
      </DialogActions>
    </Dialog>
  );
}
