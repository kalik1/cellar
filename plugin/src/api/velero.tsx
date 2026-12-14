/*
 * useVelero(): everything the views read, from one provider.
 *
 * - Install: whether Velero's API group is served (discovery), and where
 *   its server runs. The namespace is found, never assumed: the Deployment
 *   that runs velero/velero (label component=velero, as the Helm chart and
 *   `velero install` set it), else the namespace of the storage locations,
 *   else the one set in Cellar's settings. Several servers: the first, and
 *   a picker in the top bar.
 * - Lists: every Velero kind of v1.19.0 in that namespace, plus what the
 *   screens draw around them (namespaces, volumes, classes, CSI drivers,
 *   nodes, Services and Ingresses for "inside this cluster", ConfigMaps
 *   Velero reads, virtual machines with KubeVirt). Backups and Restores are
 *   watched (the user waits for them: Headlamp watches a list only without
 *   refetchInterval); the rest are polled, so Cellar opens two WebSockets.
 *   A 404 means the kind is not served (`missing`), a 403 that the role
 *   may not list it (`forbidden`): views say which.
 * - Writes need no refresh: every write is laid over its list at once and
 *   that list is read again (src/api/fresh.ts). refresh() reads every list
 *   again and looks for Velero's server anew (the top bar's button).
 * - Capabilities: data movement kinds, the snapshot API, KubeVirt, k4all.
 * - Server: version, flags, plugins and node agents, read from the
 *   Deployment and DaemonSet (no ServerStatusRequest, which is a create).
 * - Permissions: what the current user may do (SelfSubjectAccessReviews),
 *   so controls are disabled with the reason instead of failing.
 *
 * The feed table (FEEDS) is the one place a list is added.
 */

import { K8s } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { isVeleroServer,NodeAgents, nodeAgents, ServerInfo, serverInfo } from '../model/server';
import { Lookup } from '../model/tasks';
import {
  Backup as BackupT,
  BackupRepository as BackupRepositoryT,
  BackupStorageLocation as BslT,
  DataDownload as DataDownloadT,
  DataUpload as DataUploadT,
  DeleteBackupRequest as DbrT,
  Obj,
  PodVolumeBackup as PvbT,
  PodVolumeRestore as PvrT,
  Restore as RestoreT,
  Schedule as ScheduleT,
  VolumeSnapshotLocation as VslT,
} from '../model/types';
import { useClusterNamespace } from '../shell/settings';
import { currentCluster, kget } from './client';
import { apiGroupServed, useApiGroupServed } from './discovery';
import { freshen, refetchAll, refetchKey, useFreshVersion } from './fresh';
import { useK4all } from './k4all';
import { KeyedLists, listsFor, reportList } from './keyedLists';
import { lookupFrom } from './lookup';
import { useCanState } from './permissions';
import { pickNamespace } from './pickNamespace';
import {
  Backup,
  BackupRepository,
  BackupStorageLocation,
  ConfigMap,
  CSIDriver,
  DataDownload,
  DataUpload,
  DeleteBackupRequest,
  Ingress,
  PodVolumeBackup,
  PodVolumeRestore,
  Restore,
  Schedule,
  VirtualMachine,
  VolumeSnapshotClass,
  VolumeSnapshotContent,
  VolumeSnapshotLocation,
} from './resources';

/* ------------------------------------------------------------------ types */

export interface ListState<T extends Obj = Obj> {
  items: T[];
  error: any;
  loaded: boolean;
  /** The kind is not served on this cluster (CRD missing). */
  missing: boolean;
  /** The user may not list it. */
  forbidden: boolean;
}

/** A list's items once it answered without an error; null while loading, when denied, or after an error (which is not "none"). */
export function readItems<T extends Obj>(l: ListState<T>): T[] | null {
  return l.loaded && !l.error ? l.items : null;
}

export type InstallState =
  | { status: 'checking' }
  /** velero.io is not served: Velero is not installed. */
  | { status: 'notInstalled' }
  /** Discovery or the search could not tell (an error, a role that cannot look). */
  | { status: 'unknown'; reason: string }
  /** The CRDs are there, but no server runs anywhere Cellar can see. */
  | { status: 'noServer'; reason: string }
  | { status: 'ready'; namespace: string; candidates: string[]; foundBy: 'deployment' | 'locations' | 'setting' };

