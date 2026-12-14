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

## Consequences

- Creating a Backup is not harmless either: its `spec.hooks` run commands
  in the matching pods of the namespaces it includes, through Velero's
  service account. cellar-operator keeps it (backing up is its job), so
  give it to people trusted to run commands in the namespaces they back up;
  a later version could refuse hooks for operators with an admission policy.

- An operator sees logs and contents only when an admin shares them; the UI
  says so ("Reading a backup's files needs the cellar-admin role").
- `plugin/src/distribution.test.ts` pins the cut.
