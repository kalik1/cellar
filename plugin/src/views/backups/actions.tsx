/*
 * What can be done to a backup: delete it (a DeleteBackupRequest, its
 * consequences listed, the name typed), save its log, contents or YAML,
 * describe it with the Velero CLI.
 */

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import yaml from 'js-yaml';
import React from 'react';
import { ArtifactContext, ArtifactUnavailable, execVelero, readArtifact, saveFile, serverPod } from '../../api/artifacts';
import { runTask } from '../../api/tasks';
import { readItems, VeleroData } from '../../api/velero';
import { stripAnsi } from '../../model/artifacts';
import { VolumeCounts } from '../../model/durability';
import { labelValue } from '../../model/names';
import { Backup, LABELS, Obj } from '../../model/types';
import { previewChange } from '../../ui/ChangeDialog';
import { confirm, openDialog } from '../../ui/dialogs';
import { Mono } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';

/** The context for reading a backup's files. */
export function artifactContext(v: VeleroData, b: Backup): ArtifactContext {
  return {
    ns: v.ns,
    location: v.locations.items.find(l => l.metadata.name === b.spec?.storageLocation) ?? null,
    can: { download: v.permissions.download !== false, exec: v.permissions.exec !== false },
    known: v.permissions.download !== null && v.permissions.exec !== null,
  };
}

/**
 * Phases in which Velero refuses to delete a backup ("backup is still in
 * progress": its backup tracker holds it, backup_deletion_controller.go).
 * A backup that waits (New, Queued, ReadyToStart) is not refused: Velero
 * deletes it before it runs.
 */
export const DELETE_REFUSED_PHASES = ['InProgress', 'WaitingForPluginOperations', 'WaitingForPluginOperationsPartiallyFailed', 'Finalizing', 'FinalizingPartiallyFailed'];

/** Why "Delete backup" cannot be used, or null. */
export function deleteReason(v: Pick<VeleroData, 'permissions' | 'locations' | 'deleteRequests'>, b: Backup): string | null {
  if (v.permissions.deleteBackup === false) return 'Your role cannot delete backups (cellar-admin)';
  if (b.metadata.deletionTimestamp) return 'Velero is deleting it already';
  if (b.status?.phase === 'Deleting') {
    // Velero leaves the phase at Deleting when a deletion fails; a new request tries again.
    // Deleting now only while a request for it is not processed (or the requests cannot be read).
    const reqs = readItems(v.deleteRequests);
    if (!reqs || reqs.some(r => r.spec?.backupName === b.metadata.name && r.status?.phase !== 'Processed')) return 'Velero is deleting it already';
  }
  if (DELETE_REFUSED_PHASES.includes(b.status?.phase ?? '')) return 'It is still running: Velero refuses to delete a backup in progress. Delete it once it ends';
  const name = b.spec?.storageLocation;
  const locations = readItems(v.locations);
  const loc = locations?.find(l => l.metadata.name === name);
  // Velero refuses when the location is gone ("backup storage location … not found"): only said once the list answered.
  if (name && locations && !loc) return `Its location ${name} no longer exists: Velero cannot delete the backup until a location of that name is back`;
  if (loc?.spec?.accessMode === 'ReadOnly') return `Its location ${loc.metadata.name} is read-only: Velero refuses to delete backups there`;
  if (loc?.status?.phase === 'Unavailable') return `Its location ${loc.metadata.name} is unavailable: Velero cannot delete the backup until it is reachable`;
  return null;
}

/** Deletes a backup the way `velero backup delete` does: a DeleteBackupRequest the server acts on. */
export function deleteBackup(v: VeleroData, b: Backup, counts: VolumeCounts, newerOfSchedule: boolean) {
  const name = b.metadata.name;
  const loc = b.spec?.storageLocation ?? 'its storage location';
  // generateName, as `velero backup delete` (pkg/backup/delete_helpers.go): Obj wants a name, the API server makes it.
  const dbr = {
    apiVersion: 'velero.io/v1',
    kind: 'DeleteBackupRequest',
    metadata: { generateName: `${name.slice(0, 200)}-`, namespace: v.ns, labels: { [LABELS.backupName]: labelValue(name), [LABELS.backupUid]: b.metadata.uid ?? '' } },
    spec: { backupName: name },
  } as unknown as Obj;
  const restores = v.restores.items.filter(r => r.spec?.backupName === name).length;
  const consequences: React.ReactNode[] = [
    <>
      Its files in the storage location <Mono>{loc}</Mono> are deleted: the copy of its resources, its log and its results.
    </>,
  ];
  if (counts.snapshots + counts.native) consequences.push(`Its ${counts.snapshots + counts.native} volume ${counts.snapshots + counts.native === 1 ? 'snapshot is' : 'snapshots are'} deleted from the storage system.`);
  if (counts.copied + counts.files)
    consequences.push('Its copied volume data is released from the repository; the space comes back after the next repository maintenance.');
  if (restores) consequences.push(`${restores} ${restores === 1 ? 'restore was' : 'restores were'} made from it: Velero deletes ${restores === 1 ? 'its record' : 'their records'} too (what they restored stays).`);
  if (b.metadata.labels?.[LABELS.scheduleName] && !newerOfSchedule) consequences.push(`It is the newest backup of ${b.metadata.labels[LABELS.scheduleName]}: until its next run there is no newer one.`);
  consequences.push('This cannot be undone.');
  return previewChange({
    title: `Delete backup ${name}`,
    op: 'create',
    after: dbr,
    danger: true,
    action: 'Delete backup',
    typeToConfirm: name,
    warning: <>The backup and its data are deleted. Nothing can be restored from it afterwards.</>,
    consequences,
    note: "Velero's server deletes the backup, its files and its snapshots.",
    untilFrom: created => ({ type: 'gone', kind: 'Backup', namespace: v.ns, name, request: { kind: 'DeleteBackupRequest', namespace: v.ns, name: created.metadata.name } }),
  });
}

