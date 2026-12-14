/*
 * A backup's page. The band is its label (DESIGN.md §3): name and result
 * in words, when it was taken and until when it is kept, where it lives
 * and whether it survives losing the cluster, what it holds by namespace,
 * how its volumes were saved; Restore… is the primary action. Below, the
 * tabs: contents, volumes, hooks, item operations, logs, warnings and
 * errors, YAML.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useArtifact } from '../../api/artifacts';
import { useDurability, useNow } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { byNamespace, resourceListOf, resourceRows } from '../../model/artifacts';
import { count, dateTime, ms, relative, spanShort } from '../../model/format';
import { backupPhase, isBackupFinal, isRestorable } from '../../model/phase';
import { backupTime } from '../../model/runs';
import { scopeWords, userSpec } from '../../model/scope';
import { Backup, LABELS } from '../../model/types';
import { backupHref, hrefFor, restoreFromHref, scheduleHref, useNav } from '../../shell/nav';
import { Band, Empty, KV, LinkAction, Mono, Page, RLink } from '../../ui/kit';
import { Glyph } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { bandButton, STATE, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { artifactContext, deleteBackup, deleteReason, describeBackup, downloadContents, downloadLog, downloadYaml } from './actions';
import { ContentsTab, HooksTab, LogsTab, OperationsTab, ProblemsTab, VolumesTab, YamlTab } from './tabs';

export const TABS = [
  { id: 'contents', label: 'Contents' },
  { id: 'volumes', label: 'Volumes' },
  { id: 'hooks', label: 'Hooks' },
  { id: 'operations', label: 'Item operations' },
  { id: 'logs', label: 'Logs' },
  { id: 'problems', label: 'Warnings and errors' },
  { id: 'yaml', label: 'YAML' },
] as const;

export type TabId = (typeof TABS)[number]['id'];

/** The namespaces strip: one segment per namespace, wide as its share of the items. */
function ContentsStrip({ counts }: { counts: { namespace: string; count: number }[] }) {
  const t = useTokens();
  const total = counts.reduce((n, c) => n + c.count, 0) || 1;
  const shades = ['#9AABA3', '#7E928A', '#B7C4BE', '#6B7F77', '#CAD4D0'];
  return (
    <Box>
      <Box
        role="img"
        aria-label={`Contents by namespace: ${counts.map(c => `${c.namespace || 'cluster objects'} ${c.count}`).join(', ')}`}
        sx={{ display: 'flex', height: 10, borderRadius: '2px', overflow: 'hidden', gap: '2px', background: t.vaultEdge }}
      >
        {counts.map((c, i) => (
          <Box key={c.namespace || '-'} title={`${c.namespace || 'cluster objects'}: ${c.count}`} sx={{ flex: `${c.count} 0 0`, background: shades[i % shades.length], minWidth: 3 }} />
        ))}
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.25, mt: 0.75, fontSize: t.type.small, color: t.vaultMuted, ...tabular }}>
        {counts.slice(0, 12).map((c, i) => (
          <Box key={c.namespace || '-'} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            <Box component="span" sx={{ width: 8, height: 8, borderRadius: '2px', background: shades[i % shades.length] }} />
            <Box component="span" sx={{ fontFamily: c.namespace ? t.font.mono : undefined, color: t.vaultText }}>
              {c.namespace || 'cluster objects'}
            </Box>
            {c.count}
          </Box>
        ))}
        {counts.length > 12 && <span>and {counts.length - 12} more namespaces</span>}
        <span>{Math.round(total)} items</span>
      </Box>
    </Box>
  );
}

function DownloadMenu({ b }: { b: Backup }) {
  const t = useTokens();
  const v = useVelero();
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const ctx = artifactContext(v, b);
  const none = !ctx.can.download && !ctx.can.exec;
  const close = () => setAnchor(null);
  const run = (fn: () => Promise<unknown> | void) => () => {
    close();
    Promise.resolve(fn()).catch(() => undefined);
  };
  return (
    <>
      <Button
        size="small"
        variant="outlined"
        aria-haspopup="menu"
        startIcon={<Icon icon="mdi:tray-arrow-down" width={17} />}
        onClick={e => setAnchor(e.currentTarget)}
        sx={{ textTransform: 'none', fontWeight: 600, ...bandButton(t) }}
      >
        Download
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close}>
        <MenuItem onClick={run(() => downloadLog(v, b))} disabled={none}>
          The log (text)
        </MenuItem>
        <MenuItem onClick={run(() => downloadContents(v, b))} disabled={!ctx.can.download}>
          The contents (tar.gz, Secrets included)
        </MenuItem>
        <MenuItem onClick={run(() => downloadYaml(b))}>The backup as YAML</MenuItem>
        <MenuItem onClick={run(() => describeBackup(v, b))} disabled={!ctx.can.exec}>
          Describe it with the Velero CLI
        </MenuItem>
      </Menu>
    </>
  );
}