export interface Capabilities {
  /** velero.io is served. */
  velero: boolean | null;
  /** velero.io/v2alpha1 (DataUpload, DataDownload) is served. */
  dataMover: boolean | null;
  /** snapshot.storage.k8s.io is served (VolumeSnapshotClasses). */
  snapshots: boolean | null;
  /** kubevirt.io is served (virtual machines). */
  kubevirt: boolean | null;
  /** k4all runs this cluster. */
  k4all: boolean;
}

/** What the current user may do in Velero's namespace (null while asking). */
export interface Permissions {
  createBackup: boolean | null;
  createRestore: boolean | null;
  /** Create DeleteBackupRequests: delete a backup and its data. */
  deleteBackup: boolean | null;
  /** Create DownloadRequests: logs, results and contents through the storage location. */
  download: boolean | null;
  serverStatus: boolean | null;
  manageLocations: boolean | null;
  manageSnapshotLocations: boolean | null;
  /** Create Secrets in Velero's namespace (credentials). Never read back. */
  writeSecrets: boolean | null;
  /** Get a Secret by name in Velero's namespace: a Ceph bucket claim's keys, copied into Velero's credentials (never shown). */
  readSecrets: boolean | null;
  /** Patch a Secret in Velero's namespace: replace one key of an existing credentials Secret (a merge patch, never a PUT). */
  patchSecrets: boolean | null;
  /** Create Rook's ObjectBucketClaims in Velero's namespace (a location in this cluster's Ceph object store). */
  manageBucketClaims: boolean | null;
  /** Delete Backup objects: forget the backups of a deleted location (their data stays in the bucket). */
  forgetBackups: boolean | null;
  manageSchedules: boolean | null;
  editConfigMaps: boolean | null;
  /** Patch VolumeSnapshotClasses (the Velero label). */
  markSnapshotClasses: boolean | null;
  /** Exec in the Velero server pod (its CLI). */
  exec: boolean | null;
  readServerLog: boolean | null;
  restartNodeAgents: boolean | null;
  deleteRestores: boolean | null;
  cancelTransfers: boolean | null;
  editRepositories: boolean | null;
  /**
   * Set hooks on Backups and Schedules: create on the virtual resource
   * backuphooks.cellar.magesgate.com, which the admission policy of
   * distribution/rbac.yaml checks (hooks run commands through Velero's
   * cluster-admin account). cellar-admin has it, cellar-operator not.
   */
  useHooks: boolean | null;
}

export interface Lists {
  backups: ListState<BackupT>;
  restores: ListState<RestoreT>;
  schedules: ListState<ScheduleT>;
  locations: ListState<BslT>;
  snapshotLocations: ListState<VslT>;
  deleteRequests: ListState<DbrT>;
  podVolumeBackups: ListState<PvbT>;
  podVolumeRestores: ListState<PvrT>;
  repositories: ListState<BackupRepositoryT>;
  dataUploads: ListState<DataUploadT>;
  dataDownloads: ListState<DataDownloadT>;
  /** Deployments, DaemonSets and node-agent pods of Velero's namespace. */
  deployments: ListState;
  daemonSets: ListState;
  nodeAgentPods: ListState;
  /** ConfigMaps of Velero's namespace (policies, modifiers, node agent and repository settings). */
  configMaps: ListState;
  namespaces: ListState;
  pvcs: ListState;
  pvs: ListState;
  storageClasses: ListState;
  snapshotClasses: ListState;
  snapshotContents: ListState;
  csiDrivers: ListState;
  nodes: ListState;
  services: ListState;
  ingresses: ListState;
  /** KubeVirt VirtualMachines (only when kubevirt.io is served). */
  vms: ListState;
}

export interface VeleroData extends Lists {
  cluster: string;
  install: InstallState;
  /** Velero's namespace; '' until found. */
  ns: string;
  capabilities: Capabilities;
  server: ServerInfo;
  nodeAgents: NodeAgents;
  /** The default storage location (spec.default), if any. */
  defaultLocation: BslT | null;
  permissions: Permissions;
  /** The live object of a kind ("Backup", "DataUpload"…): undefined while that list is not loaded, null when absent. */
  get: Lookup;
  refresh: () => void;
}

