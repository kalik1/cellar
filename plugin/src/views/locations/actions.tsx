/*
 * What can be done to a storage location: make it the default (the old
 * default unset first: with two, Velero keeps the newest), replace its
 * credentials (a Secret written blind, never shown or read back: an
 * existing one has only its key replaced), delete it
 * (no data is deleted: its backups stay in the bucket; their records stay
 * listed, or are forgotten when the user chooses, after the location is
 * gone, as `velero backup-location delete` does).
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
import { count } from '../../model/format';
import { credentialsFile, credentialsSecret, defaultChange, dependents, ownSecretName, secretsInUse } from '../../model/locationSpec';
import { BackupStorageLocation, Obj } from '../../model/types';
import { hrefFor, View } from '../../shell/nav';
import { ChangeStep, previewChange } from '../../ui/ChangeDialog';
import { confirm, openDialog } from '../../ui/dialogs';
import { Action, Mono, Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { serverSecrets, unsetDefault } from './save';

export const MANAGE = 'Your role cannot change storage locations (cellar-admin)';
export const manageReason = (v: VeleroData) => (v.permissions.manageLocations === false ? MANAGE : null);
export const secretsReason = (v: VeleroData) => (v.permissions.writeSecrets === false ? "Your role cannot write credentials in Velero's namespace (cellar-admin)" : null);

/**
 * Where Replace credentials writes, and how: the location's own Secret
 * (replace its key), or, when it names none or shares it with other
 * locations, a new one of its own under a name nobody uses (then the
 * location points at it). `serverMounted`: the target is the Secret
 * Velero's pods use.
 */
export function credentialsTarget(v: Pick<VeleroData, 'locations' | 'snapshotLocations'>, l: BackupStorageLocation, podSecrets: string[]): { secretName: string; key: string; shared: string[]; pointAt: boolean; serverMounted: boolean } {
  const dep = dependents(l.metadata.name, { backups: [], schedules: [], locations: v.locations.items, snapshotLocations: v.snapshotLocations.items });
  const shared = dep.secretShared;
  const current = l.spec?.credential?.name;
  const own = !current || shared.length > 0;
  // A Secret of its own: never one another location, a snapshot location or Velero's pods use.
  const secretName = own ? ownSecretName(l.metadata.name, secretsInUse({ locations: v.locations.items, snapshotLocations: v.snapshotLocations.items, podSecrets }, l.metadata.name)) : current!;
  const key = own ? 'cloud' : l.spec!.credential!.key;
  return { secretName, key, shared, pointAt: current !== secretName || l.spec?.credential?.key !== key, serverMounted: podSecrets.includes(secretName) };
}

/** Whether Delete location may offer to delete its Secret: never one another location uses, nor the one Velero's pods mount (the server's own credentials). */
export const mayDeleteSecret = (secret: string | undefined, sharedWith: string[], podSecrets: string[]): boolean => !!secret && !sharedWith.length && !podSecrets.includes(secret);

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
    // When setting the new default is refused, the old one gets its default back.
    others: d.unset.map(([b]) => unsetDefault(b)),
    action: 'Make default',
    consequences: [
      `Backups and schedules that name no location go to ${l.metadata.name} from now on.`,
      ...(d.unset.length ? [`${d.unset.map(([b]) => b.metadata.name).join(', ')} stops being the default first: with two defaults Velero keeps the newest location, not the one you chose. If making ${l.metadata.name} the default is refused, Cellar puts that default back.`] : []),
      'Backups already made stay where they are.',
    ],
  });
}

/* --------------------------------------------------------- credentials */