function reasonsText(e: unknown): string {
  if (e instanceof ArtifactUnavailable) return e.reasons.map(r => r.text).join(' ');
  return e instanceof Error ? e.message : String(e);
}

/** Saves the backup's log as a text file. */
export function downloadLog(v: VeleroData, b: Backup) {
  return runTask({ title: `Download the log of ${b.metadata.name}`, target: { kind: 'Backup', namespace: v.ns, name: b.metadata.name } }, async () => {
    try {
      const a = await readArtifact(artifactContext(v, b), 'BackupLog', b.metadata.name);
      saveFile(`${b.metadata.name}-logs.txt`, a.text ?? '');
      return a;
    } catch (e) {
      throw new Error(reasonsText(e));
    }
  }, () => 'Saved');
}

/** Saves the contents tarball, after saying what it holds. */
export async function downloadContents(v: VeleroData, b: Backup) {
  const ok = await confirm({
    title: `Download the contents of ${b.metadata.name}`,
    body: (
      <p>
        The file is a <Mono>tar.gz</Mono> of every object the backup saved, as JSON, <strong>Secrets included</strong>. Keep it where Secrets may be kept.
      </p>
    ),
    confirm: 'Download contents',
  });
  if (!ok) return;
  await runTask({ title: `Download the contents of ${b.metadata.name}`, target: { kind: 'Backup', namespace: v.ns, name: b.metadata.name } }, async () => {
    try {
      const a = await readArtifact(artifactContext(v, b), 'BackupContents', b.metadata.name);
      saveFile(`${b.metadata.name}.tar.gz`, a.bytes ?? new Uint8Array(), 'application/gzip');
      return a;
    } catch (e) {
      throw new Error(reasonsText(e));
    }
  }, () => 'Saved');
}

export function downloadYaml(b: Backup) {
  saveFile(`${b.metadata.name}.yaml`, yaml.dump(b, { noRefs: true, lineWidth: 120 }), 'application/yaml');
}

function DescribeDialog({ name, text, onClose }: { name: string; text: string; onClose: () => void }) {
  const t = useTokens();
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="cellar-describe-title">
      <DialogTitle id="cellar-describe-title" sx={{ fontSize: t.type.title }}>
        velero backup describe {name} --details
      </DialogTitle>
      <DialogContent>
        <Box component="pre" tabIndex={0} sx={{ m: 0, p: 1.25, maxHeight: '60vh', overflow: 'auto', fontFamily: t.font.mono, fontSize: t.type.small, background: t.sunken, border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px` }}>
          {text}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button sx={{ textTransform: 'none' }} onClick={() => saveFile(`${name}-describe.txt`, text)}>
          Save as a file
        </Button>
        <Button sx={{ textTransform: 'none' }} variant="contained" onClick={onClose}>
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Runs `velero backup describe --details` in the server pod and shows its answer. */
export async function describeBackup(v: VeleroData, b: Backup) {
  const name = b.metadata.name;
  const text = await runTask({ title: `Describe ${name}`, target: { kind: 'Backup', namespace: v.ns, name } }, async () => {
    const pod = await serverPod(v.ns);
    if (!pod) throw new Error(`No running Velero server pod in ${v.ns}`);
    const r = await execVelero(v.ns, pod.metadata.name, ['backup', 'describe', name, '--details', '--colorized=false', '--features=EnableCSI']);
    if (r.code !== 0) throw new Error(stripAnsi(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') || 'The Velero CLI failed');
    return stripAnsi(r.stdout);
  }, () => 'Done');
  openDialog(close => <DescribeDialog name={name} text={text} onClose={close} />);
}