/* ------------------------------------------------------------------ feeds */

type Scope = 'ns' | 'cluster';

interface FeedDef {
  name: keyof Lists;
  /** Kubernetes kind, for get(). */
  kind: string;
  cls: () => any;
  scope: Scope;
  /** Poll period (ms); absent = watched. */
  every?: number;
  labelSelector?: string;
  /** Mounted only when this capability is on. */
  when?: (c: Capabilities) => boolean;
}

const R = () => K8s.ResourceClasses as any;

/** Every list Cellar keeps, and how (watched or polled, where). */
export const FEEDS: FeedDef[] = [
  { name: 'backups', kind: 'Backup', cls: () => Backup, scope: 'ns' },
  { name: 'restores', kind: 'Restore', cls: () => Restore, scope: 'ns' },
  { name: 'schedules', kind: 'Schedule', cls: () => Schedule, scope: 'ns', every: 15_000 },
  { name: 'locations', kind: 'BackupStorageLocation', cls: () => BackupStorageLocation, scope: 'ns', every: 15_000 },
  { name: 'snapshotLocations', kind: 'VolumeSnapshotLocation', cls: () => VolumeSnapshotLocation, scope: 'ns', every: 60_000 },
  { name: 'deleteRequests', kind: 'DeleteBackupRequest', cls: () => DeleteBackupRequest, scope: 'ns', every: 10_000 },
  { name: 'podVolumeBackups', kind: 'PodVolumeBackup', cls: () => PodVolumeBackup, scope: 'ns', every: 10_000 },
  { name: 'podVolumeRestores', kind: 'PodVolumeRestore', cls: () => PodVolumeRestore, scope: 'ns', every: 10_000 },
  { name: 'repositories', kind: 'BackupRepository', cls: () => BackupRepository, scope: 'ns', every: 60_000 },
  { name: 'dataUploads', kind: 'DataUpload', cls: () => DataUpload, scope: 'ns', every: 10_000, when: c => c.dataMover !== false },
  { name: 'dataDownloads', kind: 'DataDownload', cls: () => DataDownload, scope: 'ns', every: 10_000, when: c => c.dataMover !== false },
  { name: 'deployments', kind: 'Deployment', cls: () => R().Deployment, scope: 'ns', every: 30_000 },
  { name: 'daemonSets', kind: 'DaemonSet', cls: () => R().DaemonSet, scope: 'ns', every: 30_000 },
  { name: 'nodeAgentPods', kind: 'Pod', cls: () => R().Pod, scope: 'ns', every: 30_000, labelSelector: 'name=node-agent' },
  { name: 'configMaps', kind: 'ConfigMap', cls: () => ConfigMap, scope: 'ns', every: 60_000 },
  { name: 'namespaces', kind: 'Namespace', cls: () => R().Namespace, scope: 'cluster', every: 60_000 },
  { name: 'pvcs', kind: 'PersistentVolumeClaim', cls: () => R().PersistentVolumeClaim, scope: 'cluster', every: 30_000 },
  { name: 'pvs', kind: 'PersistentVolume', cls: () => R().PersistentVolume, scope: 'cluster', every: 60_000 },
  { name: 'storageClasses', kind: 'StorageClass', cls: () => R().StorageClass, scope: 'cluster', every: 60_000 },
  { name: 'snapshotClasses', kind: 'VolumeSnapshotClass', cls: () => VolumeSnapshotClass, scope: 'cluster', every: 60_000, when: c => c.snapshots !== false },
  { name: 'snapshotContents', kind: 'VolumeSnapshotContent', cls: () => VolumeSnapshotContent, scope: 'cluster', every: 60_000, when: c => c.snapshots !== false },
  { name: 'csiDrivers', kind: 'CSIDriver', cls: () => CSIDriver, scope: 'cluster', every: 120_000 },
  { name: 'nodes', kind: 'Node', cls: () => R().Node, scope: 'cluster', every: 60_000 },
  { name: 'services', kind: 'Service', cls: () => R().Service, scope: 'cluster', every: 120_000 },
  { name: 'ingresses', kind: 'Ingress', cls: () => Ingress, scope: 'cluster', every: 120_000 },
  { name: 'vms', kind: 'VirtualMachine', cls: () => VirtualMachine, scope: 'cluster', every: 60_000, when: c => c.kubevirt === true },
];

