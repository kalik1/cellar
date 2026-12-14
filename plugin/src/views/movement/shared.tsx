/*
 * What the Data movement screens share: the transfers of the four kinds,
 * the node agent settings the node agents run with, the lanes per node,
 * and Cancel (spec.cancel, through the change preview).
 */

import React from 'react';
import { useNow } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { concurrencyFor, NodeAgentConfig, parseNodeAgentConfig, prepareQueueOf } from '../../model/nodeAgentConfig';
import { allTransfers, cancelConsequences, NodeLane, nodeLanes, Transfer, TRANSFER_WORDS, withCancel } from '../../model/transfers';
import { Obj } from '../../model/types';
import { previewChange } from '../../ui/ChangeDialog';
import { noteWrite, useFresh } from '../server/fresh';

export const CANCEL_ROLE = 'Your role cannot cancel transfers (cellar-admin)';

export interface Movement {
  transfers: Transfer[];
  lanes: NodeLane[];
  /** The node agent settings the flag names, as read (null when none or unreadable). */
  config: NodeAgentConfig | null;
  prepareQueue: number;
  /** Transfers being prepared now (Accepted). */
  preparing: number;
  agentsReady: number;
  now: number;
}

export function useMovement(): Movement {
  const v = useVelero();
  const now = useNow(5_000);
  const cmName = v.nodeAgents.configMap;
  const cms = useFresh('ConfigMap', v.configMaps);
  const ups = useFresh('DataUpload', v.dataUploads) ?? [];
  const downs = useFresh('DataDownload', v.dataDownloads) ?? [];
  const pvbs = useFresh('PodVolumeBackup', v.podVolumeBackups) ?? [];
  const pvrs = useFresh('PodVolumeRestore', v.podVolumeRestores) ?? [];
  const cm = cmName ? cms?.find(c => c.metadata.name === cmName) : undefined;
  const config = React.useMemo(() => (cm ? parseNodeAgentConfig(cm).value : null), [cm]);
  const transfers = React.useMemo(
    () => allTransfers({ dataUploads: ups, dataDownloads: downs, podVolumeBackups: pvbs, podVolumeRestores: pvrs }),
    [ups, downs, pvbs, pvrs]
  );
  const lanes = React.useMemo(
    () => nodeLanes(v.nodes.items.filter(n => !isControlPlaneOnly(n, v.nodeAgentPods.items)), v.nodeAgentPods.items, transfers, now, n => concurrencyFor(config, n.metadata.labels ?? {})),
    [v.nodes.items, v.nodeAgentPods.items, transfers, now, config]
  );
  return {
    transfers,
    lanes,
    config,
    prepareQueue: prepareQueueOf(config),
    preparing: transfers.filter(x => x.phase === 'Accepted').length,
    agentsReady: lanes.filter(l => l.agent === 'ready').length,
    now,
  };
}

/** A tainted control-plane node with no node agent: not a lane (nothing runs there). */
function isControlPlaneOnly(n: Obj, agentPods: Obj[]): boolean {
  const tainted = (n.spec?.taints ?? []).some((t: any) => t.key === 'node-role.kubernetes.io/control-plane' && t.effect === 'NoSchedule');
  return tainted && !agentPods.some(p => p.spec?.nodeName === n.metadata.name);
}

const API: Record<Transfer['kind'], string> = {
  DataUpload: 'velero.io/v2alpha1',
  DataDownload: 'velero.io/v2alpha1',
  PodVolumeBackup: 'velero.io/v1',
  PodVolumeRestore: 'velero.io/v1',
};

/** Opens the change preview that cancels a transfer; the task waits for Velero's answer. */
export function cancelTransfer(x: Transfer, ns: string, refresh: () => void): Promise<boolean> {
  const before = { ...x.obj, apiVersion: API[x.kind], kind: x.kind };
  return previewChange({
    title: `Cancel the ${TRANSFER_WORDS[x.kind].noun.toLowerCase()} ${x.name}`,
    op: 'update',
    before,
    after: withCancel(before),
    action: 'Cancel transfer',
    danger: true,
    consequences: cancelConsequences(x),
    note: 'The node agent that runs it stops it and marks it Canceled.',
    until: { type: 'phase', kind: x.kind, namespace: ns, name: x.name, done: ['Canceled'], warn: ['Completed'], failed: ['Failed'] },
    onDone: result => {
      if (result) noteWrite(x.kind, ns, x.name, result);
      refresh();
    },
  });
}
