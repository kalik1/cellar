# The roles are cut around Velero's cluster-admin-equivalent rights

Three Velero rights give, in practice, a cluster administrator's power:

- a **DownloadRequest** of kind BackupContents returns the whole backup, every
  backed-up Secret included, and RBAC cannot restrict DownloadRequests by
  kind: whoever may create them may read the Secrets of every backed-up
  namespace;
- a **Restore** makes Velero's server, whose service account is
  cluster-admin, create any object of a backup in any namespace (namespace
  mapping included);
- **exec in the server pod** runs as that service account.

So `cellar-operator` only backs up (Backups, "back up now" from a schedule,
ServerStatusRequests), and everything above, with deleting backups,
locations, credentials, schedules and the ConfigMaps Velero reads, is
`cellar-admin`, bound with a RoleBinding in Velero's namespace. The one
cluster-scoped write (the Velero label on VolumeSnapshotClasses) is
`cellar-admin-cluster`. `cellar-viewer` reads every Velero object but
DownloadRequests (their status holds a presigned URL) and never a Secret.

`cellar-admin` is a ClusterRole bound with a RoleBinding in Velero's
namespace (as Cairn's cairn-admin in Rook's): a manifest cannot know that
namespace, and the binding keeps every right below inside it. Three rights
were added once the screens needed them (lead decision, 2026-12-14):

- **get Secrets**, by name, never list or watch: a location in this
  cluster's Ceph object store starts with an ObjectBucketClaim, and Rook
  writes the bucket's keys in a Secret named like the claim; Cellar copies
  them into Velero's credentials Secret without showing them. In Velero's
  namespace that Secret's neighbours are the other locations' credentials,
  which cellar-admin may already replace: reading them adds little to a
  role that restores and reads backup contents. Never bind cellar-admin
  cluster-wide: it would read every Secret of the cluster.
- **create, get, list, watch and delete ObjectBucketClaims**
  (objectbucket.io), for that bucket.
- **delete Backups**: deleting a location, the user may forget its
  backups, as `velero backup-location delete` does. Only the records go;
  the data stays in the bucket, and Velero lists the backups again when a
  location with that bucket and prefix comes back (its backup sync). The
  location is deleted first, else that sync brings them back at once.
  Deleting a backup with its data stays a DeleteBackupRequest.

Credentials are written blind, and never over a Secret Cellar did not
make (review finding, 2026-12-14): a new Secret is created; when the
Secret exists (asked with a dry-run create, which reads nothing), Cellar
sends a merge patch of the typed key only (`stringData.<key>`), so its
other keys, labels, annotations and owner references stay. A Secret the
Helm chart made with the keys of two locations keeps both, and the next
`helm upgrade` still finds its ownership metadata. So cellar-admin has
`patch` on Secrets instead of `update`: Cellar never PUTs one. The answer
of a patch carries the whole Secret, which cellar-admin may already get
by name in that namespace; Cellar drops it unread.

`cellar-viewer` reads ConfigMaps in Velero's namespace only (review
finding, 2026-12-14): Cellar reads none elsewhere, and a ConfigMap of
another namespace may hold what its team keeps out of a Secret. That read
is the ClusterRole `cellar-viewer-velero-ns`, bound with a RoleBinding in
Velero's namespace for viewers and operators, as cellar-admin is; its
label is not one cellar-operator aggregates. cellar-admin reads the
ConfigMaps it writes there itself. One consequence: the restore wizard's
check for objects that exist where they would go says "Not checked" for
ConfigMaps of the target namespaces.

`cellar-viewer` and `cellar-operator` still touch no Secret.
`cellar-viewer` may get one admission policy by name, Cellar's own
(below), to say whether Kubernetes refuses hooks or only the role does.

## Consequences

- Creating a Backup is not harmless either: its `spec.hooks` (a
  Schedule's `spec.template.hooks`) run commands in the matching pods of
  the namespaces it includes, through Velero's service account. So
  cellar-operator backs up without hooks: the ValidatingAdmissionPolicy
  `cellar-backup-hooks` (in `distribution/rbac.yaml`) refuses a Backup or
  Schedule whose hook rules are set or changed unless the requester may
  `create` `backuphooks.cellar.magesgate.com` in its namespace, a virtual
  resource checked with the CEL authorizer. cellar-admin has that rule;
  cluster administrators pass. Velero's own server account passes when
  it creates a Backup (a schedule's backups carry the schedule's hooks,
  checked when the Schedule was written), also when it is not
  cluster-admin. It is matched by name in the Backup's namespace, where
  Velero keeps its Backups: `system:serviceaccount:<namespace>:velero-server`
  (the Helm chart's default, and k4all's) and `...:velero` (`velero
  install`). An earlier version let through every service account of
  that namespace (review findings, 2026-12-14): that was wrong. A service
  account that lives there and may create Backups, such as a CI or
  backup-automation account or one bound to cellar-operator, could then
  set hooks without creating a pod, so the exemption gave it a right it
  did not have. Now no other account of Velero's namespace passes. The
  cost: a Velero whose account has another name, and that is not a
  cluster administrator (no create on backuphooks), gets its scheduled
  backups with hooks refused, with the policy's message ("Hooks run
  commands in pods through Velero's service account ..."). Adding that
  name is one edit: the list in the expression of the variable
  `veleroCreatesBackup` in `distribution/rbac.yaml`. Hooks left
  unchanged by an update pass, so controllers that label or patch
  Backups are not refused. The UI disables the hook fields, and "Back up now" from a schedule with hooks, for users
  without it (`permissions.useHooks`); they say Kubernetes refuses them
  only when the policy is installed (cellar-viewer may get it by name),
  and otherwise that Cellar follows the role. Hook annotations on pods
  (`pre.hook.backup.velero.io/...`) are not covered: whoever may annotate
  a pod may already run commands in it.

- An operator sees logs and contents only when an admin shares them; the UI
  says so ("Reading a backup's files needs the cellar-admin role").
- `plugin/src/distribution.test.ts` pins the cut.
