/*
 * Every transfer (DataUploads, DataDownloads, PodVolumeBackups,
 * PodVolumeRestores): its state and, when it waits, why; what it belongs
 * to; bytes copied; node and data mover; times; Cancel (spec.cancel) with
 * its consequences. A transfer's page shows every field of its spec and
 * status.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import yaml from 'js-yaml';
import React from 'react';
import { useVelero } from '../../api/velero';
import { cleanForDiff } from '../../model/diff';
import { bytes, clip, dateTime, percent, relative, spanShort } from '../../model/format';
import { transferPhase } from '../../model/phase';
import { Transfer, TRANSFER_WORDS, TransferKind, waitReason } from '../../model/transfers';
import { backupHref, hrefFor, useNav } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, KV, LinkAction, Mono, Notice, Page, Panel, Progress, RLink, Toolbar } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { CANCEL_ROLE, cancelTransfer, Movement } from './shared';

type KindFilter = '' | TransferKind;
type StateFilter = 'active' | 'failed' | 'all';

export function ownerLink(x: Transfer): React.ReactNode {
  if (!x.owner) return '—';
  return TRANSFER_WORDS[x.kind].side === 'backup' ? <RLink to={backupHref(x.owner)}>{x.owner}</RLink> : <RLink to={hrefFor('restores', x.owner)}>{x.owner}</RLink>;
}

function cancelReason(x: Transfer, allowed: boolean | null): string | null {
  if (x.final) return 'It has finished';
  if (x.cancel) return 'Already asked to cancel';
  return allowed === false ? CANCEL_ROLE : null;
}

export function TransferTable({ m }: { m: Movement }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const [kind, setKind] = React.useState<KindFilter>((nav.query.get('kind') as KindFilter) ?? '');
  const [state, setState] = React.useState<StateFilter>(m.transfers.some(x => !x.final) ? 'active' : 'all');
  const ctx = { agentsReady: m.agentsReady, prepareQueue: m.prepareQueue, preparing: m.preparing, lanes: m.lanes, waiting: m.waiting, held: m.held };
  const shown = m.transfers.filter(x => (!kind || x.kind === kind) && (state === 'all' || (state === 'active' ? !x.final : x.phase === 'Failed' || x.phase === 'Canceled')));
  const cols: Column<Transfer>[] = [
    {
      id: 'what',
      header: 'Transfer',
      sort: x => `${x.kind} ${x.target}`,
      cell: x => (
        <Box sx={{ minWidth: 0 }}>
          <Box component="span" sx={{ color: t.muted }}>{TRANSFER_WORDS[x.kind].noun} </Box>
          <Mono>{x.target}</Mono>
        </Box>
      ),
      width: 340,
      minWidth: 0,
    },
    {
      id: 'state',
      header: 'State',
      sort: x => x.phase,
      cell: x => {
        const p = transferPhase(x.obj);
        const why = waitReason(x, ctx);
        return (
          <Box sx={{ whiteSpace: 'normal', minWidth: 160 }}>
            <StateLabel tone={x.cancel && !x.final ? 'idle' : p.tone}>{x.cancel && !x.final ? 'Canceling' : p.word}</StateLabel>
            {why && <Box sx={{ fontSize: t.type.small, color: t.muted, maxWidth: 360 }}>{why.split('. ')[0].replace(/\.?$/, '.')}</Box>}
            {x.phase === 'Failed' && x.message && (
              <Box title={x.message} sx={{ fontSize: t.type.small, color: 'error.main', maxWidth: 360, overflowWrap: 'anywhere' }}>
                {clip(x.message, 240)}
              </Box>
            )}
          </Box>
        );
      },
      width: 380,
    },
    { id: 'owner', header: 'For', sort: x => x.owner ?? '', cell: ownerLink, minWidth: 700 },
    {
      id: 'bytes',
      header: 'Copied',
      minWidth: 560,
      sort: x => x.bytesDone ?? 0,
      cell: x => {
        const pct = x.phase === 'Completed' ? 100 : percent(x.bytesDone, x.totalBytes);
        if (x.final && pct === null) return <Box component="span" sx={{ color: t.muted }}>nothing copied</Box>;
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Progress pct={pct} width={70} tone={x.phase === 'Completed' ? 'ok' : x.phase === 'Failed' ? 'err' : x.final ? 'idle' : 'move'} label="Copied" />
            <span>
              {bytes(x.bytesDone)} of {bytes(x.totalBytes)}
            </span>
          </Box>
        );
      },
    },
    // Shown on wide tables only (the whole table needs ~1480 px): at 1600 px they pushed Started and Took out of sight (a transfer's page names both).
    { id: 'node', header: 'Node', sort: x => x.node ?? '', cell: x => <Mono>{x.node ?? '—'}</Mono>, minWidth: 1500 },
    { id: 'mover', header: 'Data mover', sort: x => x.dataMover ?? '', cell: x => x.dataMover ?? '—', minWidth: 1500 },
    // Sorted by when it started (the newest first); a separate column says how long it took.
    {
      id: 'time',
      header: 'Started',
      sort: x => x.started ?? x.accepted ?? 0,
      cell: x => (x.started ? <span title={dateTime(x.started, m.now)}>{relative(x.started, m.now)}</span> : x.accepted ? `accepted ${dateTime(x.accepted, m.now)}` : '—'),
      minWidth: 1000,
    },
    {
      id: 'took',
      header: 'Took',
      align: 'right',
      sort: x => (x.started ? (x.finished ?? m.now) - x.started : -1),
      cell: x => (x.started ? (x.finished ? spanShort(x.finished - x.started) : `${spanShort(m.now - x.started)} so far`) : '—'),
      minWidth: 1000,
    },
    {
      id: 'act',
      header: '',
      align: 'right',
      cell: x =>
        x.final ? null : (
          <Action color="error" icon="mdi:cancel" reason={cancelReason(x, v.permissions.cancelTransfers)} onClick={() => cancelTransfer(x, v.ns)}>
            Cancel
          </Action>
        ),
    },
  ];
  return (
    <Panel title="Transfers" dense>
      <Toolbar sx={{ gap: 1.5, py: 1.25 }}>
        <TextField select size="small" label="Kind" value={kind} onChange={e => setKind(e.target.value as KindFilter)} sx={{ minWidth: 200 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          <MenuItem value="">All kinds</MenuItem>
          {(Object.keys(TRANSFER_WORDS) as TransferKind[]).map(k => (
            <MenuItem key={k} value={k}>
              {TRANSFER_WORDS[k].noun}s ({k})
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="State" value={state} onChange={e => setState(e.target.value as StateFilter)} sx={{ minWidth: 180 }} InputLabelProps={{ shrink: true }}>
          <MenuItem value="active">Not finished</MenuItem>
          <MenuItem value="failed">Failed or canceled</MenuItem>
          <MenuItem value="all">All</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>{shown.length === 1 ? '1 transfer' : `${shown.length} transfers`}</Box>
      </Toolbar>
      <DataTable
        label="Transfers"
        rows={shown}
        columns={cols}
        rowKey={x => `${x.kind}/${x.name}`}
        onOpen={x => nav.go('movement', x.kind, x.name)}
        initialSort={{ id: 'time', dir: 'desc' }}
        empty={<Empty icon="mdi:swap-vertical" title={state === 'active' ? 'Nothing is moving' : 'No transfer'}>Uploads and downloads appear while a backup copies snapshots out or a restore brings them back; file copies, while file system backups and restores run.</Empty>}
      />
    </Panel>
  );
}

const KIND_OF: Record<string, TransferKind> = { DataUpload: 'DataUpload', DataDownload: 'DataDownload', PodVolumeBackup: 'PodVolumeBackup', PodVolumeRestore: 'PodVolumeRestore' };

export function TransferPage({ kind, name, m }: { kind: string; name: string; m: Movement }) {
  const t = useTokens();
  const v = useVelero();
  const k = KIND_OF[kind];
  const x = m.transfers.find(y => y.kind === k && y.name === name);
  if (!k || !x)
    return (
      <Page title={name}>
        <Notice tone={k ? 'idle' : 'err'} title={k ? `No ${kind} ${name} (yet, or any more)` : `Not a transfer kind: ${kind}`} action={<LinkAction to={hrefFor('movement')}>Back to Data movement</LinkAction>}>
          Velero deletes transfers with their backup or restore.
        </Notice>
      </Page>
    );
  const p = transferPhase(x.obj);
  const s = x.obj.status ?? {};
  const why = waitReason(x, { agentsReady: m.agentsReady, prepareQueue: m.prepareQueue, preparing: m.preparing, lanes: m.lanes, waiting: m.waiting, held: m.held });
  return (
    <Page
      title={`${TRANSFER_WORDS[x.kind].noun} ${x.target}`}
      subtitle={`${x.kind} ${x.name}: ${TRANSFER_WORDS[x.kind].how.toLowerCase()} for the ${TRANSFER_WORDS[x.kind].side} ${x.owner ?? '(unknown)'}.`}
      actions={
        <>
          <LinkAction to={hrefFor('movement')} variant="text">
            Back to Data movement
          </LinkAction>
          {!x.final && (
            <Action color="error" icon="mdi:cancel" reason={cancelReason(x, v.permissions.cancelTransfers)} onClick={() => cancelTransfer(x, v.ns)}>
              Cancel transfer
            </Action>
          )}
        </>
      }
    >
      <Panel title="State">
        <KV
          rows={[
            ['State', <StateLabel key="s" tone={p.tone}>{p.word}</StateLabel>],
            why ? ['Waiting because', why] : null,
            s.message ? ['Message', <Box key="m" component="span" sx={{ overflowWrap: 'anywhere' }}>{s.message}</Box>] : null,
            [TRANSFER_WORDS[x.kind].side === 'backup' ? 'Backup' : 'Restore', ownerLink(x)],
            ['Node', x.node ? <Mono key="n">{x.node}</Mono> : '—'],
            ['Data mover', x.dataMover ?? '—'],
            ['Copied', `${bytes(x.bytesDone)} of ${bytes(x.totalBytes)}`],
            s.incrementalBytes !== undefined ? ['Changed data', `${bytes(s.incrementalBytes)} as Velero reports it (on incremental runs it reports the full size, so it is not what was uploaded)`] : null,
            ['Accepted', x.accepted ? dateTime(x.accepted, m.now) : '—'],
            ['Started copying', x.started ? dateTime(x.started, m.now) : '—'],
            ['Finished', x.finished ? `${dateTime(x.finished, m.now)}${x.started ? `, after ${spanShort(x.finished - x.started)}` : ''}` : '—'],
            s.snapshotID ? ['Snapshot in the repository', <Mono key="i">{s.snapshotID}</Mono>] : null,
            ['Cancel asked', x.cancel ? 'Yes' : 'No'],
          ]}
          labelWidth={200}
        />
      </Panel>
      <Panel title="Spec and status, as Velero wrote them">
        <Box component="pre" tabIndex={0} sx={{ m: 0, p: 1.25, overflow: 'auto', maxHeight: 520, fontFamily: t.font.mono, fontSize: t.type.small, background: t.sunken, border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px` }}>
          {yaml.dump({ spec: cleanForDiff(x.obj).spec, status: x.obj.status }, { lineWidth: 120, noRefs: true })}
        </Box>
      </Panel>
    </Page>
  );
}