function CredentialsDialog({ v, l, onClose }: { v: VeleroData; l: BackupStorageLocation; onClose: () => void }) {
  const t = useTokens();
  const [ak, setAk] = React.useState('');
  const [sk, setSk] = React.useState('');
  const target = credentialsTarget(v, l, serverSecrets(v));
  const { secretName, key, pointAt, serverMounted } = target;
  const shared = target.shared.length > 0;
  const dep = { secretShared: target.shared };
  const profile = l.spec?.config?.profile || 'default';
  const next = () => {
    const secret = credentialsSecret(secretName, v.ns, credentialsFile(ak, sk, profile), key);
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
          : `Cellar replaces the key ${key} of the Secret ${secretName}, blind (never read back or shown): its other keys stay.`,
        ...(serverMounted ? [`${secretName} is the Secret Velero's server mounts: its credentials, used by every location that names none. They change for those too.`] : []),
        "Velero uses them at its next check of the location (every minute by default): Available means the bucket answered.",
      ],
      note: 'Secrets are written without reading them back; Cellar never shows their values.',
      });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="cellar-cred-title">
      <DialogTitle id="cellar-cred-title" sx={{ fontSize: t.type.title }}>
        Replace the credentials of {l.metadata.name}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ fontSize: t.type.body, color: t.muted }}>
          The access key of the bucket, written in a Secret in the AWS credentials file format (profile <Mono>{profile}</Mono>). Cellar never shows them back, and does not read the
          current ones.
        </Box>
        {shared && (
          <Notice tone="warn">
            Its Secret <Mono>{l.spec?.credential?.name}</Mono> is also used by {dep.secretShared.join(', ')}: Cellar writes a new one for this location only, <Mono>{secretName}</Mono>.
          </Notice>
        )}
        {serverMounted && (
          <Notice tone="warn" title="This is Velero's own credentials Secret">
            Velero&apos;s server mounts <Mono>{secretName}</Mono>: its key <Mono>{key}</Mono> holds the credentials of every location that names no Secret. Replacing it changes them for
            those locations too.
          </Notice>
        )}
        <TextField size="small" label="Access key ID" value={ak} onChange={e => setAk(e.target.value)} autoComplete="off" inputProps={{ spellCheck: false, id: 'cred-ak' }} />
        <TextField size="small" label="Secret access key" type="password" value={sk} onChange={e => setSk(e.target.value)} autoComplete="new-password" inputProps={{ spellCheck: false, id: 'cred-sk' }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit" sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Action
          variant="contained"
          onClick={next}
          reason={
            !pointAt && v.permissions.patchSecrets === false
              ? `Your role cannot replace a key of the Secret ${secretName} (patch Secrets: cellar-admin)`
              : !ak.trim() || !sk.trim()
              ? 'Type both keys'
              : null
          }
        >
          Review the change
        </Action>
      </DialogActions>
    </Dialog>
  );
}

export function replaceCredentials(v: VeleroData, l: BackupStorageLocation) {
  openDialog(close => <CredentialsDialog v={v} l={l} onClose={close} />);
}

/* --------------------------------------------------------------- delete */

/** The slim object a delete step names (the preview lists it; the API needs only the name). */
const named = (apiVersion: string, kind: string, o: Obj): Obj => ({ apiVersion, kind, metadata: { name: o.metadata.name, namespace: o.metadata.namespace, uid: o.metadata.uid } });

export const FORGET_REASON = 'Your role cannot delete backup records (cellar-admin)';

