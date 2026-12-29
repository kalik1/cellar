/*
 * Restores: every restore Velero keeps a record of, newest first, with its
 * result, its backup, where its namespaces went, warnings and errors, when
 * it started and how long it took. Velero deletes a backup's restore
 * records with the backup.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useHistory } from 'react-router-dom';
import { useNow } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { count, dateTime, ms, relative, spanShort } from '../../model/format';
import { restorePhase } from '../../model/phase';
import { mappingWords } from '../../model/restoreSpec';
import { waitingFor } from '../../model/restoreWait';
import { Restore } from '../../model/types';
import { ListProblem } from '../../shell/Gate';
import { hrefFor } from '../../shell/nav';
import { Column, DataTable } from '../../ui/DataTable';
import { Empty, LinkAction, Mono, Page, Panel } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { RESTORE_REASON } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { restoreLink } from './RestorePage';
import { waitingNow, waitsOf } from './Waiting';

export function RestoreList() {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(15_000);
  const history = useHistory();
  const waiting = waitingNow(v);
  const started = (r: Restore) => ms(r.status?.startTimestamp) ?? ms(r.metadata.creationTimestamp) ?? 0;
  const cols: Column<Restore>[] = [
    { id: 'name', header: 'Restore', sort: r => r.metadata.name, cell: r => <Mono>{r.metadata.name}</Mono>, width: 300 },
    {
      id: 'phase',
      header: 'Result',
      sort: r => restorePhase(r).word,
      cell: r => {
        const w = waitsOf(r, waiting);
        return (
          <StateLabel tone={w.length ? 'warn' : restorePhase(r).tone} title={w.length ? `Nothing uses ${w.map(waitingFor).join('; ')}` : undefined}>
            {w.length ? `Waiting for something to use ${w[0].pvc}` : restorePhase(r).word}
          </StateLabel>
        );
      },
      width: 320,
    },
    {
      id: 'from',
      header: 'From',
      sort: r => r.spec?.backupName ?? r.spec?.scheduleName ?? '',
      cell: r => (r.spec?.backupName ? <Mono>{r.spec.backupName}</Mono> : r.spec?.scheduleName ? <span>newest of <Mono>{r.spec.scheduleName}</Mono></span> : '—'),
      width: 260,
    },
    { id: 'what', header: 'Namespaces', sort: r => mappingWords(r.spec), cell: r => <span title={mappingWords(r.spec)}>{mappingWords(r.spec)}</span>, minWidth: 900, width: 280 },
    {
      id: 'problems',
      header: 'Problems',
      sort: r => (r.status?.errors ?? 0) * 1000 + (r.status?.warnings ?? 0),
      cell: r =>
        r.status?.errors ? (
          <StateLabel tone="err">{[count(r.status.errors, 'error'), r.status.warnings ? count(r.status.warnings, 'warning') : ''].filter(Boolean).join(', ')}</StateLabel>
        ) : r.status?.warnings ? (
          <StateLabel tone="warn">{count(r.status.warnings, 'warning')}</StateLabel>
        ) : (
          <Box component="span" sx={{ color: t.muted }}>none</Box>
        ),
      minWidth: 640,
    },
    { id: 'started', header: 'Started', sort: started, cell: r => <span title={dateTime(started(r), now)}>{relative(started(r), now)}</span> },
    {
      id: 'took',
      header: 'Took',
      sort: r => (ms(r.status?.completionTimestamp) ?? 0) - started(r),
      cell: r => (ms(r.status?.completionTimestamp) ? spanShort(ms(r.status?.completionTimestamp)! - started(r)) : '—'),
      align: 'right',
      minWidth: 1100,
    },
  ];
  const canRestore = v.permissions.createRestore !== false;
  return (
    <Page
      title="Restores"
      subtitle="A restore brings back what a backup holds: namespaces, objects and volumes, in place or under new names. Its record stays until you delete it, or until its backup is deleted."
      actions={
        <>
          <LinkAction to={hrefFor('restores', 'modifiers')}>Resource modifiers</LinkAction>
          <LinkAction to={hrefFor('restores', 'new')} variant="contained" icon="mdi:backup-restore" reason={canRestore ? null : RESTORE_REASON}>
            Restore…
          </LinkAction>
        </>
      }
    >
      <ListProblem list={v.restores} what="restores" />
      <Panel dense>
        <DataTable
          label="Restores"
          rows={v.restores.items}
          columns={cols}
          rowKey={r => r.metadata.name}
          initialSort={{ id: 'started', dir: 'desc' }}
          onOpen={r => history.push(restoreLink(r.metadata.name))}
          empty={
            v.restores.loaded ? (
              <Empty
                icon="mdi:backup-restore"
                title="No restore yet"
                action={
                  canRestore ? (
                    <LinkAction to={hrefFor('restores', 'new')} variant="contained">
                      Restore…
                    </LinkAction>
                  ) : undefined
                }
              >
                Try one before you need it: restore a backup into a new namespace, next to the original, and look at what comes back.
              </Empty>
            ) : null
          }
        />
      </Panel>
    </Page>
  );
}
