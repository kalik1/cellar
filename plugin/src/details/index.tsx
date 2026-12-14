/*
 * Sections Cellar adds to Headlamp's own pages (spec §4.2): on a
 * Namespace, a PersistentVolumeClaim and (with KubeVirt) a VirtualMachine,
 * a small calm "Backups" section: the schedules that protect it, the last
 * recovery point with where it lives (inside or outside this cluster),
 * and links into Cellar: Back up now, Restore…, Open in Cellar.
 *
 * These pages are outside Cellar's app (no useVelero(), no dialog host):
 * the section asks discovery whether velero.io is served, lists Backups,
 * Schedules and storage locations of every namespace itself (as the
 * app-bar badge does), and only links; every write happens in Cellar. On
 * a VM it also lists the PodVolumeBackups and DataUploads of the backups
 * made for the VM (by label), as the VM list counts its disks from them.
 * For an object Velero leaves out (velero.io/exclude-from-backup=true on
 * it or its namespace) it warns with the label and where it is set, and
 * keeps the last recovery point and Restore…. Back up now (its namespace)
 * is off with the reason when the namespace is left out; a PVC labelled
 * itself keeps it, with a warning that the backup leaves that PVC out.
 */

import { CommonComponents, K8s, registerDetailsViewSection } from '@kinvolk/headlamp-plugin/lib';
import Box from '@mui/material/Box';
import React from 'react';
import { currentCluster } from '../api/client';
import { useApiGroupServed } from '../api/discovery';
import { useLabelDating } from '../api/labelDating';
import { Backup as BackupClass, BackupStorageLocation, DataUpload, PodVolumeBackup, Schedule as ScheduleClass } from '../api/resources';
import { locationPlace, VolumeSources, WHERE_MEANING, WHERE_WORDS } from '../model/durability';
import { dateTime, relative } from '../model/format';
import { labelValue } from '../model/names';
import { backupPhase } from '../model/phase';
import { backupTime } from '../model/runs';
import { LabelDating } from '../model/scope';
import { isVeleroServer, serverInfo } from '../model/server';
import { Backup, LABELS, Obj, Schedule } from '../model/types';
import { NO_LISTS, vmMadeBackups } from '../model/vms';
import { METHOD_WORDS } from '../model/volumes';
import { backupHref, hrefFor, newBackupHref, restoreFromHref } from '../shell/nav';
import { LinkAction, Mono, RLink } from '../ui/kit';
import { StateLabel } from '../ui/Mark';
import { EXCLUDE_LABEL, excludedNote, excludeWhere, labelDatingNote, mayNotHold } from '../ui/reasons';
import { useTokens } from '../ui/useTokens';
import { protectionOf, sectionBackUpNote, sectionBackUpReason, sectionNames } from './protection';

const KINDS = ['Namespace', 'PersistentVolumeClaim', 'VirtualMachine'];

function items(res: any): Obj[] | null {
  const list: any[] | null = res?.items ?? res?.[0] ?? null;
  return list ? list.map(i => i?.jsonData ?? i) : null;
}

/** The method a schedule's template asks for, when it says (else the server's default decides). */
function templateMethod(s: Schedule): string {
  const tpl = s.spec?.template;
  if (tpl?.defaultVolumesToFsBackup) return METHOD_WORDS['file-copy'];
  if (tpl?.snapshotVolumes === false) return METHOD_WORDS.skip;
  if (tpl?.snapshotMoveData === true) return METHOD_WORDS['snapshot-and-copy'];
  if (tpl?.snapshotMoveData === false) return METHOD_WORDS.snapshot;
  return "the server's default method";
}

