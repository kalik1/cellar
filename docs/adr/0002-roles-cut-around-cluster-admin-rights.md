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

- Creating a Backup is not harmless either: its `spec.hooks` (a
  Schedule's `spec.template.hooks`) run commands in the matching pods of
  the namespaces it includes, through Velero's service account. So
  cellar-operator backs up without hooks: the ValidatingAdmissionPolicy
  `cellar-backup-hooks` (in `distribution/rbac.yaml`) refuses a Backup or
  Schedule whose hook rules are set or changed unless the requester may
  `create` `backuphooks.cellar.magesgate.com` in its namespace, a virtual
  resource checked with the CEL authorizer. cellar-admin has that rule;
  cluster administrators and Velero's service account pass (a schedule's
  backups keep its hooks); hooks left unchanged by an update pass, so
  controllers that label or patch Backups are not refused. The UI disables
  the hook fields, and "Back up now" from a schedule with hooks, for users
  without it (`permissions.useHooks`). Hook annotations on pods
  (`pre.hook.backup.velero.io/...`) are not covered: whoever may annotate
  a pod may already run commands in it.

- An operator sees logs and contents only when an admin shares them; the UI
  says so ("Reading a backup's files needs the cellar-admin role").
- `plugin/src/distribution.test.ts` pins the cut.
