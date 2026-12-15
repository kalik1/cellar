/*
 * The Velero server: its version (the image tag; a ServerStatusRequest
 * asks the server itself, with its plugins and their kinds), features and
 * uploader, every flag of the Deployment and of the node-agent DaemonSet
 * in plain words (Velero's flag name with the Kubernetes details switch),
 * who sets them, the ConfigMaps the flags name and whether they exist,
 * the plugins' images, the PodSecurity of Velero's namespace, and the
 * server's own log (pods/log).
 *
 * Cellar never edits the Deployment or the DaemonSet (lead decision): on
 * k4all they come from k4all's release, four of them from the k4all
 * ClusterConfig (the addon page); elsewhere from whoever installed Velero.
 */

import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import React from 'react';
import { serverPod } from '../../api/artifacts';
import { errorText, kget, ktext } from '../../api/client';
import { readItems, useVelero } from '../../api/velero';
import { CONFIGMAP_KEYS } from '../../model/coverage';
import { dateTime, relative } from '../../model/format';
import { hooksPolicyNamesAccount } from '../../model/server';
import { FlagRow, flagRows, NODE_AGENT_FLAGS, SERVER_FLAGS } from '../../model/serverFlags';
import { Obj } from '../../model/types';
import { kubevirtPluginLoaded } from '../../model/vms';
import { hrefFor, k4allAddonUrl } from '../../shell/nav';
import { useSettings } from '../../shell/settings';
import { previewChange } from '../../ui/ChangeDialog';
import { Column, DataTable } from '../../ui/DataTable';
import { DetailsSwitch } from '../../ui/form';
import { Action, KV, Mono, Notice, Page, Panel, RLink } from '../../ui/kit';
import { LogViewer } from '../../ui/LogViewer';
import { StateLabel } from '../../ui/Mark';
import { CONFIGMAPS_ROLE } from '../../ui/reasons';
import { useTokens } from '../../ui/useTokens';
import { Footnote } from './cm';
import { flagOwner, flagOwnerWords } from './owner';

const PSA = ['enforce', 'audit', 'warn'];

