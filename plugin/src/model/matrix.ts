/*
 * The method matrix of the Volumes screen (DESIGN.md §5): every
 * StorageClass by Snapshot and copy, Snapshot only and File copy, each
 * cell ready or why not, with the fix where Cellar can make it; and per
 * CSI driver, its VolumeSnapshotClasses and which one Velero takes
 * (pkg/util/csi/volume_snapshot.go GetVolumeSnapshotClassForStorageClass:
 * the first of the driver labelled velero.io/csi-volumesnapshot-class in
 * the API server's order, which is by name; else the first with the
 * is-default-class annotation; else the only one).
 *
 * Honest notes per storage, the facts of research.md §5 and §6:
 * TopoLVM snapshots are thin volumes in the same volume group on the same
 * node; Ceph RBD snapshots live in the same pool; csi-driver-nfs
 * snapshots are full tar copies on the server.
 */

import { isBucketClass } from './locationSpec';
import { ANNOTATIONS,LABELS, Obj } from './types';
import { Method } from './volumes';

export type CellState = 'ready' | 'fix' | 'no';

export interface Cell {
  method: Exclude<Method, 'skip'>;
  state: CellState;
  /** One line: "Ready: class topolvm-snap (marked for Velero)" or why not. */
  words: string;
  /** What to do; `mark` when Cellar can do it (mark a class for Velero). */
  fix?: string;
  mark?: { driver: string; className: string };
}

export interface ClassRow {
  sc: Obj;
  name: string;
  provisioner: string;
  /** The CSI driver (a CSIDriver object of the provisioner's name exists), else undefined. */
  driver?: string;
  isDefault: boolean;
  /** PVs of this class are hostPath (local-path provisioners): file copy skips them. */
  hostPath: boolean;
  /** PVCs of this class in the cluster. */
  volumes: number;
  cells: Cell[];
  /** Plain notes about the storage (where snapshots live). */
  notes: string[];
}

export interface DriverClasses {
  driver: string;
  classes: Obj[];
  /** The class Velero takes when nothing names one (the volume's or backup's annotation, a policy). */
  chosen?: string;
  why: string;
  /** Classes carrying the Velero label: more than one means the first by name wins. */
  marked: string[];
}

export interface MatrixWorld {
  storageClasses: Obj[];
  snapshotClasses: Obj[];
  csiDrivers: Obj[];
  pvs: Obj[];
  pvcs: Obj[];
  snapshotApi: boolean;
  csiFeature: boolean;
  nodeAgents: boolean;
}

const byName = (a: Obj, b: Obj) => a.metadata.name.localeCompare(b.metadata.name);

/** A driver's snapshot classes and the one Velero takes by default. */
export function driverClasses(driver: string, snapshotClasses: Obj[]): DriverClasses {
  const classes = snapshotClasses.filter(c => c.driver === driver).sort(byName);
  const marked = classes.filter(c => c.metadata.labels && LABELS.snapshotClass in c.metadata.labels).map(c => c.metadata.name);
  if (marked.length) return { driver, classes, chosen: marked[0], why: marked.length > 1 ? `marked for Velero, and first by name of the ${marked.length} marked` : 'marked for Velero', marked };
  const def = classes.find(c => c.metadata.annotations && ANNOTATIONS.defaultSnapshotClass in c.metadata.annotations);
  if (def) return { driver, classes, chosen: def.metadata.name, why: "the driver's default class (annotation)", marked };
  if (classes.length === 1) return { driver, classes, chosen: classes[0].metadata.name, why: 'the only class of the driver', marked };
  return { driver, classes, why: classes.length ? `${classes.length} classes and none marked for Velero: snapshots fail` : 'no snapshot class for this driver', marked };
}

const HOSTPATH_PROVISIONERS = ['rancher.io/local-path', 'kubernetes.io/host-path', 'microk8s.io/hostpath', 'k8s.io/minikube-hostpath'];

/** Notes about where a driver keeps snapshots (plain words). */
export function storageNotes(provisioner: string): string[] {
  if (/^topolvm\.(io|cybozu\.com)$/.test(provisioner))
    return [
      'TopoLVM snapshots are thin volumes in the same volume group, on the same node: a restore from a snapshot lands on that node, and the snapshot is lost with the node or its disks.',
      'Snapshot and copy moves the data out of the node: the data mover pod runs on the volume’s node.',
    ];
  if (/rbd\.csi\.ceph\.com$/.test(provisioner))
    return [
      'Ceph RBD snapshots stay in the same Ceph pool: fast, and lost with the Ceph cluster.',
      'With Snapshot and copy, a read-only backup volume avoids a full clone of the snapshot (node agent settings: backupPVC readOnly, with spcNoRelabeling on SELinux).',
      'Velero 1.19.0 cannot copy Ceph RBD block volumes incrementally (velero-block reads every allocated block).',
    ];
  if (/cephfs\.csi\.ceph\.com$/.test(provisioner)) return ['CephFS snapshots stay in the same Ceph file system: lost with the Ceph cluster.'];
  if (provisioner === 'nfs.csi.k8s.io')
    return ['csi-driver-nfs snapshots are full tar copies of the volume on the NFS server: slow, as large as the data, and on the same server. File copy is often the better method.'];
  if (provisioner === 'hostpath.csi.k8s.io') return ['csi-driver-host-path is a test driver: its snapshots are tar copies on the node.'];
  if (HOSTPATH_PROVISIONERS.includes(provisioner)) return ['Its volumes are host paths: Velero cannot snapshot them, and file copy skips them.'];
  if (provisioner === 'kubernetes.io/no-provisioner') return ['Static local volumes: no snapshots; file copy works while a pod mounts them.'];
  return [];
}