function BackupsSection({ obj }: { obj: Obj }) {
  const backups = items((BackupClass as any).useList({ refetchInterval: 60_000 })) as Backup[] | null;
  const schedules = items((ScheduleClass as any).useList({ refetchInterval: 60_000 })) as Schedule[] | null;
  const locations = items((BackupStorageLocation as any).useList({ refetchInterval: 120_000 }));
  // A PVC's or VM's namespace: Velero leaves out a namespace labelled velero.io/exclude-from-backup=true.
  const nsName = obj.kind === 'Namespace' ? '' : obj.metadata.namespace ?? '';
  const nsList = items((K8s.ResourceClasses as any).Namespace.useList({ fieldSelector: `metadata.name=${nsName || '-'}`, refetchInterval: 120_000 }));
  if (!backups || !schedules) return null;
  const nsObj = nsName ? nsList?.find(n => n.metadata.name === nsName) ?? null : null;
  const data: SectionData = { obj, backups, schedules, locations, nsObj, dating: null, version: undefined };
  // Its namespace labelled now: how its backups are judged depends on the server's version.
  const space = obj.kind === 'Namespace' ? obj : nsObj;
  if (space?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true') return <Dated space={space} data={data} />;
  return <WithTransfers data={data} />;
}

/**
 * A namespace labelled now (the object, or a PVC's or VM's namespace): the Velero server's version
 * (its Deployment's image tag, as Cellar's Server screen reads it) and, when that server may not
 * record the label in its backups (older than 1.10.0, or unknown), the label's time.
 */
function Dated({ space, data }: { space: Obj; data: SectionData }) {
  const res = (K8s.ResourceClasses as any).Deployment.useList({ labelSelector: 'component=velero', refetchInterval: 300_000 });
  const deployments = items(res);
  // The list answered, or failed (a role that cannot list Deployments: the version stays unknown).
  const settled = deployments !== null || !!(res?.error ?? res?.[1]);
  const servers = (deployments ?? []).filter(isVeleroServer);
  const veleroNs = data.backups[0]?.metadata.namespace;
  const version = serverInfo(servers.find(d => d.metadata.namespace === veleroNs) ?? servers[0] ?? null).version;
  const datingOf = useLabelDating(settled ? [space] : [], version);
  // Nothing is said about its recovery points until Cellar knows how to judge them.
  if (!settled) return null;
  return <WithTransfers data={{ ...data, dating: datingOf(space.metadata.name), version }} />;
}

function WithTransfers({ data }: { data: SectionData }) {
  // A backup made for the VM holds its disks when it saved volumes: the VM list reads that from the
  // transfer lists, so this section reads them too, for the VM's own newest backups only.
  const made = data.obj.kind === 'VirtualMachine' ? vmMadeBackups(data.obj, data.backups).slice(0, MAX_LISTED) : [];
  if (made.length) return <VmTransfers key={made.map(b => b.metadata.name).join(',')} names={made.map(b => b.metadata.name)} data={data} />;
  return <SectionBody {...data} sourcesOf={() => NO_LISTS} />;
}

/** The newest backups made for a VM whose transfers the section reads (one label selector). */
const MAX_LISTED = 40;

/** The PodVolumeBackups and DataUploads of the backups `names` (velero.io/backup-name), read with cellar-viewer's list right. */
function VmTransfers({ names, data }: { names: string[]; data: SectionData }) {
  const labelSelector = `${LABELS.backupName} in (${names.map(labelValue).join(',')})`;
  const pvbs = items((PodVolumeBackup as any).useList({ labelSelector, refetchInterval: 120_000 }));
  const ups = items((DataUpload as any).useList({ labelSelector, refetchInterval: 120_000 }));
  const listed = new Set(names);
  // A list that failed or is not read yet is null: the rule falls back to the backup's spec (vmDisksHeld).
  const sourcesOf = (b: Backup): VolumeSources => (listed.has(b.metadata.name) ? { dataUploads: ups, podVolumeBackups: pvbs } : NO_LISTS);
  return <SectionBody {...data} sourcesOf={sourcesOf} />;
}

interface SectionData {
  obj: Obj;
  backups: Backup[];
  schedules: Schedule[];
  locations: Obj[] | null;
  nsObj: Obj | null;
  /** Its namespace labelled now: how its backups are judged (Dated). */
  dating: LabelDating | null;
  /** The Velero server's version, when read (Dated). */
  version: string | undefined;
}

function SectionBody({ obj, backups, schedules, locations, nsObj, sourcesOf, dating, version }: SectionData & { sourcesOf: (b: Backup) => VolumeSources }) {
  const t = useTokens();
  const p = protectionOf(obj, backups, schedules, nsObj, sourcesOf, dating);
  const loc = p.last ? locations?.find(l => l.metadata.name === p.last?.spec?.storageLocation && l.metadata.namespace === p.last?.metadata.namespace) : undefined;
  const place = loc ? locationPlace(loc, { services: [], ingresses: [], nodes: [] }, loc.metadata.namespace ?? '') : null;
  const onlySnap = p.last && p.last.spec?.snapshotMoveData === false && p.last.spec?.snapshotVolumes !== false && !p.last.spec?.defaultVolumesToFsBackup;
  const now = Date.now();
  const { what, thing } = sectionNames(obj.kind);
  // A PVC's namespace labelled: Velero refuses a backup of it, also when the PVC is labelled itself (excluded 'object').
  const nsLabelled = nsObj?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true';
  // An object Velero leaves out keeps its older recovery points and Restore… (protectionOf): the section says why, then shows them.
  return (
    <CommonComponents.SectionBox title="Backups">
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, fontSize: t.type.body, py: 1 }}>
        {p.excluded ? (
          <StateLabel tone="warn" wrap>
            Velero leaves {what} out of every new backup: <Mono>{EXCLUDE_LABEL}</Mono> is set {excludeWhere(p.excluded, thing, p.ns)}. {excludedNote(p.excluded, thing)}
            {p.dated && ` ${labelDatingNote(p.dated, version, at => dateTime(at, now))}`}
          </StateLabel>
        ) : (
          <Box>
            <Box component="span" sx={{ color: t.muted }}>Protected by: </Box>
            {p.schedules.some(x => !x.paused) ? (
              p.schedules.map((x, i) => (
                <React.Fragment key={x.s.metadata.name}>
                  {i > 0 && ', '}
                  <RLink to={hrefFor('schedules', x.s.metadata.name)}>{x.s.metadata.name}</RLink> ({templateMethod(x.s).toLowerCase()}
                  {x.part ? ', part of the namespace' : ''}
                  {x.paused ? ', paused' : ''})
                </React.Fragment>
              ))
            ) : (
              <StateLabel tone="warn">
                no schedule backs up {what}
                {p.schedules.length ? ` (${p.schedules.map(x => x.s.metadata.name).join(', ')} paused)` : ''}
              </StateLabel>
            )}
          </Box>
        )}
        <Box>
          <Box component="span" sx={{ color: t.muted }}>Last recovery point: </Box>
          {p.last ? (
            <>
              {/* Labelled itself: never shown as a sure recovery point. */}
              <StateLabel tone={p.unsure && backupPhase(p.last).tone === 'ok' ? 'warn' : backupPhase(p.last).tone}>{relative(backupTime(p.last), now)}</StateLabel>{' '}
              <RLink to={backupHref(p.last.metadata.name)}>{p.last.metadata.name}</RLink>
              {place && (
                <Box component="span" sx={{ color: t.muted }}>
                  {' '}
                  in {loc?.metadata.name}: {WHERE_WORDS[place.where].toLowerCase()}
                  {place.where !== 'unknown' ? `, ${WHERE_MEANING[place.where]}` : ''}
                  {onlySnap ? '; its volumes are snapshots kept in this cluster' : ''}
                </Box>
              )}
              {p.unsure && (
                <Box sx={{ mt: 0.25 }}>
                  <StateLabel tone="warn" wrap>
                    This backup {mayNotHold(thing)}
                  </StateLabel>
                </Box>
              )}
            </>
          ) : (
            <StateLabel tone="idle">none kept</StateLabel>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 0.5 }}>
          {obj.kind === 'VirtualMachine' ? (
            <LinkAction to={hrefFor('vms', p.ns, obj.metadata.name)} icon="mdi:archive-arrow-down-outline">
              Back up or restore in Cellar
            </LinkAction>
          ) : (
            <>
              <LinkAction to={newBackupHref({ namespace: p.ns })} icon="mdi:archive-arrow-down-outline" reason={sectionBackUpReason(obj.kind, p.excluded, p.ns, nsLabelled)}>
                Back up {obj.kind === 'Namespace' ? 'now' : 'its namespace now'}
              </LinkAction>
              {p.last && (
                <LinkAction to={restoreFromHref(p.last.metadata.name, p.ns)} icon="mdi:backup-restore">
                  Restore…
                </LinkAction>
              )}
            </>
          )}
          <LinkAction to={hrefFor('overview')} variant="text">
            Open Cellar
          </LinkAction>
        </Box>
        {sectionBackUpNote(obj.kind, p.excluded, nsLabelled) && (
          <StateLabel tone="warn" wrap>
            {sectionBackUpNote(obj.kind, p.excluded, nsLabelled)}
          </StateLabel>
        )}
        {obj.kind === 'PersistentVolumeClaim' && (
          <Box sx={{ fontSize: t.type.small, color: t.muted }}>
            Velero backs up a volume with its namespace. How each schedule saves <Mono>{obj.metadata.name}</Mono>: Cellar, Volumes.
          </Box>
        )}
      </Box>
    </CommonComponents.SectionBox>
  );
}

function WhenServed({ obj }: { obj: Obj }) {
  const served = useApiGroupServed('velero.io');
  return served === true ? <BackupsSection obj={obj} /> : null;
}

function Section({ resource }: { resource: any }) {
  const obj: Obj | undefined = resource?.jsonData ?? resource;
  const kind = obj?.kind ?? resource?.kind;
  if (!obj?.metadata || !KINDS.includes(kind) || !currentCluster()) return null;
  if (kind === 'VirtualMachine' && !String(obj.apiVersion ?? '').startsWith('kubevirt.io/')) return null;
  return <WhenServed key={`${currentCluster()}/${obj.metadata.namespace}/${obj.metadata.name}`} obj={{ ...obj, kind }} />;
}

export function registerDetailsSections(): void {
  registerDetailsViewSection(({ resource }: { resource: any }) => <Section resource={resource} />);
}

