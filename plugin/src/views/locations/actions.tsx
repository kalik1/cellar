/*
 * What can be done to a storage location: make it the default (the old
 * default unset first: with two, Velero keeps the newest), replace its
 * credentials (a Secret written blind, never shown or read back), delete it
 * (no data is deleted: its backups stay in the bucket, and their records
 * stay listed until the user removes them; the user must choose to leave
 * them).
 */

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import React from 'react';
import { VeleroData } from '../../api/velero';
import { credentialsFile, credentialsSecret, defaultChange, dependents } from '../../model/locationSpec';
import { BackupStorageLocation, Obj } from '../../model/types';
import { hrefFor, View } from '../../shell/nav';
import { ChangeStep, previewChange } from '../../ui/ChangeDialog';
import { confirm, openDialog } from '../../ui/dialogs';
import { Mono, Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';

export const MANAGE = 'Your role cannot change storage locations (cellar-admin)';
export const manageReason = (v: VeleroData) => (v.permissions.manageLocations === false ? MANAGE : null);
export const secretsReason = (v: VeleroData) => (v.permissions.writeSecrets === false ? "Your role cannot write credentials in Velero's namespace (cellar-admin)" : null);

/** A location's page; one named like a route word ("new", "vsl") always carries its tab. */
export function locationLink(name: string, tab?: string): string {
  return hrefFor('locations' as View, name, tab ?? (['new', 'vsl'].includes(name) ? 'route' : undefined));
}

export function makeDefault(v: VeleroData, l: BackupStorageLocation) {
  const d = defaultChange(v.locations.items, l.metadata.name);
  if (!d.set) return Promise.resolve(false);
  const [before, after] = d.set;
  return previewChange({
    title: `Make ${l.metadata.name} the default location`,
    op: 'update',
    before,
    after,
    others: d.unset.map(([b, a]) => ({ op: 'update' as const, before: b, after: a })),
    action: 'Make default',
    consequences: [
      `Backups and schedules that name no location go to ${l.metadata.name} from now on.`,
      ...(d.unset.length ? [`${d.unset.map(([b]) => b.metadata.name).join(', ')} stops being the default first: with two defaults Velero keeps the newest location, not the one you chose.`] : []),
      'Backups already made stay where they are.',
    ],
    onDone: () => v.refresh(),
  });
}

/* --------------------------------------------------------- credentials */

function CredentialsDialog({ v, l, onClose }: { v: VeleroData; l: BackupStorageLocation; onClose: () => void }) {
  const t = useTokens();
  const [ak, setAk] = React.useState('');
  const [sk, setSk] = React.useState('');
  const dep = dependents(l.metadata.name, { backups: [], schedules: [], locations: v.locations.items, snapshotLocations: v.snapshotLocations.items });
  const shared = dep.secretShared.length > 0;
  const own = `${l.metadata.name}-credentials`.slice(0, 253);
  const secretName = !l.spec?.credential?.name || shared ? own : l.spec.credential.name;
  const key = !l.spec?.credential?.name || shared ? 'cloud' : l.spec.credential.key;
  const profile = l.spec?.config?.profile || 'default';
  const next = () => {
    const secret = credentialsSecret(secretName, v.ns, credentialsFile(ak, sk, profile), key);
    const pointAt = l.spec?.credential?.name !== secretName || l.spec?.credential?.key !== key;
    const steps: ChangeStep[] = [];
    let main: { op: 'update' | 'create'; before?: Obj | null; after: Obj };
    if (pointAt) {
      steps.push({ op: 'create', after: secret, when: 'before' });
      main = { op: 'update', before: l, after: { ...l, spec: { ...l.spec, credential: { name: secretName, key } } } };
    } else main = { op: 'create', after: secret };
    onClose();
    previewChange({
      title: `Replace the credentials of ${l.metadata.name}`,
      ...main,
      others: steps,
      action: 'Replace credentials',
      consequences: [
        pointAt
          ? shared
            ? `Its credentials were shared with ${dep.secretShared.join(', ')}: Cellar writes a Secret of its own, ${secretName}, and points the location at it. The others keep theirs.`
            : `Cellar writes the Secret ${secretName} and points the location at it.`
          : `Cellar replaces the Secret ${secretName}: written blind, never read back or shown.`,
        "Velero uses them at its next check of the location (every minute by default): Available means the bucket answered.",
      ],
      note: 'Secrets are written without reading them back; Cellar never shows their values.',
      onDone: () => v.refresh(),
    });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="cellar-cred-title">
      <DialogTitle id="cellar-cred-title" sx={{ fontSize: t.type.title }}>
        Replace the credentials of {l.metadata.name}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ fontSize: t.type.body, color: t.muted }}>
          The access key of the bucket, written in a Secret in the AWS credentials file format (profile <Mono>{profile}</Mono>). Cellar never shows them back, and cannot read the
          current ones.
        </Box>
        {shared && (
          <Notice tone="warn">
            Its Secret <Mono>{l.spec?.credential?.name}</Mono> is also used by {dep.secretShared.join(', ')}: Cellar writes a new one for this location only.
          </Notice>
        )}
        <TextField size="small" label="Access key ID" value={ak} onChange={e => setAk(e.target.value)} autoComplete="off" inputProps={{ spellCheck: false, id: 'cred-ak' }} />
        <TextField size="small" label="Secret access key" type="password" value={sk} onChange={e => setSk(e.target.value)} autoComplete="new-password" inputProps={{ spellCheck: false, id: 'cred-sk' }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit" sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Button onClick={next} variant="contained" disabled={!ak.trim() || !sk.trim()} sx={{ textTransform: 'none' }}>
          Review the change
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function replaceCredentials(v: VeleroData, l: BackupStorageLocation) {
  openDialog(close => <CredentialsDialog v={v} l={l} onClose={close} />);
}

/* --------------------------------------------------------------- delete */

export async function deleteLocation(v: VeleroData, l: BackupStorageLocation, onDone?: () => void) {
  const name = l.metadata.name;
  const d = dependents(name, { backups: v.backups.items, schedules: v.schedules.items, locations: v.locations.items, snapshotLocations: v.snapshotLocations.items });
  const canDropSecret = !!d.secret && !d.secretShared.length;
  let dropSecret = false;
  if (d.backups.length || canDropSecret) {
    const r = await confirm({
      title: `Delete storage location ${name}`,
      body: d.backups.length ? (
        <>
          <p>
            {d.backups.length} {d.backups.length === 1 ? 'backup is' : 'backups are'} kept at {name}. Deleting the location deletes no data: {d.backups.length === 1 ? 'it stays' : 'they stay'} in
            the bucket.
          </p>
          <p>
            {d.backups.length === 1 ? 'Its record stays' : 'Their records stay'} listed (checked on the dev cluster: Velero leaves them), but cannot be restored until a location named {name}{' '}
            exists again: adding it back makes them usable. <Mono>velero backup-location delete</Mono> would also remove the records; Cellar leaves them.
          </p>
        </>
      ) : (
        <p>The location keeps no backup. Deleting it deletes nothing in the bucket.</p>
      ),
      option: canDropSecret ? { label: `Also delete its credentials Secret ${d.secret}`, help: 'No other location names it.' } : undefined,
      confirm: d.backups.length ? `Leave ${d.backups.length === 1 ? 'it' : 'them'} and continue` : 'Continue',
    });
    if (!r) return false;
    dropSecret = r.option;
  }
  const consequences: React.ReactNode[] = ['No data is deleted: the bucket and everything in it stay as they are.'];
  if (d.backups.length) consequences.push(`${d.backups.length} ${d.backups.length === 1 ? 'backup stays listed' : 'backups stay listed'}, unusable until a location named ${name} exists again.`);
  if (d.schedules.length) consequences.push(`${d.schedules.map(s => s.metadata.name).join(', ')} ${d.schedules.length === 1 ? 'names' : 'name'} it: their next backups fail validation until they name another location.`);
  if (d.isDefault) consequences.push('It is the default: backups and schedules that name no location fail until another one is made the default.');
  const repos = v.repositories.items.filter(r => r.spec?.backupStorageLocation === name).length;
  if (repos) consequences.push(`Its ${repos} volume data ${repos === 1 ? 'repository record stays' : 'repository records stay'} (velero backup-location delete would remove them); the repositories' data stays in the bucket.`);
  if (dropSecret) consequences.push(`Its credentials Secret ${d.secret} is deleted too.`);
  return previewChange({
    title: `Delete storage location ${name}`,
    op: 'delete',
    before: l,
    others: dropSecret ? [{ op: 'delete', before: { apiVersion: 'v1', kind: 'Secret', metadata: { name: d.secret!, namespace: v.ns } }, when: 'after' }] : [],
    danger: true,
    action: 'Delete location',
    typeToConfirm: name,
    warning: d.isDefault || d.schedules.length ? 'Backups that would go to it will fail until they name another location.' : undefined,
    consequences,
    note: "Velero stops checking it and writing to it; its backups' data stays in the bucket.",
    until: { type: 'gone', kind: 'BackupStorageLocation', namespace: v.ns, name },
    onDone: () => {
      v.refresh();
      onDone?.();
    },
  });
}