/** The matrix rows, one per StorageClass (sorted: default first, then by name). Rook's bucket classes make buckets, not volumes: left out. */
export function buildMatrix(w: MatrixWorld): ClassRow[] {
  const drivers = new Set(w.csiDrivers.map(d => d.metadata.name));
  return w.storageClasses
    .filter(sc => !isBucketClass(sc))
    .sort((a, b) => Number(isDefaultClass(b)) - Number(isDefaultClass(a)) || byName(a, b))
    .map(sc => {
      const name = sc.metadata.name;
      const provisioner: string = sc.provisioner ?? '';
      const driver = drivers.has(provisioner) ? provisioner : undefined;
      const pvsOf = w.pvs.filter(p => p.spec?.storageClassName === name);
      const hostPath = pvsOf.some(p => p.spec?.hostPath) || HOSTPATH_PROVISIONERS.includes(provisioner);
      const volumes = w.pvcs.filter(p => p.spec?.storageClassName === name).length;
      const dc = driver ? driverClasses(driver, w.snapshotClasses) : null;
      const snapCell = (method: 'snapshot' | 'snapshot-and-copy'): Cell => {
        if (!driver)
          return {
            method,
            state: 'no',
            words: provisioner ? `Not a CSI driver (${provisioner}): Velero cannot snapshot it` : 'No provisioner: Velero cannot snapshot it',
            fix: 'Use File copy for these volumes',
          };
        if (!w.snapshotApi) return { method, state: 'no', words: 'The cluster has no snapshot API (VolumeSnapshot CRDs and a snapshot controller)', fix: 'Install the snapshot controller' };
        if (!w.csiFeature) return { method, state: 'no', words: 'Velero runs without the EnableCSI feature', fix: 'Add EnableCSI to the server features (whoever installed Velero)' };
        if (!dc?.chosen) {
          const only = dc?.classes.length ? dc.classes[0].metadata.name : undefined;
          return {
            method,
            state: dc?.classes.length ? 'fix' : 'no',
            words: dc?.why ?? 'No snapshot class',
            fix: dc?.classes.length ? `Mark ${only} for Velero` : `Create a VolumeSnapshotClass for ${driver}`,
            ...(only ? { mark: { driver, className: only } } : {}),
          };
        }
        if (method === 'snapshot-and-copy' && !w.nodeAgents)
          return { method, state: 'no', words: `Class ${dc.chosen}, but no node agent runs to copy the snapshot out`, fix: 'Turn on the node agent (whoever installed Velero)' };
        return { method, state: 'ready', words: `Class ${dc.chosen} (${dc.why})` };
      };
      const fileCell: Cell = !w.nodeAgents
        ? { method: 'file-copy', state: 'no', words: 'No node agent runs', fix: 'Turn on the node agent (whoever installed Velero)' }
        : hostPath
        ? { method: 'file-copy', state: 'no', words: 'Host path volumes: Velero skips them in a file copy (the backup completes with a warning)', fix: 'Use a CSI StorageClass' }
        : { method: 'file-copy', state: 'ready', words: 'While a running pod mounts the volume; Filesystem volumes only' };
      return {
        sc,
        name,
        provisioner,
        driver,
        isDefault: isDefaultClass(sc),
        hostPath,
        volumes,
        cells: [snapCell('snapshot-and-copy'), snapCell('snapshot'), fileCell],
        notes: storageNotes(provisioner),
      };
    });
}

export function isDefaultClass(sc: Obj): boolean {
  const a = sc.metadata.annotations ?? {};
  return a['storageclass.kubernetes.io/is-default-class'] === 'true' || a['storageclass.beta.kubernetes.io/is-default-class'] === 'true';
}

/** The VolumeSnapshotClass with the Velero label added (value "true") or removed. */
export function withVeleroMark(vsc: Obj, on: boolean): Obj {
  const labels = { ...(vsc.metadata.labels ?? {}) };
  if (on) labels[LABELS.snapshotClass] = labels[LABELS.snapshotClass] ?? 'true';
  else delete labels[LABELS.snapshotClass];
  const metadata = { ...vsc.metadata, labels };
  if (!Object.keys(labels).length) delete (metadata as any).labels;
  return { ...vsc, metadata };
}

/** The verdict of the band: how many classes can be snapshotted and copied out. */
export function matrixVerdict(rows: ClassRow[]): { sentence: string; tone: 'ok' | 'warn' | 'err' | 'idle' } {
  if (!rows.length) return { sentence: 'No StorageClass in this cluster.', tone: 'idle' };
  const used = rows.filter(r => r.volumes > 0);
  const scope = used.length ? used : rows;
  const copyOut = scope.filter(r => r.cells[0].state === 'ready' || r.cells[2].state === 'ready');
  const fixable = scope.filter(r => r.cells.some(c => c.mark));
  const what = used.length ? 'StorageClasses in use' : 'StorageClasses';
  if (copyOut.length === scope.length)
    return { sentence: `Every one of the ${scope.length} ${what} can be copied out of the cluster.`, tone: fixable.length ? 'warn' : 'ok' };
  const n = scope.length - copyOut.length;
  return {
    sentence: `${copyOut.length} of ${scope.length} ${what} can be copied out of the cluster; ${n === 1 ? 'one cannot' : `${n} cannot`}.`,
    tone: fixable.length ? 'warn' : 'err',
  };
}
