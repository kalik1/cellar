/*
 * While a restore waits for a volume nobody uses: which one, of which VM
 * or app, what is held up behind it, until when Velero waits, and the way
 * out. And after Velero gave up on one: what is left, and what to do.
 * Cellar starts nothing itself.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { readItems, usePods, useVelero, VeleroData } from '../../api/velero';
import { dateTime, listWords, spanWords } from '../../model/format';
import { labelValue } from '../../model/names';
import { isRestoreFinal } from '../../model/phase';
import { ClaimLists, gaveUpWaiting, heldBehind, nextWords, prepareTimeoutMs, waitingFor, WaitingVolume, waitingVolumes, waitNext, wayOut } from '../../model/restoreWait';
import { LABELS, Obj, Restore } from '../../model/types';
import { LinkAction, Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { siblingVmUrl } from '../vms/siblings';

const listsOf = (v: VeleroData, pods?: Obj[] | null): ClaimLists => ({ claims: readItems(v.pvcs), storageClasses: readItems(v.storageClasses), vms: readItems(v.vms), pods });

/** Every download that waits for a pod now, in this cluster. */
export function waitingNow(v: VeleroData, pods?: Obj[] | null): WaitingVolume[] {
  return waitingVolumes({ ...listsOf(v, pods), downloads: readItems(v.dataDownloads) ?? [], veleroNs: v.ns, timeoutMs: prepareTimeoutMs(v.nodeAgents.flags) });
}

/** The nodes with a ready node agent. */
export function readyAgents(v: VeleroData): string[] {
  return v.nodeAgentPods.items.filter(p => (p.status?.conditions ?? []).some((c: any) => c.type === 'Ready' && c.status === 'True')).map(p => p.spec?.nodeName ?? '');
}

/** What the restore `r` waits for now. */
export function waitsOf(r: Restore, waiting: WaitingVolume[]): WaitingVolume[] {
  return isRestoreFinal(r) ? [] : waiting.filter(w => w.restore === labelValue(r.metadata.name));
}

const target = (d: Obj) => `${d.spec?.targetVolume?.namespace}/${d.spec?.targetVolume?.pvc}`;

function OneWait({ w, now, held }: { w: WaitingVolume; now: number; held: Obj[] }) {
  const t = useTokens();
  const v = useVelero();
  const pods = usePods();
  const podList = readItems(pods);
  const seen = waitingNow(v, podList).find(x => x.name === w.name) ?? w;
  const timeout = spanWords(w.until - w.since);
  const next = waitNext(held, listsOf(v, podList));
  const behind = held.filter(d => !next.some(n => n.name === d.metadata.name)).map(target);
  const link = w.vm ? siblingVmUrl(w.namespace, w.vm.name) : null;
  return (
    <Notice
      tone="warn"
      title={`Waiting for something to use ${waitingFor(w)}`}
      action={
        link ? (
          <LinkAction to={link} icon="mdi:monitor">
            Open the VM
          </LinkAction>
        ) : undefined
      }
    >
      <Box sx={{ maxWidth: '90ch' }}>{wayOut(seen, { vms: !v.vms.forbidden && v.vms.loaded, pods: !!podList })}</Box>
      {next.length > 0 && <Box sx={{ maxWidth: '90ch', mt: 0.5 }}>{nextWords(next, timeout)}</Box>}
      <Box sx={{ maxWidth: '90ch', mt: 0.5, color: t.muted, fontSize: t.type.small }}>
        Its storage class ({w.storageClass}) makes the volume only when a pod first uses it, and Velero writes the data back only then. It gives up on this one {dateTime(w.until, now)}, after{' '}
        {timeout}: the restore will end Partially failed, without this volume&apos;s data. The backup stays good.
        {behind.length > 0 && ` Held up behind it: ${listWords(behind)}. The node agent${w.node ? ` on ${w.node}` : ''} starts no other download while it waits.`}
      </Box>
    </Notice>
  );
}

/** The notices of a restore's page. */
export function RestoreWaiting({ r, now }: { r: Restore; now: number }) {
  const v = useVelero();
  const downloads = readItems(v.dataDownloads) ?? [];
  const all = waitingNow(v);
  const mine = waitsOf(r, all);
  const behind = heldBehind(all, downloads, readyAgents(v));
  const label = labelValue(r.metadata.name);
  const own = downloads.filter(d => d.metadata.labels?.[LABELS.restoreName] === label);
  const lost = gaveUpWaiting(own);
  // Held up by another restore's wait: said once, with what it waits for.
  const foreign = isRestoreFinal(r) || mine.length ? [] : behind.filter(d => own.includes(d));
  return (
    <>
      {mine.map((w, i) => (
        // Ready on its node; those no node agent took yet (every one waits) are said once.
        <OneWait key={w.name} w={w} now={now} held={behind.filter(d => (d.status?.phase === 'Prepared' ? d.status.node === w.node : i === 0))} />
      ))}
      {foreign.length > 0 && (
        <Notice tone="warn" title={`Held up behind the restore ${all[0].restore ?? ''}`}>
          {listWords(foreign.map(target))}: the node agent starts no other download while it waits for something to use {waitingFor(all[0])}.
        </Notice>
      )}
      {lost.length > 0 && (
        <Notice tone="err" title={`Velero gave up on ${listWords(lost.map(target))}: nothing used ${lost.length === 1 ? 'it' : 'them'} in time`}>
          {lost.length === 1 ? 'This volume has' : 'These volumes have'} no data, and starting the VM or the app now does not bring it back. Delete what this restore made of{' '}
          {lost.length === 1 ? 'it' : 'them'} (the VM or app, and its claims) and restore again, with something that uses {lost.length === 1 ? 'the volume' : 'the volumes'} while the restore runs. The backup is
          good.
        </Notice>
      )}
    </>
  );
}