export default function ServerView() {
  const v = useVelero();
  const s = v.server;
  const owner = flagOwner(v);
  const addon = k4allAddonUrl('backup');
  const ns = v.namespaces.items.find(n => n.metadata.name === v.ns);
  const psa = PSA.map(m => [m, ns?.metadata.labels?.[`pod-security.kubernetes.io/${m}`]] as const).filter(([, x]) => x);
  return (
    <Page
      title="Server"
      subtitle={`Velero's server in ${v.ns}: its version, plugins and flags. The flags are ${flagOwnerWords(owner)}; Cellar shows them and does not change them.`}
      actions={<DetailsSwitch />}
    >
      {!s.found && (
        <Notice tone="err" title="No Velero server Deployment found">
          Cellar reads Velero&apos;s namespace {v.ns}, but no Deployment there runs velero/velero.
        </Notice>
      )}
      {s.found && !hooksPolicyNamesAccount(s.account) && (
        <Notice tone="warn" title={`Velero runs as ${s.account}: its scheduled backups with hooks need a grant`}>
          With Cellar&apos;s roles installed (cellar-cluster.yaml), the policy cellar-backup-hooks lets Velero create a schedule&apos;s backups with hooks only as velero-server
          or velero. Unless {s.account} is a cluster administrator, a schedule with hooks makes no backups, and Velero&apos;s log has the refusal. Grant {s.account} create on
          backuphooks.cellar.magesgate.com in {v.ns}: the Role and RoleBinding cellar-velero-hooks, commented at the end of Cellar&apos;s distribution/rbac.yaml.
        </Notice>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
        <Panel title="Velero">
          <KV
            labelWidth={200}
            rows={[
              ['Version', s.version ? `${s.version} (image tag)` : '—'],
              ['Image', s.image ? <Mono key="i">{s.image}</Mono> : '—'],
              ['Service account', s.account ? <Mono key="sa">{s.account}</Mono> : '—'],
              ['Server', s.found ? <StateLabel key="r" tone={s.available ? 'ok' : 'err'}>{s.available ? `Running, ${s.ready} of ${s.replicas} ready` : `Not ready (${s.ready} of ${s.replicas})`}</StateLabel> : '—'],
              ['Node agents', v.nodeAgents.present ? <StateLabel key="n" tone={v.nodeAgents.ready === v.nodeAgents.desired && v.nodeAgents.desired > 0 ? 'ok' : 'warn'}>{`${v.nodeAgents.ready} of ${v.nodeAgents.desired} ready`}</StateLabel> : 'Not installed: no snapshot copies, no file copies'],
              ['Features', s.features.length ? s.features.join(', ') : 'none'],
              ['CSI snapshots', s.csiEnabled ? 'On (EnableCSI)' : 'Off: Velero takes no CSI snapshots without EnableCSI'],
              ['Uploader', s.defaults.uploaderType],
              ['Installed by', owner.by === 'k4all' ? 'k4all (its Velero release)' : owner.by === 'helm' ? `Helm release ${owner.release}` : 'velero install, or a manifest'],
              owner.by === 'k4all' && addon ? ['Settings of k4all', <RLink key="a" to={addon}>Backup addon: node agent, default volume method, default retention</RLink>] : null,
              psa.length ? ['Pod Security', psa.map(([m, x]) => `${m} ${x}`).join(', ')] : ['Pod Security', 'no labels on the namespace (the cluster default applies); the node agent and data movers need privileged on SELinux nodes'],
            ]}
          />
        </Panel>
        <AskServer />
      </Box>
      <Plugins />
      <Flags title="Server flags" rows={flagRows(s.flags, SERVER_FLAGS)} owner={flagOwnerWords(owner)} k4all={owner.by === 'k4all'} />
      {v.nodeAgents.present && <Flags title="Node agent flags" rows={flagRows(v.nodeAgents.flags, NODE_AGENT_FLAGS)} owner={flagOwnerWords(owner)} k4all={owner.by === 'k4all'} />}
      <NamedConfigMaps />
      <ServerLog />
    </Page>
  );
}

/* ------------------------------------------------------------- plugins */

function Plugins() {
  const t = useTokens();
  const v = useVelero();
  const plugins = v.server.plugins;
  return (
    <Panel title="Plugins" dense>
      {plugins.length ? (
        <DataTable
          label="Plugins"
          rows={plugins}
          rowKey={p => p.image}
          columns={[
            { id: 'name', header: 'Plugin', sort: p => p.name, cell: p => p.name },
            { id: 'image', header: 'Image', sort: p => p.image, cell: p => <Mono>{p.image}</Mono>, width: 520 },
            {
              id: 'what',
              header: 'For',
              cell: p =>
                /plugin-for-aws/.test(p.name)
                  ? 'S3 storage locations (AWS, Ceph RGW, MinIO)'
                  : kubevirtPluginLoaded([p])
                  ? 'Virtual machines: backs up a VM with its disks and running instance'
                  : /plugin-for-(gcp|microsoft-azure)/.test(p.name)
                  ? 'Cloud storage and snapshots'
                  : '',
            },
          ]}
        />
      ) : (
        <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>No plugin initContainer: only Velero&apos;s built-in plugins (CSI snapshots). Storage locations need an object store plugin.</Box>
      )}
      <Footnote>Plugins come as initContainers of the Velero Deployment that copy themselves into its plugin directory. Ask the server (above) for the kinds each one registers.</Footnote>
    </Panel>
  );
}

function AskServer() {
  const t = useTokens();
  const v = useVelero();
  const [ssr, setSsr] = React.useState<Obj | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [waiting, setWaiting] = React.useState(false);
  const poll = React.useCallback(
    async (name: string) => {
      setWaiting(true);
      setError(null);
      try {
        for (let i = 0; i < 20; i++) {
          const o = await kget<Obj>(`/apis/velero.io/v1/namespaces/${v.ns}/serverstatusrequests/${name}`);
          setSsr(o);
          if (o.status?.phase === 'Processed') break;
          await new Promise(r => setTimeout(r, 1500));
        }
      } catch (e) {
        setError(errorText(e));
      } finally {
        setWaiting(false);
      }
    },
    [v.ns]
  );
  const ask = () =>
    previewChange({
      title: 'Ask the Velero server for its version and plugins',
      op: 'create',
      after: { apiVersion: 'velero.io/v1', kind: 'ServerStatusRequest', metadata: { generateName: 'cellar-', namespace: v.ns } as Obj['metadata'], spec: {} },
      action: 'Ask the server',
      consequences: ['Velero answers in the request’s status within seconds, and deletes the request after a few minutes.'],
      onDone: created => created?.metadata?.name && poll(created.metadata.name),
    });
  const kinds = new Map<string, string[]>();
  for (const p of (ssr?.status?.plugins ?? []) as { name: string; kind: string }[]) if (!(kinds.get(p.kind) ?? []).includes(p.name)) kinds.set(p.kind, [...(kinds.get(p.kind) ?? []), p.name]);
  return (
    <Panel
      title="Ask the server"
      actions={
        <Action icon="mdi:send-outline" onClick={ask} reason={v.permissions.serverStatus === false ? 'Your role cannot ask the server (cellar-operator)' : null}>
          Ask the server
        </Action>
      }
    >
      {!ssr && !waiting && !error && (
        <Box sx={{ fontSize: t.type.body, color: t.muted, maxWidth: '70ch' }}>
          A ServerStatusRequest makes the server say its own version and every plugin it loaded, with the kinds of objects each handles. The image tag can lie when an image is
          retagged; this cannot.
        </Box>
      )}
      {waiting && !ssr?.status?.phase && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', fontSize: t.type.body }}>
          <CircularProgress size={14} /> Waiting for the server
        </Box>
      )}
      {error && <Notice tone="err" title="The request failed">{error}</Notice>}
      {ssr?.status?.phase === 'Processed' && (
        <KV
          labelWidth={200}
          rows={[
            ['Server version', ssr.status.serverVersion ?? '—'],
            ['Asked', ssr.status.processedTimestamp ? `${dateTime(Date.parse(ssr.status.processedTimestamp), Date.now())} (${relative(Date.parse(ssr.status.processedTimestamp), Date.now())})` : '—'],
            ...[...kinds.entries()].sort().map(([k, names]) => [k, <Box key={k} component="span" sx={{ fontFamily: t.font.mono, fontSize: t.type.small }}>{names.join(', ')}</Box>] as [string, React.ReactNode]),
          ]}
        />
      )}
      {ssr && ssr.status?.phase !== 'Processed' && !waiting && <Notice tone="warn" title="No answer yet">The server has not processed the request: is it running?</Notice>}
    </Panel>
  );
}

/* --------------------------------------------------------------- flags */

function Flags({ title, rows, owner, k4all }: { title: string; rows: FlagRow[]; owner: string; k4all: boolean }) {
  const t = useTokens();
  const [settings] = useSettings();
  const addon = k4allAddonUrl('backup');
  const [all, setAll] = React.useState(false);
  const shown = all ? rows : rows.filter(r => r.set || r.def?.kind === 'configmap' || ['default-backup-ttl', 'default-snapshot-move-data', 'default-volumes-to-fs-backup', 'features', 'uploader-type'].includes(r.flag));
  const cols: Column<FlagRow>[] = [
    {
      id: 'what',
      header: 'Setting',
      sort: r => r.def?.words ?? r.flag,
      cell: r => (
        <Box sx={{ whiteSpace: 'normal', minWidth: 220 }}>
          {r.def?.words ?? <Mono>--{r.flag}</Mono>}
          {r.def?.deprecated && <Box component="span" sx={{ color: t.muted }}> (deprecated)</Box>}
          {settings.details && r.def && (
            <Box sx={{ fontSize: t.type.small, color: t.muted }}>
              <Mono>--{r.flag}</Mono>
            </Box>
          )}
        </Box>
      ),
      width: 460,
    },
    { id: 'value', header: 'Value', sort: r => r.shown, cell: r => <Box component="span" sx={{ whiteSpace: 'normal', color: r.set ? undefined : t.muted, overflowWrap: 'anywhere' }}>{r.shown}</Box>, width: 360 },
    {
      id: 'who',
      header: 'Set by',
      cell: r =>
        k4all && r.def?.k4all && addon ? (
          <RLink to={addon}>the k4all addon ({r.def.k4all})</RLink>
        ) : (
          <Box component="span" sx={{ color: t.muted }}>{r.set ? owner.replace(/^set by /, '') : 'nobody: Velero’s default'}</Box>
        ),
      minWidth: 900,
    },
  ];
  return (
    <Panel
      title={title}
      dense
      actions={
        <Action variant="text" onClick={() => setAll(!all)}>
          {all ? 'Show what matters' : `Show every flag (${rows.length})`}
        </Action>
      }
    >
      <DataTable label={title} rows={shown} columns={cols} rowKey={r => r.flag} />
    </Panel>
  );
}

/* ------------------------------------------------- ConfigMaps the flags name */

function NamedConfigMaps() {
  const t = useTokens();
  const v = useVelero();
  const cms = readItems(v.configMaps);
  const c = v.server.configMaps;
  const rows: { flag: string; name?: string; what: string; to?: string; fatal: boolean }[] = [
    { flag: 'global-backup-volume-policies-configmap', name: c.globalVolumePolicies, what: 'Global volume policies', to: c.globalVolumePolicies ? hrefFor('volumes', 'policies', c.globalVolumePolicies) : hrefFor('volumes'), fatal: true },
    { flag: 'repo-maintenance-job-configmap', name: c.repoMaintenance, what: 'Maintenance settings', to: hrefFor('repositories', 'maintenance'), fatal: true },
    { flag: 'backup-repository-configmap', name: c.backupRepository, what: 'Repository settings', to: hrefFor('repositories', 'settings'), fatal: true },
    { flag: 'node-agent-configmap', name: v.nodeAgents.configMap, what: 'Node agent settings', to: hrefFor('movement', 'settings'), fatal: true },
    { flag: 'default-resource-modifier-configmap', name: c.defaultResourceModifier, what: 'Default resource modifiers (restores)', to: hrefFor('restores'), fatal: false },
  ];
  const keys = (flag: string) => CONFIGMAP_KEYS.filter(k => k.configMap.includes(flag)).length;
  return (
    <Panel title="ConfigMaps the flags name" dense>
      <DataTable
        label="ConfigMaps the flags name"
        rows={rows}
        rowKey={r => r.flag}
        columns={[
          { id: 'what', header: 'Settings', cell: r => (r.to ? <RLink to={r.to}>{r.what}</RLink> : r.what) },
          { id: 'name', header: 'ConfigMap', cell: r => (r.name ? <Mono>{r.name}</Mono> : <Box component="span" sx={{ color: t.muted }}>none named</Box>) },
          {
            id: 'state',
            header: 'State',
            cell: r =>
              !r.name ? (
                <StateLabel tone="idle">Velero&apos;s defaults</StateLabel>
              ) : !cms ? (
                <StateLabel tone="idle" title={v.configMaps.forbidden ? `Your role cannot read ConfigMaps here: ask for ${CONFIGMAPS_ROLE}` : undefined}>
                  {v.configMaps.forbidden ? 'Cannot read (your role)' : '—'}
                </StateLabel>
              ) : cms.some(x => x.metadata.name === r.name) ? (
                <StateLabel tone="ok">Exists</StateLabel>
              ) : (
                <StateLabel tone={r.fatal ? 'err' : 'warn'}>{r.fatal ? 'Missing: Velero does not start' : 'Missing: Velero warns and goes on'}</StateLabel>
              ),
          },
          { id: 'flag', header: 'Flag', cell: r => <Mono muted>--{r.flag}</Mono>, minWidth: 1000 },
          { id: 'keys', header: 'Keys Cellar edits', cell: r => keys(r.flag) || '—', minWidth: 1200 },
        ]}
      />
      <Footnote>Velero refuses to start when a ConfigMap one of these flags names is missing or unreadable (the resource modifier only warns), so Cellar edits them and never deletes them.</Footnote>
    </Panel>
  );
}

/* ----------------------------------------------------------------- log */

function ServerLog() {
  const t = useTokens();
  const v = useVelero();
  const [text, setText] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const pod = await serverPod(v.ns);
      if (!pod) throw new Error(`No running Velero server pod in ${v.ns}.`);
      setText(await ktext(`/api/v1/namespaces/${v.ns}/pods/${pod.metadata.name}/log`, { container: 'velero', tailLines: '3000' }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="Server log"
      dense
      actions={
        <Action icon="mdi:refresh" onClick={load} reason={v.permissions.readServerLog === false ? 'Your role cannot read the server log (cellar-admin)' : busy ? 'Reading' : null}>
          {text === null ? 'Read the log' : 'Read again'}
        </Action>
      }
    >
      {error && (
        <Box sx={{ p: 2 }}>
          <Notice tone="err" title="Cannot read the log">{error}</Notice>
        </Box>
      )}
      {text === null && !error ? (
        <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>The last 3000 lines of the server container, read when you ask.</Box>
      ) : text !== null ? (
        <LogViewer text={text} fileName={`velero-server-${new Date().toISOString().slice(0, 19)}.log`} />
      ) : null}
    </Panel>
  );
}
