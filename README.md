# Cellar

Cellar is a backup console for [Velero](https://velero.io), as a
[Headlamp](https://headlamp.dev) plugin. It answers "can I get it back?" at
a glance: every recovery point on a time axis, schedule by schedule or
namespace by namespace, the runs a schedule missed, where each backup lives
and whether it survives losing the cluster. And it makes getting it back
the obvious next click.

Every change is previewed as YAML, can be checked with a server-side dry
run, and runs as a task that waits for Velero's own answer. Simple flows sit
on top of full forms that cover every field of Velero 1.19.

Cellar is a sibling of [Hangar](https://github.com/kalik1/hangar) and
[Cairn](https://github.com/kalik1/cairn), and works on any cluster with
Velero. On [k4all](https://github.com/gpillon/k4all) it is installed with
the Velero feature.

## What you can do

| Area | What you can do |
|---|---|
| Overview | The rack: recovery points as marks on a real time axis (24 hours, 7 days, 30 days), a row per schedule plus backups made by hand, or a row per namespace; missed runs, next runs, where retention ends; a keyboard and pointer readout, Enter opens a backup. A verdict in one sentence; what needs attention, each with its fix; the storage locations with their route and whether they are inside or outside this cluster; the next runs; a three-step setup on an empty cluster |
| Backups | Every backup with its result, when, how long it took, until when it is kept, its schedule, what it holds, how its volumes were saved and where it lives; filters in the URL |
| A backup | Its label: result in words, taken and kept until, where it lives and whether it survives losing the cluster, what it holds by namespace, volumes by method; Restore…; download its log, contents or YAML, describe it with the Velero CLI; delete it (its consequences listed, the name typed). Tabs: contents, volumes (with transfer progress), hooks, item operations, logs, warnings and errors, YAML |
| Back up now | What to protect (namespaces, apps by label, the whole cluster), how volumes are saved (snapshot and copy, snapshot only, file copy, skip: what each means and whether it works for the volumes in question), where and for how long; then every Backup field and its YAML |
| Schedules | The week clock: seven days of each schedule's runs, overlaps and coinciding runs; protection plans (fast local + nightly off-site, nightly off-site, weekly: what each keeps and loses, in words); a schedule's page (its rack row, Back up now, Restore the latest, Pause, Resume with or without the run that is due, Edit, Delete); the full Schedule form with a cron builder |
| Restores | Every restore and its outcome per namespace; a restore's page (what came back, volumes, item operations, log, problems); the wizard: the mapping from the backup's namespaces to where they go, the objects that already exist there, the storage the volumes need, the volumes nothing will use and the restore would wait for (a stopped VM's disk), four questions, then every Restore field; while a restore waits for such a volume, which one, of which VM or app, what is held up behind it, until when, and the way out; resource modifiers, the storage class and image mappings (create, edit, delete) |
| Storage locations | The route from this cluster to the bucket and whether it is inside or outside this cluster; Add storage location (S3-compatible, Amazon S3, a bucket in this cluster's Ceph object store: a new bucket claim, or an existing one, and "Choose another claim" while one is waited for or failed); Make default, Edit, Replace credentials (written, never shown), Delete (and, if you choose, forget its backups: the records go, the data stays in the bucket); the CORS rule and command for reading logs in the browser; snapshot locations |
| Volumes | The method matrix: each StorageClass against snapshot and copy, snapshot only and file copy, ready or why not, with the fix; snapshot classes per CSI driver (Mark for Velero, Unmark); every volume, who uses it and what each schedule does with it; volume policies (form for every key, Velero's own checks, what would happen to each volume) |
| Virtual machines | With KubeVirt: a rack row per VM, what protects it, its disks and guest freeze; Back up this VM (that VM only, through a volume policy; without Velero's KubeVirt plugin, its whole namespace) and Restore this VM |
| Data movement | The node strip (node agents and the transfers on each node); every upload, download and file copy with why it waits, Cancel; node agent settings (every key, form and JSON), Restart node agents |
| Repositories | Every backup repository, its maintenance and Jobs; maintenance and repository settings |
| Server | Version, plugins, every server and node agent flag in words and who sets it, the ConfigMaps the flags name, Pod Security, Ask the server, the server log |
| Activity | Every change made from this browser, its outcome and Velero's answer |
| Headlamp's pages | A Backups section on Namespace and PersistentVolumeClaim pages: what protects it and its last recovery point, Back up now, Restore…; for one Velero leaves out (`velero.io/exclude-from-backup=true`), the label and where it is set; Back up now off when its namespace is left out (Velero refuses that backup), on for a PVC labelled itself (its namespace not) with a warning that the backup leaves that PVC out |

## Access

`distribution/rbac.yaml` has five roles. Two Velero rights are
cluster-admin-equivalent, and the roles are cut around them
([ADR-0002](https://github.com/kalik1/cellar/blob/main/docs/adr/0002-roles-cut-around-cluster-admin-rights.md)): a
DownloadRequest can fetch a backup's whole contents, every backed-up Secret
included, and a Restore makes Velero's cluster-admin service account create
any object anywhere.

| Role | Gives |
|---|---|
| `cellar-viewer` | Every Velero object (but DownloadRequests) and what Cellar draws around them: namespaces, volumes, StorageClasses, snapshot classes, CSI drivers, nodes, the Velero Deployment and node agents, repository maintenance Jobs, Services and Ingresses, virtual machines, and whether the hooks policy is installed. Never a Secret |
| `cellar-viewer-velero-ns` | (bind with a RoleBinding in Velero's namespace, for viewers and operators) the ConfigMaps Velero reads there: volume policies, resource modifiers, node agent and repository settings. Cellar reads ConfigMaps in that namespace only |
| `cellar-operator` | + backs up: creates Backups ("back up now", from a schedule too) and ServerStatusRequests; without hooks (below) |
| `cellar-admin` | (bind with a RoleBinding in Velero's namespace, with cellar-operator; never cluster-wide) + restores, reads logs, results and contents (DownloadRequests, and the Velero CLI in the server pod through exec), deletes backups, manages storage locations and their credentials (written, never shown: an existing Secret only has the typed key replaced, by a merge patch), schedules, the ConfigMaps Velero reads, repositories, transfers and node agents, and sets hooks. In that namespace it also gets a Secret by name (a Ceph bucket claim's keys, copied into Velero's credentials, never shown), makes Ceph bucket claims, and deletes Backup records (forgetting a deleted location's backups: their data stays in the bucket). A cluster administrator's role |
| `cellar-admin-cluster` | (bind cluster-wide) + marks VolumeSnapshotClasses for Velero |

Controls a role does not allow are disabled with the reason (it shows on
hover and on keyboard focus).

Why this cut: a viewer can see everything that tells whether the cluster
can be brought back, and nothing that opens a backup's contents. An
operator can make a recovery point now (the button people need during an
incident) and nothing more. Restoring, reading a backup's files and every
setting are an administrator's: each of them can read or write anything in
the cluster through Velero's own account.

Hooks (`spec.hooks` of a Backup, `spec.template.hooks` of a Schedule) run
commands in the matching pods through Velero's service account, so the
admission policy `cellar-backup-hooks` in the same file refuses them from
anyone who may not `create` `backuphooks.cellar.magesgate.com` in Velero's
namespace (cellar-admin may; cluster administrators pass). Velero creating a
schedule's backups passes too, even when its account is not cluster-admin:
the policy lets through a Backup created by Velero's own server account, by
its exact name, in the Backup's namespace: `velero-server` (the Helm chart's
account for the release `velero`, as k4all's) or `velero` (`velero install`).
No other service account of Velero's namespace passes, and no name pattern
does: the chart names its account `<fullname>-server`, so another release
name gives `backup-velero-server` (release `backup`), a name a CI account could
have as well. A Velero under any other account name (another release name,
or the chart's `fullnameOverride`, `nameOverride` or
`serviceAccount.server.name`) that is not a cluster administrator gets its
scheduled backups with hooks refused, with the policy's message: grant it
`create` on `backuphooks.cellar.magesgate.com` in its namespace, as the
commented `cellar-velero-hooks` example at the end of `distribution/rbac.yaml`
does. Cellar's Server page shows Velero's account and says when it needs
that grant. It needs Kubernetes 1.30 or newer.

### How Cellar reads logs, results and contents

Velero keeps them in the storage location. Cellar reads them in one of two
ways ([ADR-0001](https://github.com/kalik1/cellar/blob/main/docs/adr/0001-two-ways-to-read-backup-files.md)):

- through a DownloadRequest, the browser fetching the URL Velero signs: the
  location needs a public address (`publicUrl`) this browser reaches, and
  the bucket must allow Headlamp's origin (CORS; MinIO does by default,
  Ceph RGW needs a rule);
- with the Velero CLI in the server pod: works when the location's address
  is reachable from inside the cluster (an in-cluster `s3Url` and no
  `publicUrl`).

Cellar picks the way the location allows, says which it used, and when
neither works, why.

## Requirements

| What | For |
|---|---|
| Headlamp v0.46 or newer | Cellar is built against `@kinvolk/headlamp-plugin` 0.14.0 |
| Velero 1.19 (tested with 1.19.0), with `EnableCSI` and the AWS plugin for S3 stores | Everything |
| The node agent (`deployNodeAgent`) | Snapshot and copy, file copy |
| VolumeSnapshot CRDs, a snapshot controller and a snapshot class per CSI driver | Snapshots |
| KubeVirt (optional) | The virtual machines screen |

Cellar finds Velero's namespace on its own (the Deployment running
`velero/velero`, else where the storage locations are); with several, a
picker in the top bar chooses. A namespace chosen or typed there is kept
per cluster; a typed one says so there, with "Find Velero on its own"
to go back to detection.

## Install

The plugin ships as a small OCI image,
`ghcr.io/kalik1/cellar-headlamp-plugin:<version>`, holding
`/plugins/cellar-headlamp-plugin/{main.js,package.json}` (amd64 and arm64),
and as a tarball on each GitHub Release
(`cellar-headlamp-plugin-<version>.tar.gz`, with its sha256).

### Headlamp in the cluster (Helm chart)

An initContainer copies the plugin into Headlamp's plugins directory:
[`distribution/headlamp-values.yaml`](https://github.com/kalik1/cellar/blob/main/distribution/headlamp-values.yaml).

```bash
helm upgrade --install headlamp headlamp/headlamp --namespace headlamp \
  --reuse-values -f distribution/headlamp-values.yaml
```

Helm replaces lists instead of merging them: if your values already have
`initContainers`, `volumes` or `volumeMounts`, add these entries to them.

### Roles

```bash
kubectl apply -f distribution/rbac.yaml
# then bind cellar-viewer, cellar-operator, cellar-admin-cluster with
# ClusterRoleBindings, and, in Velero's namespace, cellar-admin (admins) and
# cellar-viewer-velero-ns (viewers and operators) with RoleBindings:
kubectl -n velero create rolebinding cellar-viewer-velero-ns \
  --clusterrole=cellar-viewer-velero-ns --group=backup-viewers --group=backup-operators
kubectl -n velero create rolebinding cellar-admin \
  --clusterrole=cellar-admin --group=backup-admins
```

Each GitHub Release also carries these roles as `cellar-cluster.yaml`.

### On k4all

k4all installs Velero, and Cellar with it, when backups are turned on in
the k4all addon (`/k4all/settings/backup`); Cellar links there when Velero
is off. k4all owns Velero's installation (server flags, plugins, node
agent): Cellar shows those read-only with "Managed by k4all — change it in
the k4all addon". Everything that is a Velero object (locations,
schedules, backups, restores, policies) is Cellar's. For k4all releases
without the Velero feature:
[`distribution/k4all-headlamp-overrides.yaml`](https://github.com/kalik1/cellar/blob/main/distribution/k4all-headlamp-overrides.yaml).

## URLs

Cellar lives under `/c/<cluster>/backup`:

| URL | Page |
|---|---|
| `/c/<cluster>/backup` | Overview |
| `/c/<cluster>/backup/backups` | Backups (filters in the query: `?phase=failed&schedule=nightly`) |
| `/c/<cluster>/backup/backups/<name>[/<tab>]` | A backup |
| `/c/<cluster>/backup/backups/new[?namespace=<ns>]` | Back up now |
| `/c/<cluster>/backup/schedules[/<name>]` | Schedules, a schedule (`/new`: a protection plan, `/plan/<plan>`: a plan) |
| `/c/<cluster>/backup/restores/new?backup=<name>[&namespace=<ns>]` | Restore from a backup (`?schedule=<name>`: its newest completed backup) |
| `/c/<cluster>/backup/restores/modifiers` | Resource modifiers and the storage class and image mappings |
| `/c/<cluster>/backup/locations[/<name>]` | Storage locations, a location (`/new`: add one) |
| `/c/<cluster>/backup/volumes` | Volumes, snapshot classes and volume policies |
| `/c/<cluster>/backup/vms` | Virtual machines (with KubeVirt) |
| `/c/<cluster>/backup/movement` | Data movement (`/settings`: node agent settings) |
| `/c/<cluster>/backup/repositories`, `/server`, `/activity` | Repositories, the server, activity |

## Limits

- Velero does not record pauses: a schedule paused and resumed shows the
  paused span as missed runs; a backup deleted by hand looks like a missed
  run ("missed, or deleted since").
- A snapshot restore completes before the data is back: a claim is filled
  when a pod first mounts it. Cellar says so and never says "data is back".
- A restore of volumes that were copied out (snapshot and copy) waits for
  each one that nothing uses, when its StorageClass makes a volume at its
  first use (`WaitForFirstConsumer`: TopoLVM and other node-local storage):
  the disk of a VM that was stopped at the backup, a claim no pod mounts.
  Velero gives up on it after 30 minutes (`--data-mover-prepare-timeout`),
  and the restore ends Partially failed without that volume's data. A node
  agent waits for one volume at a time: two that the same node takes wait
  one after the other, an hour in all. The way out is to start the VM, or
  give the claim a pod, while the restore runs; Cellar says so and starts
  nothing itself. While it waits, that node agent starts no other
  download; the number of copies at once (`loadConcurrency`) does not
  change that, because Velero waits before it counts.
- Whether something will use a volume is read from the backup's lists: a
  VM with no running instance was stopped. Which claims a VM or a pod uses
  is not in them: Cellar takes it from the live objects older than the
  backup, or, when you ask it to look inside the backup, from its contents
  (a download, Secrets included; cellar-admin, and a location this browser
  reaches). Where neither tells, it says that it cannot tell.
- "Inside this cluster" sees Services, nodes and Ingresses only: a store
  behind a name the cluster does not list is "cannot tell" (an
  administrator can say it with the annotation
  `cellar.magesgate.com/location: inside|outside`).
- Reading a backup's files needs cellar-admin and a location the browser
  (publicUrl and CORS) or the server pod can reach.
- The week clock draws in the browser's time zone; schedules without
  `CRON_TZ=` run in the server's (UTC in Velero's image), and say so.
- Velero learns new kinds every 5 minutes: right after KubeVirt is
  installed, back up a VM again a few minutes later.
- Without kubevirt-velero-plugin, a backup made for one VM holds the
  VirtualMachine object only, not its disks: Cellar does not count it as
  the VM's recovery point (the VM list says "the VM object only"), and
  "Back up this VM" backs up the VM's whole namespace instead. With the
  plugin, each "Back up this VM" backup carries one Velero 1.19 warning,
  "Cannot resolve kind via discovery, using as-is": expected, the VM is
  still picked. A backup counts as a VM's recovery point when it holds the
  VM's disks: a backup of its whole namespace, or one made for it whose
  records or status show volumes saved.
- A VM or a PVC labelled `velero.io/exclude-from-backup=true` is left out
  of every backup made while the label is set, and nothing in a backup
  records that: Cellar still lists those backups for it, never counts it as
  protected or recent, and says on each that it may not hold it (also in
  the Restore this VM dialog; a PVC's Restore… opens the restore wizard,
  which does not repeat it). Restore from a backup made before the label
  was set. A labelled
  namespace is recorded (Velero writes it into each new backup's
  `spec.excludedNamespaces`), so those backups are not counted. Velero
  writes it there since 1.10.0: a backup made by an older Velero while the
  namespace was labelled holds what is inside, but not the Namespace object
  itself (its labels and annotations), and Cellar counts it for the
  namespace.
- The Backups section does not show on a VirtualMachine's page: Headlamp
  0.46's custom resource page does not render plugin sections.
- The hooks admission policy needs Kubernetes 1.30 or newer; without it
  the UI still keeps hooks to cellar-admin, and says that Kubernetes would
  not stop them.

## Build

```bash
cd plugin
npm ci
npm run lint && npm run tsc && npm test && npm run build   # dist/main.js
npm run package                                            # the release tarball

podman build -f Containerfile --build-arg PLUGIN_VERSION=0.1.2 \
  -t ghcr.io/kalik1/cellar-headlamp-plugin:0.1.2 .
```

`npm test` runs `headlamp-plugin test` (vitest with the plugin's own
configuration). The coverage test reads the Velero CRDs vendored under
`plugin/test/crds/v1.19.0`.

## Release

As Cairn: set the version in `plugin/package.json`, `distribution/` and
this README, merge, tag `v<x.y.z>`. The release workflow checks the tag
against the files, runs CI, pushes the image, and publishes a GitHub
Release with the tarball, its sha256, its Artifact Hub metadata and
`cellar-cluster.yaml`. npm and the build run only in jobs with a
read-only token (and, for the image, inside the image build): the job
that publishes the release gets the files as a workflow artifact and runs
no npm, no repository script and no git.

Design notes: [DESIGN.md](https://github.com/kalik1/cellar/blob/main/DESIGN.md).

## License

GPL-3.0-only: see [LICENSE](https://github.com/kalik1/cellar/blob/main/LICENSE).