function LabelBand({ b, holds }: { b: Backup; holds: { namespace: string; count: number }[] | null }) {
  const t = useTokens();
  const v = useVelero();
  const now = useNow(15_000);
  const d = useDurability(b);
  const p = backupPhase(b);
  const name = b.metadata.name;
  const schedule = b.metadata.labels?.[LABELS.scheduleName];
  const start = ms(b.status?.startTimestamp);
  const end = ms(b.status?.completionTimestamp);
  const exp = ms(b.status?.expiration);
  const items = b.status?.progress?.totalItems;
  const restoreReason = !isRestorable(b)
    ? isBackupFinal(b)
      ? 'Only a completed backup can be restored from'
      : 'Wait until it completes'
    : v.permissions.createRestore === false
    ? 'Your role cannot restore (cellar-admin: a restore can create any object in the cluster)'
    : null;
  const newer = v.backups.items.some(x => x.metadata.labels?.[LABELS.scheduleName] === schedule && backupTime(x) > backupTime(b) && isRestorable(x));
  const delReason = deleteReason(v, b);
  const vol = d?.volumes;
  const saved = !!d && d.durability !== 'nothing' && d.durability !== 'pending';
  const volumeWords = vol && saved
    ? [
        vol.copied ? `${vol.copied} copied out with the data mover` : '',
        vol.files ? `${vol.files} copied as files` : '',
        vol.snapshots ? `${vol.snapshots} ${vol.snapshots === 1 ? 'snapshot' : 'snapshots'} kept in the cluster's storage` : '',
        vol.native ? `${vol.native} provider ${vol.native === 1 ? 'snapshot' : 'snapshots'}` : '',
      ].filter(Boolean)
    : [];
  return (
    <Band label={`Backup ${name}`}>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 260 }}>
          <Typography component="h1" sx={{ fontFamily: t.font.mono, fontSize: t.type.section, color: t.vaultMuted, overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mt: 0.5 }}>
            <Glyph tone={p.tone} size={14} />
            <Typography component="p" sx={{ fontSize: t.type.verdict, fontWeight: 500, lineHeight: 1.3 }}>
              {p.word}
              {b.status?.errors || b.status?.warnings ? (
                <Box component="span" sx={{ color: t.vaultMuted, fontSize: t.type.section, ml: 1 }}>
                  {count(b.status?.errors ?? 0, 'error')}, {count(b.status?.warnings ?? 0, 'warning')}
                </Box>
              ) : null}
            </Typography>
          </Box>
          {(b.status?.validationErrors?.length || b.status?.failureReason) && (
            <Box sx={{ mt: 1, fontSize: t.type.body, color: '#F3A6AD', maxWidth: '75ch', overflowWrap: 'anywhere' }}>{[...(b.status?.validationErrors ?? []), b.status?.failureReason].filter(Boolean).join(' ')}</Box>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <LinkAction
            to={restoreFromHref(name)}
            variant="contained"
            icon="mdi:backup-restore"
            reason={restoreReason}
            sx={{ background: t.vaultText, color: t.vault, '&:hover': { background: '#FFFFFF' }, '&.Mui-disabled': { background: `${t.vaultText}33`, color: `${t.vaultText}99` } }}
          >
            Restore…
          </LinkAction>
          <DownloadMenu b={b} />
          <Tooltip title={delReason ?? ''}>
            <span>
              <Button
                size="small"
                variant="outlined"
                disabled={!!delReason}
                startIcon={<Icon icon="mdi:delete-outline" width={17} />}
                onClick={() => vol && deleteBackup(v, b, vol, newer)}
                sx={{ textTransform: 'none', fontWeight: 600, ...bandButton(t), '&:hover': { borderColor: STATE.err, background: 'rgba(211,66,79,0.12)' } }}
              >
                Delete backup
              </Button>
            </span>
          </Tooltip>
        </Box>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) minmax(0, 1fr)' }, gap: { xs: 2, md: 4 }, mt: 2.5 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Glyph tone={d ? ({ survives: 'ok', partial: 'warn', inside: WHERE_TONE.inside, unknown: 'idle', nothing: 'err', pending: 'move' } as const)[d.durability] : 'idle'} size={11} />
            <Typography sx={{ fontSize: t.type.section, fontWeight: 600 }}>{d?.headline ?? '…'}</Typography>
          </Box>
          <Typography sx={{ fontSize: t.type.body, color: t.vaultMuted, mt: 0.5, maxWidth: '65ch' }}>{d?.sentence}</Typography>
          {volumeWords.length > 0 && (
            <Typography sx={{ fontSize: t.type.body, color: t.vaultMuted, mt: 0.75 }}>
              Volumes: {volumeWords.join(', ')}
              {vol?.estimated ? ' (from its status)' : ''}.
            </Typography>
          )}
          {vol && saved && !volumeWords.length && isBackupFinal(b) && <Typography sx={{ fontSize: t.type.body, color: t.vaultMuted, mt: 0.75 }}>No volume data: only resources.</Typography>}
        </Box>
        <KV
          onBand
          labelWidth={120}
          rows={[
            ['Taken', start ? `${dateTime(start, now)} (${relative(start, now)})${end ? `, took ${spanShort(end - start)}` : ''}` : 'not started'],
            [
              saved || !isBackupFinal(b) ? 'Kept until' : 'Velero removes it',
              exp ? (exp < now ? `expired ${relative(exp, now)}` : `${dateTime(exp, now)} (${relative(exp, now)})`) : '—',
            ],
            [
              'Made by',
              schedule ? (
                <RLink to={scheduleHref(schedule)}>
                  <Box component="span" sx={{ color: t.vaultText }}>
                    schedule <Mono>{schedule}</Mono>
                  </Box>
                </RLink>
              ) : (
                'by hand'
              ),
            ],
            [
              'Location',
              <RLink key="l" to={hrefFor('locations', b.spec?.storageLocation)}>
                <Box component="span" sx={{ color: t.vaultText }}>
                  <Mono>{b.spec?.storageLocation ?? '—'}</Mono>
                </Box>
              </RLink>,
            ],
            ['Holds', `${scopeWords(userSpec(b.spec))}${items ? `, ${items} items` : ''}`],
          ]}
        />
      </Box>
      {holds && holds.length > 0 && (
        <Box sx={{ mt: 2.5 }}>
          <ContentsStrip counts={holds} />
        </Box>
      )}
    </Band>
  );
}