const EMPTY_LIST: ListState<any> = { items: [], error: null, loaded: false, missing: false, forbidden: false };
const NOT_SERVED: ListState<any> = { items: [], error: null, loaded: true, missing: true, forbidden: false };

function emptyLists(): Lists {
  const out: any = {};
  for (const f of FEEDS) out[f.name] = EMPTY_LIST;
  return out as Lists;
}

const EMPTY_LISTS = emptyLists();

/* -------------------------------------------------------------- live stamp */

/** When a list last answered (polled lists answer every 10-60 s), and the last error: the top bar's live stamp. */
let live: { at: number; error: string | null } = { at: 0, error: null };
const liveListeners = new Set<() => void>();

function markAnswer(error: string | null) {
  live = { at: error ? live.at : Date.now(), error };
  liveListeners.forEach(l => l());
}

export function useLiveStamp(): { at: number; error: string | null } {
  return React.useSyncExternalStore(
    l => {
      liveListeners.add(l);
      return () => liveListeners.delete(l);
    },
    () => live
  );
}

/** A Headlamp list as a ListState (for lists a single view needs, such as pods). */
export function useListState(cls: any, opts: Record<string, any>): ListState {
  const res = cls.useList(opts);
  const fetching = !!(res as any).isFetching;
  const failed = (res as any).error;
  React.useEffect(() => {
    if (fetching) return;
    const e = failed && Number(failed.status) !== 404 && Number(failed.status) !== 403 ? String(failed.message ?? 'The API server did not answer') : null;
    markAnswer(e);
  }, [fetching, failed]);
  const items: any[] | null = (res as any).items ?? (res as any)[0] ?? null;
  const error = (res as any).error ?? (res as any)[1] ?? null;
  // Headlamp may hand back a new array on every render: key on what changed.
  const sig = items ? items.map(i => `${i?.metadata?.uid}:${i?.metadata?.resourceVersion}`).join(',') : 'null';
  const errSig = error ? `${error.status}:${error.message}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const out = React.useMemo(() => (items ?? []).map((i: any) => (i?.jsonData ?? i) as Obj), [sig]);
  const loaded = items !== null || !!error;
  const missing = !!error && (error.status === 404 || /not found|could not find/i.test(String(error.message ?? '')));
  const forbidden = !!error && error.status === 403;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return React.useMemo(() => ({ items: out, error, loaded, missing, forbidden }), [out, errSig, loaded]);
}

const Feed = React.memo(function Feed({ def, ns, listKey, report }: { def: FeedDef; ns: string; listKey: string; report: (key: string, name: keyof Lists, s: ListState) => void }) {
  // A polled list is read again when Cellar writes its kind or refresh() is called (src/api/fresh.ts):
  // the counter changes the query, which Headlamp fetches at once instead of answering from its cache.
  useFreshVersion();
  const again = def.every ? refetchKey(def.kind) : '';
  const opts: Record<string, any> = {};
  if (def.scope === 'ns') opts.namespace = ns;
  if (def.every) opts.refetchInterval = def.every;
  if (def.labelSelector) opts.labelSelector = def.labelSelector;
  if (again) opts.cellarRead = again;
  const st = useListState(def.cls(), opts);
  React.useEffect(() => report(listKey, def.name, st), [listKey, def.name, st, report]);
  return null;
});

/* ---------------------------------------------------------------- install */

const isForbidden = (e: any) => Number(e?.status) === 403;

/** Where Velero's server runs, as far as the user can see. `override`: the namespace chosen for this cluster. */
export async function findVelero(override: string): Promise<InstallState> {
  const served = await apiGroupServed('velero.io');
  if (served === false) return { status: 'notInstalled' };
  if (served === null) return { status: 'unknown', reason: 'Cellar could not ask the API server which APIs it serves. Check the connection and try again.' };
  const found = new Set<string>();
  let foundBy: 'deployment' | 'locations' = 'deployment';
  let denied = 0;
  try {
    const list = await kget<{ items?: Obj[] }>('/apis/apps/v1/deployments', { labelSelector: 'component=velero' });
    for (const d of list.items ?? []) if (isVeleroServer(d) && d.metadata.namespace) found.add(d.metadata.namespace);
  } catch (e) {
    if (isForbidden(e)) denied++;
  }
  if (!found.size) {
    foundBy = 'locations';
    try {
      const list = await kget<{ items?: Obj[] }>('/apis/velero.io/v1/backupstoragelocations');
      for (const l of list.items ?? []) if (l.metadata.namespace) found.add(l.metadata.namespace);
    } catch (e) {
      if (isForbidden(e)) denied++;
    }
  }
  const candidates = [...found].sort();
  const pick = pickNamespace(candidates, override, foundBy);
  if (pick) return { status: 'ready', candidates, ...pick };
  if (denied === 2)
    return {
      status: 'unknown',
      reason: "Your role cannot list Deployments or storage locations in every namespace, so Cellar cannot find Velero's server. Enter its namespace in Cellar's settings, or ask for the cellar-viewer role.",
    };
  return {
    status: 'noServer',
    reason: "Velero's custom resources are installed, but Cellar finds no Velero server: no Deployment running velero/velero, and no storage location in any namespace.",
  };
}

function useInstall(cluster: string, override: string, gen: number): InstallState {
  const [st, setSt] = React.useState<InstallState>({ status: 'checking' });
  React.useEffect(() => {
    let alive = true;
    setSt(s => (s.status === 'ready' ? s : { status: 'checking' }));
    findVelero(override).then(
      v => alive && setSt(v),
      () => alive && setSt({ status: 'unknown', reason: 'Cellar could not look for Velero. Try again.' })
    );
    return () => {
      alive = false;
    };
  }, [cluster, override, gen]);
  return st;
}

/* ------------------------------------------------------------ permissions */

function usePermissions(ns: string): Permissions {
  const a = (verb: string, group: string, resource: string, subresource?: string, cluster = false) =>
    ns ? { verb, group, resource, subresource, namespace: cluster ? undefined : ns } : null;
  return {
    createBackup: useCanState(a('create', 'velero.io', 'backups')),
    createRestore: useCanState(a('create', 'velero.io', 'restores')),
    deleteBackup: useCanState(a('create', 'velero.io', 'deletebackuprequests')),
    download: useCanState(a('create', 'velero.io', 'downloadrequests')),
    serverStatus: useCanState(a('create', 'velero.io', 'serverstatusrequests')),
    manageLocations: useCanState(a('create', 'velero.io', 'backupstoragelocations')),
    manageSnapshotLocations: useCanState(a('create', 'velero.io', 'volumesnapshotlocations')),
    writeSecrets: useCanState(a('create', '', 'secrets')),
    readSecrets: useCanState(a('get', '', 'secrets')),
    patchSecrets: useCanState(a('patch', '', 'secrets')),
    manageBucketClaims: useCanState(a('create', 'objectbucket.io', 'objectbucketclaims')),
    forgetBackups: useCanState(a('delete', 'velero.io', 'backups')),
    manageSchedules: useCanState(a('create', 'velero.io', 'schedules')),
    editConfigMaps: useCanState(a('update', '', 'configmaps')),
    markSnapshotClasses: useCanState(a('patch', 'snapshot.storage.k8s.io', 'volumesnapshotclasses', undefined, true)),
    exec: useCanState(a('create', '', 'pods', 'exec')),
    readServerLog: useCanState(a('get', '', 'pods', 'log')),
    restartNodeAgents: useCanState(a('patch', 'apps', 'daemonsets')),
    deleteRestores: useCanState(a('delete', 'velero.io', 'restores')),
    cancelTransfers: useCanState(a('patch', 'velero.io', 'datauploads')),
    editRepositories: useCanState(a('patch', 'velero.io', 'backuprepositories')),
    useHooks: useCanState(a('create', 'cellar.magesgate.com', 'backuphooks')),
  };
}

/** Every pod of the cluster, polled once a minute: mounted only by the views that need it (file copy readiness). */
export function usePods(): ListState {
  return useListState(R().Pod, { refetchInterval: 60_000 });
}

/* --------------------------------------------------------------- provider */

const Ctx = React.createContext<VeleroData | null>(null);

export function useVelero(): VeleroData {
  const v = React.useContext(Ctx);
  if (!v) throw new Error('useVelero outside VeleroProvider');
  return v;
}

/** The live object of a list by name ("ns/name" for namespaced kinds). */
function lookupIn(lists: Lists): Lookup {
  return lookupFrom(new Map(FEEDS.map(f => [f.kind, lists[f.name]])));
}

export function VeleroProvider({ children }: { children: React.ReactNode }) {
  const cluster = currentCluster();
  const [chosen] = useClusterNamespace(cluster);
  const [gen, setGen] = React.useState(0);
  const refresh = React.useCallback(() => {
    setGen(g => g + 1);
    refetchAll();
  }, []);
  const install = useInstall(cluster, chosen, gen);
  const ns = install.status === 'ready' ? install.namespace : '';
  const k4all = useK4all();
  const capabilities: Capabilities = {
    velero: install.status === 'notInstalled' ? false : install.status === 'checking' ? null : true,
    dataMover: useApiGroupServed('velero.io/v2alpha1'),
    snapshots: useApiGroupServed('snapshot.storage.k8s.io'),
    kubevirt: useApiGroupServed('kubevirt.io'),
    k4all,
  };
  const capSig = JSON.stringify(capabilities);

  // The lists of this cluster and namespace only (src/api/keyedLists.ts): switching either starts empty, never stuck loading.
  const listKey = `${cluster}|${ns}`;
  const keyRef = React.useRef(listKey);
  keyRef.current = listKey;
  const [keyed, setKeyed] = React.useState<KeyedLists>(() => ({ key: listKey, lists: EMPTY_LISTS }));
  const report = React.useCallback((key: string, name: keyof Lists, s: ListState) => setKeyed(prev => reportList(prev, key, keyRef.current, name, s, EMPTY_LISTS)), []);
  const lists = listsFor(keyed, listKey, EMPTY_LISTS);

  const permissions = usePermissions(ns);
  const permSig = JSON.stringify(permissions);

  // Objects Cellar just wrote, laid over the lists until they hold them (src/api/fresh.ts).
  const fresh = useFreshVersion();
  const value = React.useMemo<VeleroData>(() => {
    const live: Lists = { ...lists };
    for (const f of FEEDS) if (f.when && !f.when(capabilities) && capabilities.velero !== null) live[f.name] = NOT_SERVED;
    const merged: Lists = { ...live };
    for (const f of FEEDS) {
      const l = merged[f.name];
      const items = l.loaded ? freshen(f.kind, l.items, Date.now(), f.scope === 'ns' ? ns : undefined) : l.items;
      if (items !== l.items) merged[f.name] = { ...l, items } as any;
    }
    const deployment = merged.deployments.items.find(isVeleroServer) ?? null;
    const nodeAgentDs = merged.daemonSets.items.find(d => d.metadata.name === 'node-agent') ?? null;
    const locations = merged.locations.items as BslT[];
    return {
      ...merged,
      cluster,
      install,
      ns,
      capabilities,
      server: serverInfo(deployment),
      nodeAgents: nodeAgents(nodeAgentDs),
      defaultLocation: locations.find(l => l.spec?.default) ?? null,
      permissions,
      // Tasks wait for the cluster's answer, never for Cellar's own writes: get reads the lists as polled.
      get: lookupIn(live),
      refresh,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists, cluster, install, ns, capSig, permSig, refresh, fresh]);

  return (
    <>
      {ns &&
        FEEDS.filter(f => !f.when || f.when(capabilities)).map(f => (
          <Feed key={`${listKey}|${f.name}`} def={f} ns={ns} listKey={listKey} report={report} />
        ))}
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
    </>
  );
}
