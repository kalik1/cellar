/*
 * Before a restore: would it wait for a volume nobody uses (a stopped
 * VM's disk, a claim no pod mounts) on a StorageClass that binds at first
 * use? src/model/restoreWait.ts answers from what Cellar read; here is
 * where it is read, and how it is said. What the backup's lists cannot
 * tell, its contents can: they hold its Secrets too, so they are read only
 * when the user asks.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { ArtifactState, ArtifactUnavailable, gunzip, readArtifact } from '../../api/artifacts';
import { readItems,usePods, useVelero } from '../../api/velero';
import { browserBlock, resourceListOf,volumesFromDescribe, volumesFromInfos } from '../../model/artifacts';
import { BackupObjects, backupObjects } from '../../model/backupContents';
import { listWords, spanWords } from '../../model/format';
import { pluginConfigMaps } from '../../model/modifiers';
import { labelValue } from '../../model/names';
import { parseNodeAgentConfig } from '../../model/nodeAgentConfig';
import { CopiedVolume, listsEverything, prepareTimeoutMs, restoreSplits, restoreWaits, unsureWords, WaitCheck, WaitInput, WaitWords, waitWords } from '../../model/restoreWait';
import { backupTime } from '../../model/runs';
import { Backup, LABELS, Obj, Restore } from '../../model/types';
import { Action } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { artifactContext } from '../backups/actions';

/** The volumes a backup copied out: its uploads (with their StorageClass), and those its details name (without). Null: neither tells. */
export function copiedVolumes(uploads: Obj[] | null, infos: unknown): CopiedVolume[] | null {
  const out = new Map<string, CopiedVolume>();
  for (const u of uploads ?? []) {
    if (['Failed', 'Canceled'].includes(u.status?.phase) || !u.spec?.sourcePVC) continue;
    const v = { namespace: u.spec.sourceNamespace ?? '', pvc: u.spec.sourcePVC, storageClass: u.spec.csiSnapshot?.storageClass || undefined };
    out.set(`${v.namespace}/${v.pvc}`, v);
  }
  const rows = Array.isArray(infos) ? volumesFromInfos(infos) : infos ? volumesFromDescribe(infos) : null;
  for (const r of rows ?? []) {
    const k = `${r.namespace}/${r.pvc}`;
    if (r.how === 'snapshot-and-copy' && !out.has(k) && !uploads?.some(u => `${u.spec?.sourceNamespace}/${u.spec?.sourcePVC}` === k)) out.set(k, { namespace: r.namespace, pvc: r.pvc });
  }
  return rows || out.size ? [...out.values()] : null;
}

export interface RestoreWaits {
  /** Null while Cellar still reads, or with no backup. */
  check: WaitCheck | null;
  /** The warning, when something would wait. */
  warning: WaitWords | null;
  /** What Cellar cannot tell, in sentences. */
  unsure: string[];
  /** The node agents' settings ignore delayed binding: nothing waits, but a VM's disks can be split. */
  ignoring: boolean;
  look: { done: boolean; reading: boolean; error: string | null; reason: string | null; run: () => void };
}

/** A file of the backup was read, or could not be. */
const answered = (a: ArtifactState) => !a.loading && !!(a.data || a.error);