export function BackupPage({ name, tab }: { name: string; tab?: string }) {
  const t = useTokens();
  const v = useVelero();
  const nav = useNav();
  const b = v.backups.items.find(x => x.metadata.name === name) ?? null;
  const current: TabId = (TABS.find(x => x.id === tab)?.id ?? 'contents') as TabId;
  const ctx = b ? artifactContext(v, b) : null;
  const readable = !!b && isBackupFinal(b) && b.status?.phase !== 'FailedValidation';
  const list = useArtifact(ctx, 'BackupResourceList', name, readable);
  const holds = React.useMemo(() => (list.data?.json ? byNamespace(resourceRows(resourceListOf(list.data.json))) : null), [list.data]);
  if (!b) {
    if (!v.backups.loaded) return <Page>{null}</Page>;
    const gone = v.deleteRequests.items.some(r => r.spec?.backupName === name);
    return (
      <Page>
        <Empty icon="mdi:archive-off-outline" title={gone ? `Backup ${name} was deleted` : `No backup ${name}`} action={<LinkAction to={hrefFor('backups')}>All backups</LinkAction>}>
          {gone ? 'A delete request removed it and its data.' : 'It may have expired and been deleted by Velero, or it is in another namespace.'}
        </Empty>
      </Page>
    );
  }
  return (
    <Page>
      <LabelBand b={b} holds={holds} />
      <Box sx={{ borderBottom: `1px solid ${t.rule}` }}>
        <Tabs
          value={current}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Backup details"
          sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontSize: t.type.body, px: 1.5, minWidth: 0 }, '& .MuiTab-root.Mui-focusVisible': { outline: `2px solid ${t.focus}`, outlineOffset: -2 } }}
        >
          {TABS.map(x => (
            <Tab
              key={x.id}
              value={x.id}
              label={x.label}
              component="a"
              href={backupHref(name, x.id)}
              onClick={(e: React.MouseEvent) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                nav.go('backups', name, x.id);
              }}
            />
          ))}
        </Tabs>
      </Box>
      <Box role="tabpanel" aria-label={TABS.find(x => x.id === current)?.label}>
        {current === 'contents' && <ContentsTab b={b} list={list} readable={readable} />}
        {current === 'volumes' && <VolumesTab b={b} />}
        {current === 'hooks' && <HooksTab b={b} />}
        {current === 'operations' && <OperationsTab b={b} />}
        {current === 'logs' && <LogsTab b={b} />}
        {current === 'problems' && <ProblemsTab b={b} />}
        {current === 'yaml' && <YamlTab b={b} />}
      </Box>
    </Page>
  );
}
