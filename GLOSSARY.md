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

**Protection plan**:
One or two schedules made together from a preset (fast local + nightly off-site, nightly off-site, weekly), labelled `cellar.magesgate.com/plan`, paused, resumed and deleted as one.
_Avoid_: backup policy

**Restore**:
Velero bringing a backup's objects and volumes back into the cluster, where they were or into other namespaces (the mapping). Completed means the objects are there; a volume from a snapshot is filled when a pod first mounts its claim.

**Waiting restore**:
A restore that stands still because nothing uses a volume it copies back, on a StorageClass that makes volumes at their first use. It goes on when a pod uses the volume, or ends Partially failed when Velero gives up.
_Avoid_: stuck, hung

**Mapping**:
Where each namespace of a backup goes in a restore: the same name, or a new one next to the original.

**Resource modifiers**:
Rules a restore applies to the objects it brings back (a JSON, merge or strategic patch per kind), kept in a ConfigMap the restore names.

**Volume policy**:
A rule in a resource policies ConfigMap that says, per volume, which method a backup uses (or to skip it), by storage class, size, CSI driver or labels.
_Avoid_: resource policy (in text for people), backup policy

**Snapshot class marked for Velero**:
The VolumeSnapshotClass with the label `velero.io/csi-volumesnapshot-class: "true"`: the one Velero takes for a CSI driver unless a volume, a policy or a backup names another.

**Transfer**:
One volume's data moving between the cluster and the storage location: an upload or a download (snapshot and copy), a file copy or a file restore, run by a node agent.

**Repository**:
Velero's store of volume data in a storage location (Kopia), one per namespace and location; maintenance frees what deleted backups held.

**Forget a backup**:
Delete a Backup's record in the cluster but not its data: what deleting a storage location can do for its backups. Velero lists them again when a location with that bucket and prefix comes back.
_Avoid_: delete (which removes the data too: a DeleteBackupRequest)

**Cannot tell**:
What Cellar says when it cannot know (a role that cannot look, a store it cannot place): never guessed either way.