/** Whether a restore of `b` as `spec` says would wait. `list` and `infos`: the backup's resource list and volume details, as the page reads them. */
export function useRestoreWaits(b: Backup | null, spec: Restore['spec'], labels: Record<string, string> | undefined, list: ArtifactState, infos: ArtifactState): RestoreWaits {
  const v = useVelero();
  const pods = usePods();
  const [contents, setContents] = React.useState<{ of: string; objects: BackupObjects | null; reading: boolean; error: string | null } | null>(null);
  const id = b ? `${b.metadata.name}/${b.metadata.uid}` : '';
  const now = contents?.of === id ? contents : null;
  const ctx = b ? artifactContext(v, b) : null;
  const run = () => {
    if (!b || !ctx) return;
    setContents({ of: id, objects: null, reading: true, error: null });
    readArtifact(ctx, 'BackupContents', b.metadata.name)
      .then(a => gunzip(a.bytes ?? new Uint8Array()))
      .then(tar => setContents({ of: id, objects: backupObjects(tar), reading: false, error: null }))
      .catch(e => setContents({ of: id, objects: null, reading: false, error: e instanceof ArtifactUnavailable ? e.reasons.map(r => r.text).join(' ') : String(e?.message ?? e) }));
  };
  const cms = readItems(v.configMaps);
  const settings = v.nodeAgents.configMap ? cms?.find(c => c.metadata.name === v.nodeAgents.configMap) : undefined;
  const ignoring = parseNodeAgentConfig(settings).value?.restorePVC?.ignoreDelayBinding === true;
  const reading = !b || !answered(list) || !answered(infos) || !v.dataUploads.loaded || !v.storageClasses.loaded || !v.configMaps.loaded || !v.pvcs.loaded || !pods.loaded || (v.capabilities.kubevirt === true && !v.vms.loaded);
  const input = React.useMemo<WaitInput | null>(() => {
    if (!b || reading) return null;
    const uploads = readItems(v.dataUploads)?.filter(u => u.metadata.labels?.[LABELS.backupName] === labelValue(b.metadata.name)) ?? null;
    const maps = cms ? pluginConfigMaps(cms, 'change-storage-class') : null;
    return {
      spec,
      labels,
      volumes: copiedVolumes(uploads, infos.data?.json),
      list: list.data?.json ? resourceListOf(list.data.json) : null,
      listComplete: listsEverything(b, cms?.find(c => c.metadata.name === b.spec?.resourcePolicy?.name)),
      at: backupTime(b),
      contents: now?.objects ?? null,
      storageClasses: readItems(v.storageClasses),
      // With two mappings Velero fails; with none read, what a class becomes is not known.
      classMap: !maps || maps.length > 1 ? null : (maps[0]?.data as Record<string, string> | undefined) ?? {},
      // k4all's server names one that need not exist: Velero restores without it then.
      defaultModifier: !!v.server.configMaps.defaultResourceModifier && (!cms || cms.some(c => c.metadata.name === v.server.configMaps.defaultResourceModifier)),
      live: { vms: readItems(v.vms), pods: readItems(pods), claims: readItems(v.pvcs) },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b, reading, JSON.stringify([spec, labels]), v.dataUploads, infos.data, list.data, cms, v.storageClasses, v.vms, pods, v.pvcs, now?.objects, v.server.configMaps.defaultResourceModifier]);
  const timeout = spanWords(prepareTimeoutMs(v.nodeAgents.flags));
  const look = {
    done: !!now?.objects,
    reading: !!now?.reading,
    error: now?.error ?? null,
    reason: ctx?.can.download === false ? "Reading a backup's contents needs the right to create DownloadRequests (cellar-admin)" : browserBlock(ctx?.location, window.location.protocol),
    run,
  };
  if (!input) return { check: null, warning: null, unsure: [], ignoring, look };
  if (ignoring) {
    const s = restoreSplits(input);
    const unsure = [
      ...(s.vms.length ? [`Ignore delayed binding is on in the node agent settings: Velero chooses a node for each disk on its own, so the disks of ${listWords(s.vms)} can land on different nodes. The restore then says Completed, and the VM stays Pending.`] : []),
      ...(s.unsure ? ['Ignore delayed binding is on in the node agent settings, and Cellar cannot tell which disks belong to which VM: a VM with more than one can get them on different nodes, and then it stays Pending after the restore.'] : []),
    ];
    return { check: { waits: [], unsure: [], volumesUnknown: false }, warning: null, unsure, ignoring, look };
  }
  const check = restoreWaits(input);
  const unknown = check.volumesUnknown && b?.spec?.snapshotMoveData !== false;
  return {
    check,
    warning: check.waits.length ? waitWords(check.waits, timeout) : null,
    unsure: [
      ...unsureWords(check.unsure, timeout),
      ...(unknown ? ['Cellar could not read which volumes the backup copied out, so it cannot tell whether this restore will wait for one that nothing uses, such as the disk of a stopped VM.'] : []),
    ],
    ignoring,
    look,
  };
}

/** The lines the change preview repeats. */
export function waitConsequences(w: RestoreWaits): string[] {
  return w.warning ? [`${w.warning.title}. ${w.warning.items.join(' ')}`, w.warning.todo] : w.unsure.slice(0, 1);
}

export function RestoreWaitNote({ w }: { w: RestoreWaits }) {
  const t = useTokens();
  if (!w.warning && !w.unsure.length) return null;
  const more = !w.look.done && !w.ignoring && w.unsure.length > 0;
  const small = { color: t.muted, fontSize: t.type.small, maxWidth: '90ch' };
  return (
    <>
      {w.warning && (
        <Box>
          <StateLabel tone="warn" wrap>
            {w.warning.title}
          </StateLabel>
          <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 4.25, fontSize: t.type.small }}>
            {w.warning.items.map(x => (
              <li key={x}>{x}</li>
            ))}
          </Box>
          <Box sx={{ ...small, pl: 2.25, mt: 0.5 }}>{w.warning.happens}</Box>
          <Box sx={{ pl: 2.25, mt: 0.5, fontSize: t.type.small, maxWidth: '90ch' }}>{w.warning.todo}</Box>
        </Box>
      )}
      {w.unsure.length > 0 && (
        <Box>
          <StateLabel tone={w.ignoring ? 'warn' : 'idle'} wrap>
            {w.unsure[0]}
          </StateLabel>
          {w.unsure.slice(1).map(x => (
            <Box key={x} sx={{ ...small, pl: 2.25, mt: 0.5 }}>
              {x}
            </Box>
          ))}
          {more && (
            <Box sx={{ pl: 2.25, mt: 0.75, display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
              <Action icon="mdi:magnify" onClick={w.look.run} reason={w.look.reading ? 'Reading…' : w.look.reason}>
                {w.look.reading ? 'Reading the backup…' : 'Look inside the backup'}
              </Action>
              <Box sx={{ ...small, flex: '1 1 260px' }}>
                {w.look.error
                  ? `Cellar could not read the backup's contents. ${w.look.error}`
                  : w.look.reason ?? 'Downloads the backup’s objects (not its volumes) into this page, Secrets among them, and reads its pods, claims and virtual machines. Nothing is saved.'}
              </Box>
            </Box>
          )}
        </Box>
      )}
    </>
  );
}
