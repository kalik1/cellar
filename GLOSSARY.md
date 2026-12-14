# Cellar

Cellar is a backup console for Velero, run as a Headlamp plugin: it shows
what is protected and whether it can be brought back, and manages Velero's
objects.

## Language

**Recovery point**:
A backup that can be restored from: Completed, or PartiallyFailed.
_Avoid_: snapshot (alone), restore point

**Backup**:
Velero's copy of what you chose (namespaces, apps by label, the whole cluster) at one moment, kept in a storage location until it expires.

**Schedule**:
A rule that makes backups at the times a cron expression names, each kept for its TTL. In the UI also a protection plan.
_Avoid_: job, policy (a volume policy is something else)

**Missed run**:
A time a schedule's cron named, after the schedule existed and within what it keeps, with no backup from it: the server was down or busy, or the backup was deleted since.

**Storage location**:
The bucket and prefix where Velero keeps backups (a BackupStorageLocation). Inside this cluster or outside it.
_Avoid_: BSL (in text for people), target

**Inside this cluster**:
A storage location whose endpoint this cluster serves (a Service, a node, an Ingress of it). It protects from mistakes, not from losing the cluster.

**Snapshot and copy**:
A CSI snapshot of a volume, then the node agent copies it to the storage location (Velero's CSI snapshot data movement).

**Snapshot only**:
A CSI snapshot kept in the storage system: fast, and lost with the storage or the cluster.

**File copy**:
The node agent copies a volume's files from the pod that mounts it (Velero's file system backup).
_Avoid_: Restic (removed in Velero 1.19), FSB (in text for people)

**Node agent**:
Velero's DaemonSet that copies volume data out (snapshot and copy, file copy) and back.