export async function deleteLocation(v: VeleroData, l: BackupStorageLocation, onDone?: () => void) {
  const name = l.metadata.name;
  const d = dependents(name, { backups: v.backups.items, schedules: v.schedules.items, locations: v.locations.items, snapshotLocations: v.snapshotLocations.items });
  const repos = v.repositories.items.filter(r => r.spec?.backupStorageLocation === name);
  const mounted = !!d.secret && serverSecrets(v).includes(d.secret);
  const canDropSecret = mayDeleteSecret(d.secret, d.secretShared, serverSecrets(v));
  let dropSecret = false;
  let forget = false;
  if (d.backups.length || canDropSecret) {
    const n = d.backups.length;
    const r = await confirm({
      title: `Delete storage location ${name}`,
      body: n ? (
        <>
          <p>
            {count(n, 'backup is', 'backups are')} kept at {name}. Deleting the location deletes no data: {n === 1 ? 'it stays' : 'they stay'} in the bucket.
          </p>
          <p>
            {n === 1 ? 'Its record' : 'Their records'} can stay listed, unusable until a location named {name} exists again (adding it back makes {n === 1 ? 'it' : 'them'} usable), or
            be forgotten, as <Mono>velero backup-location delete</Mono> does: the {n === 1 ? 'record goes' : 'records go'}, the data stays in the bucket, and Velero lists{' '}
            {n === 1 ? 'it' : 'them'} again when a location with that bucket and prefix comes back.
          </p>
        </>
      ) : (
        <p>The location keeps no backup. Deleting it deletes nothing in the bucket.</p>
      ),
      options: [
        ...(n
          ? [
              {
                id: 'forget',
                label: `Also forget its ${count(n, 'backup')}${repos.length ? ` and ${count(repos.length, 'repository record')}` : ''}`,
                help: `Only the ${n === 1 ? 'record goes' : 'records go'}: the data stays in the bucket.`,
                reason: v.permissions.forgetBackups === false ? FORGET_REASON : null,
              },
            ]
          : []),
        ...(canDropSecret ? [{ id: 'secret', label: `Also delete its credentials Secret ${d.secret}`, help: 'No other location names it.' }] : []),
      ],
      confirm: 'Continue',
    });
    if (!r) return false;
    dropSecret = !!r.options.secret;
    forget = !!r.options.forget;
  }
  const consequences: React.ReactNode[] = ['No data is deleted: the bucket and everything in it stay as they are.'];
  if (d.backups.length)
    consequences.push(
      forget
        ? `${count(d.backups.length, 'backup record is', 'backup records are')} forgotten after the location is gone: ${d.backups.length === 1 ? 'its data stays' : 'their data stays'} in the bucket, and a location with that bucket and prefix lists ${d.backups.length === 1 ? 'it' : 'them'} again.`
        : `${count(d.backups.length, 'backup stays', 'backups stay')} listed, unusable until a location named ${name} exists again.`
    );
  if (d.schedules.length) consequences.push(`${d.schedules.map(s => s.metadata.name).join(', ')} ${d.schedules.length === 1 ? 'names' : 'name'} it: their next backups fail validation until they name another location.`);
  if (d.isDefault) consequences.push('It is the default: backups and schedules that name no location fail until another one is made the default.');
  if (repos.length)
    consequences.push(
      forget
        ? `Its ${count(repos.length, 'volume data repository record')} ${repos.length === 1 ? 'is' : 'are'} forgotten too; the repositories' data stays in the bucket.`
        : `Its ${count(repos.length, 'volume data repository record')} ${repos.length === 1 ? 'stays' : 'stay'} (velero backup-location delete would remove them); the repositories' data stays in the bucket.`
    );
  if (dropSecret) consequences.push(`Its credentials Secret ${d.secret} is deleted too.`);
  else if (mounted) consequences.push(`Its credentials Secret ${d.secret} stays: Velero's server mounts it.`);
  // The location goes first: while it exists, Velero's backup sync would list the forgotten backups again.
  const others: ChangeStep[] = [
    ...(forget ? d.backups.map(b => ({ op: 'delete' as const, before: named('velero.io/v1', 'Backup', b), when: 'after' as const })) : []),
    ...(forget ? repos.map(x => ({ op: 'delete' as const, before: named('velero.io/v1', 'BackupRepository', x), when: 'after' as const })) : []),
    ...(dropSecret ? [{ op: 'delete' as const, before: { apiVersion: 'v1', kind: 'Secret', metadata: { name: d.secret!, namespace: v.ns } }, when: 'after' as const }] : []),
  ];
  return previewChange({
    title: `Delete storage location ${name}`,
    op: 'delete',
    before: l,
    others,
    danger: true,
    action: 'Delete location',
    typeToConfirm: name,
    warning: d.isDefault || d.schedules.length ? 'Backups that would go to it will fail until they name another location.' : undefined,
    consequences,
    note: forget ? "Velero stops checking it and writing to it; the records go, the data stays in the bucket." : "Velero stops checking it and writing to it; its backups' data stays in the bucket.",
    until: { type: 'gone', kind: 'BackupStorageLocation', namespace: v.ns, name },
    onDone: () => onDone?.(),
  });
}
