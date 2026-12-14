/*
 * Data movement: the node agents copy volume data out of the cluster and
 * back (snapshot copies and file copies).
 *
 * - The band: the node strip (node agents per node, transfers in flight
 *   with bytes done of total and speed).
 * - Transfers: the four kinds, why one waits, Cancel.
 * - The node agent settings (movement/settings), and a transfer's page
 *   (movement/<Kind>/<name>).
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useVelero } from '../../api/velero';
import { parseNodeAgentConfig, selectorWords } from '../../model/nodeAgentConfig';
import { hrefFor, ViewProps } from '../../shell/nav';
import { KV, LinkAction, Mono, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { useFresh } from '../server/fresh';
import { FlagNote } from '../server/owner';
import { NodeAgentSettings } from './NodeAgentSettings';
import { NodeStrip } from './NodeStrip';
import { useMovement } from './shared';
import { TransferPage, TransferTable } from './Transfers';

export default function MovementView({ a, b }: ViewProps) {
  const v = useVelero();
  const m = useMovement();
  if (a === 'settings') return <NodeAgentSettings />;
  if (a && b) return <TransferPage kind={a} name={b} m={m} />;
  return (
    <Page>
      {(v.nodeAgentPods.loaded || v.daemonSets.loaded) && <NodeStrip m={m} />}
      <TransferTable m={m} />
      <SettingsSummary />
    </Page>
  );
}

function SettingsSummary() {
  const t = useTokens();
  const v = useVelero();
  const name = v.nodeAgents.configMap;
  const cms = useFresh('ConfigMap', v.configMaps);
  const cm = name ? cms?.find(c => c.metadata.name === name) : undefined;
  const p = cm ? parseNodeAgentConfig(cm) : null;
  const c = p?.value ?? null;
  const flags = v.nodeAgents.flags;
  return (
    <Panel
      title="Node agent settings"
      icon="mdi:tune-variant"
      actions={
        <LinkAction to={hrefFor('movement', 'settings')} icon="mdi:pencil-outline">
          {name ? 'Edit settings' : 'Prepare settings'}
        </LinkAction>
      }
    >
      <Box sx={{ fontSize: t.type.body, color: t.muted, mb: 1.5, maxWidth: '80ch' }}>
        <FlagNote flag="node-agent-configmap" value={name} nodeAgent />
      </Box>
      <KV
        labelWidth={220}
        rows={[
          ['Node agents', v.nodeAgents.present ? `${v.nodeAgents.ready} of ${v.nodeAgents.desired} ready` : 'none'],
          name
            ? [
                'Settings',
                !cm ? (
                  <StateLabel key="m" tone="err">
                    ConfigMap {name} missing: node agents fail to start
                  </StateLabel>
                ) : p?.problems.length ? (
                  <StateLabel key="p" tone="err">
                    {p.problems[0]}
                  </StateLabel>
                ) : (
                  <StateLabel key="o" tone="ok">
                    Valid
                  </StateLabel>
                ),
              ]
            : null,
          ['Copies at once per node', c?.loadConcurrency?.globalConfig ?? '1 (Velero’s default)'],
          c?.loadConcurrency?.perNodeConfig?.length ? ['Rules for some nodes', c.loadConcurrency.perNodeConfig.map(r => `${selectorWords(r.nodeSelector)}: ${r.number}`).join('; ')] : null,
          ['Prepared at once', c?.loadConcurrency?.prepareQueueLength ?? '5 (Velero’s default)'],
          c?.loadAffinity?.length ? ['Data movers run on', c.loadAffinity.map(r => `${selectorWords(r.nodeSelector)}${r.storageClass ? ` (${r.storageClass})` : ''}`).join('; ')] : null,
          c?.backupPVC ? ['Backup volume settings', <Mono key="b">{Object.keys(c.backupPVC).join(', ')}</Mono>] : null,
          ['Privileged file copy pods', c?.privilegedFsBackup ? 'Yes' : 'No'],
          ['Prepare timeout', typeof flags['data-mover-prepare-timeout'] === 'string' ? flags['data-mover-prepare-timeout'] : '30 minutes (Velero’s default)'],
        ]}
      />
    </Panel>
  );
}
