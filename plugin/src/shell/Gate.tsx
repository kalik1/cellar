/*
 * What Cellar shows instead of a view when Velero is not there: still
 * looking, not installed (on k4all: the addon's switch; elsewhere: what to
 * install), installed without a server Cellar can find, or a role that
 * cannot look. Also the small notice a view shows for a list it may not
 * read.
 */

import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import TextField from '@mui/material/TextField';
import React from 'react';
import { K4ALL_BACKUP_SETTINGS } from '../api/k4all';
import { InstallState, ListState, useVelero } from '../api/velero';
import { Action, Empty, LinkAction, Mono, Notice, Page } from '../ui/kit';
import { useTokens } from '../ui/useTokens';
import { k4allAddonUrl } from './nav';
import { useClusterNamespace } from './settings';

export function Loading({ label = 'Looking for Velero…' }: { label?: string }) {
  const t = useTokens();
  return (
    <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 6, justifyContent: 'center', color: t.muted, fontSize: t.type.body }}>
      <CircularProgress size={18} /> {label}
    </Box>
  );
}

/** Velero's API group is not served. */
export function NotInstalled() {
  const v = useVelero();
  const t = useTokens();
  const addon = k4allAddonUrl('backup');
  if (v.capabilities.k4all)
    return (
      <Empty
        icon="mdi:archive-off-outline"
        title="Backups are off on this cluster"
        action={
          addon ? (
            <LinkAction to={addon} variant="contained" icon="mdi:tune-variant">
              Turn on backups in k4all
            </LinkAction>
          ) : undefined
        }
      >
        k4all installs Velero, the backup server Cellar manages, when backups are turned on in the k4all addon (
        <Mono>{K4ALL_BACKUP_SETTINGS}</Mono>
        ).{' '}
        {addon ? 'Turn them on there, then come back: Cellar finds Velero on its own.' : 'The k4all plugin is not loaded in this Headlamp: open the addon where it is, or set spec.features.velero.enabled in the ClusterConfig.'}
      </Empty>
    );
  return (
    <Page title="Velero is not installed">
      <Box sx={{ maxWidth: '75ch', fontSize: t.type.body, lineHeight: 1.6 }}>
        <p>
          Cellar is a console for <strong>Velero</strong>, the backup server for Kubernetes. This cluster does not serve Velero&apos;s API (
          <Mono>velero.io</Mono>), so there is nothing to show yet.
        </p>
        <p>To use Cellar, install Velero 1.19 or newer:</p>
        <Box component="ol" sx={{ pl: 2.5, '& li': { mb: 0.75 } }}>
          <li>
            The Velero Helm chart (<Mono>vmware-tanzu/velero</Mono>) with the AWS plugin (<Mono>velero/velero-plugin-for-aws</Mono>), which every S3 store
            needs: Ceph object storage, MinIO, AWS.
          </li>
          <li>
            The feature <Mono>EnableCSI</Mono>, so Velero can take CSI snapshots, and the node agent (<Mono>deployNodeAgent: true</Mono>) to copy volume data out
            of the cluster.
          </li>
          <li>No storage location in the chart&apos;s values: Cellar adds them, with their credentials.</li>
        </Box>
        <p>Cellar finds Velero on its own once it runs, in whatever namespace.</p>
      </Box>
    </Page>
  );
}

/** Velero's namespace, typed by the user (stored in Cellar's settings). */
function NamespaceField() {
  const [chosen, choose] = useClusterNamespace(useVelero().cluster);
  const [ns, setNs] = React.useState(chosen);
  return (
    <Box component="form" sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mt: 1 }} onSubmit={e => {
      e.preventDefault();
      choose(ns.trim());
    }}>
      <TextField size="small" label="Velero's namespace" value={ns} onChange={e => setNs(e.target.value)} inputProps={{ spellCheck: false }} />
      <Action type="submit" variant="contained" disabled={!ns.trim()}>
        Use this namespace
      </Action>
    </Box>
  );
}

export function InstallGate({ install }: { install: InstallState }) {
  const v = useVelero();
  if (install.status === 'checking') return <Loading />;
  if (install.status === 'notInstalled') return <NotInstalled />;
  if (install.status === 'unknown' || install.status === 'noServer')
    return (
      <Page title={install.status === 'noServer' ? 'Velero is installed, but its server is missing' : 'Cellar cannot find Velero'}>
        <Notice tone={install.status === 'noServer' ? 'warn' : 'idle'} action={<Action onClick={v.refresh}>Check again</Action>}>
          <p>{install.reason}</p>
          {install.status === 'noServer' && <p>If Velero runs in a namespace you cannot list, enter it here.</p>}
          <NamespaceField />
        </Notice>
      </Page>
    );
  return null;
}

/** A list the view needs but cannot read: why, in one line. `role`: what to ask for (default the cellar-viewer role). */
export function ListProblem({ list, what, role = 'the cellar-viewer role' }: { list: ListState; what: string; role?: string }) {
  if (!list.loaded || !list.error) return null;
  if (list.forbidden)
    return (
      <Notice tone="warn" icon="mdi:lock-outline" title={`Your role cannot list ${what}`}>
        Ask for {role} (distribution/rbac.yaml in Cellar&apos;s repository).
      </Notice>
    );
  if (list.missing) return null;
  return (
    <Notice tone="err" title={`Cellar could not read ${what}`}>
      {String(list.error?.message ?? list.error)}. It tries again on its own.
    </Notice>
  );
}
