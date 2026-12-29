# Cellar: design

Cellar is a Headlamp plugin that gives Velero a complete backup console:
what is protected and whether it can be brought back, backups, schedules,
restores, storage locations, volumes, data movement, repositories and the
server. It works on any cluster with Velero 1.19; on k4all it says what
k4all manages. Sibling of Hangar (virtual machines) and Cairn (Ceph), same
house rules: Headlamp's theme and font, no web font (air-gap), light and
dark, tabular numbers, hairline panels, mdi icons bundled offline, one loud
element per screen on a dark band, every state colour with a word.

## 1. Subject, audience, job

- Subject: Velero backups of a Kubernetes cluster (namespaces, volumes, VMs).
- Audience: from the homelab user who has never heard of a BackupStorageLocation to
  the SRE who wants every field of a Restore.
- Primary job: answer **"can I get it back?"** at a glance, and make getting it back
  the obvious next click. Backups exist for restores.

## 2. The idea: the cellar rack

A cellar is where things are laid down with a date on them and kept until their
time; it is also where you go when the storm comes. Cellar draws recovery points as
dated marks laid on racks along a real time axis. Never illustrated literally (no
bottles, barrels or stone textures): the metaphor lives in the vocabulary of the
layout (racks, labels, what is kept until when), not in decoration.

## 3. Tokens

Colour (state colours are the family's, so a user of Cairn and Hangar reads them
without learning; the band is Cellar's own):

| Name | Hex | Use |
|---|---|---|
| vault | `#1D2A26` (dark) / `#1F2C28` (light theme) | the band, always dark: green-grey of cellar stone |
| vault edge | `#33443E` | band hairlines, axis |
| vault text / muted | `#E7EDEA` / `#9AABA3` | text on the band |
| kept | `#3BA57E` | Completed, Available, ready |
| ochre | `#D9A02B` | PartiallyFailed, warnings, needs attention |
| garnet | `#D3424F` | Failed, missed run, Unavailable |
| cobalt | `#4A86E0` | running (InProgress, uploading): pulses unless reduced motion |
| slate | `#7C8A94` | expired, deleting, paused, unknown |

No extra accent colour: buttons and links use Headlamp's primary, so Cellar sits in
Headlamp like its siblings. The band is the only place with Cellar's colour.

Type: Headlamp's font only. Scale (rem): band verdict 1.375/500 (1.125 on a phone), page title 1.25/600,
section 1/600, body 0.875/400, small 0.75/400; tabular numbers everywhere; monospace
only for Kubernetes identifiers (backup, schedule, namespace, PVC names), never for
labels. Sentence case; no all-caps labels, no eyebrow labels above headings, no
" · " meta strings, no arrows appended to links.

Shape: hairline panels (1px divider), radius 4 on panels and 2 on chips, no shadows,
no gradient washes, no grid of identical cards.

## 4. Layout

One route `/backup/:view?/:a?/:b?/:c?`. Left-aligned content, max line length ~75
characters for prose.

```
┌─ [arch mark] Cellar   Velero v1.x   Default location: ceph-local (Available)   Live 12 s ago [↻] ─┐
│ Overview  Backups  Schedules  Restores  Locations  Volumes  Virtual machines  Data movement  Server  Activity
│ ┌─ band (vault) ───────────────────────────────────────────────────────────────────────────────┐
│ │ 12 namespaces have a recovery point from the last 24 hours. nightly missed 2 runs this week. │
│ │                                                            now                                │
│ │ nightly    every day 02:00   ●   ●   ×   ●   ●   ●   ●   ● │  ○        (○ next run)         │
│ │ db-hourly  every hour        ●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●│○○○                             │
│ │ by hand                          ●            ◐            │                                 │
│ │ ┆ oldest kept (retention)                                                                      │
│ └───────────────────────────────────────────────────────────────────────────────────────────────┘
│ Needs attention (list, each with its fix)      Locations (route + verdict)      Next runs
```

- `●` kept (colour = result), `◐` running, `×` a run the cron expected and that did
  not happen or failed (garnet tick at the expected time: the thing a contribution
  heatmap cannot show), `○` next runs (hollow), marks fade after expiry. Real time
  axis, not a day grid. Rows: schedules, plus "by hand"; a toggle groups by
  namespace ("what is protected").
- Keyboard and pointer readout on the rack (as Cairn's PG field): arrow keys move
  between marks, Enter opens the backup.

## 5. One loud element per screen

| Screen | Band |
|---|---|
| Overview | the rack, with the verdict sentence |
| Backup | its label: name, result in words, taken/kept until, where it lives ("Copied out of the cluster" or "Snapshots inside this cluster only"), contents strip by namespace, volumes by method; primary action **Restore…** |
| Schedules | the week clock: 7 columns × 24 h, each schedule's runs as ticks, overlaps visible |
| Restore wizard / restore | the mapping: source namespaces left, targets right, lines; conflicts and renamed namespaces marked |
| Locations | the route from this cluster to the bucket (cluster → endpoint → bucket/prefix), last validation, and the durability verdict: **Inside this cluster** (protects from mistakes, not from losing the cluster) or **Outside this cluster** |
| Volumes | the method matrix: StorageClasses × {Snapshot and copy, Snapshot only, File copy}, each cell ready or why not, with the fix ("Mark the snapshot class for Velero") |
| Data movement | node strip: node agents per node, transfers in flight with bytes done/total |
| Virtual machines | VMs as a rack row each (last recovery point, frozen-guest consistency) |
| A schedule, a protection plan | its rack row (or the plan's own week clock) with the verdict and its actions |
| A storage location | its route and verdict, with Make default, Edit, Replace credentials, Delete |

Repositories, Server and Activity have no band: they are calm reference
pages (tables and panels), with nothing a user must notice first.

Everything around the band stays calm and dense: tables, panels, forms.

## 6. Mark

A vaulted doorway (an arch) drawn in two strokes, with a small filled dot inside in
the protection colour (sidebar, top bar, app-bar badge). Sibling of Cairn's stones
and Hangar's chassis.

## 7. Words

- Velero's nouns stay (Backup, Schedule, Restore, Storage location), each explained
  once in plain words where it first appears.
- Volume methods, for people: **Snapshot and copy** (Velero's CSI snapshot data
  movement), **Snapshot only** (CSI snapshot kept in the storage system), **File
  copy** (file system backup), **Skip**. The Velero field names appear with the
  Kubernetes details switch (as Hangar's) and in the YAML preview.
- Buttons are verbs: "Back up now", "Restore…", "Add storage location", "Pause",
  "Resume", "Delete backup". The toast repeats the verb ("Backup started").
- Errors say what happened and what to do; destructive actions list what is lost
  (deleting a backup deletes its data in the location and its snapshots) and ask for
  the name.
- Empty Overview = a three-step setup: where to keep backups, what to protect and how
  often (protection plan), try a restore.

## 8. Principles

1. Recovery first: every backup view leads to Restore.
2. Honest durability: always say where a recovery point lives and whether it
   survives losing the cluster.
3. Simple on top of complete: every simple flow ends in the full form and the YAML;
   the full form covers every field (coverage test).
4. Every write is previewed (YAML diff) and can be validated with a server-side dry
   run before it is applied (Cairn's ChangeDialog).
5. Motion only for running things (pulse) and for what a click changed.

## 9. Data access

- **One provider, `useVelero()`** (`plugin/src/api/velero.tsx`). It finds
  Velero's namespace, never assuming `velero`: the Deployment running
  `velero/velero` (label `component=velero`, as the chart and `velero
  install` set it), else where the storage locations are, else Cellar's
  settings. Velero is "not installed" when discovery does not serve
  `velero.io`; a role that cannot look is "cannot tell", not "missing".
- **Until Velero is there** (`api/install.ts`) the page looks for it every 5
  seconds, and discovery keeps only a yes: Cellar may start before Velero,
  and nobody should have to reload. While k4all installs it,
  the page says how far it is (`model/k4allInstall.ts`: the components behind
  the feature's gate), not that backups are off; a role that may not read
  k4all's objects gets the general page.
- **Lists** (the FEEDS table): every Velero kind of v1.19.0 in that
  namespace and what the screens draw around them. Backups and Restores are
  watched (two WebSockets: people wait for them); the rest are polled every
  10 to 120 seconds. A 404 marks a kind missing, a 403 forbidden.
- **Server facts** without a ServerStatusRequest (a create, which a viewer
  lacks): version from the image tag (the chart's version label lies:
  1.18.2 on a 1.19.0 server), plugins from initContainers, flags (default
  TTL, default data movement, file copy, EnableCSI) from the container
  args, node agents from the DaemonSet.
- **Files in the storage location** (logs, results, contents): two ways,
  chosen by the location (ADR-0001).
- **Writes** go through the change preview: YAML diff, server-side dry run
  (Validate), Apply, as a task with an `until` on the live objects (a
  Backup's phase, a deleted backup gone), so the task ends with Velero's
  answer: a dry run checks the CRD schema only, Velero validates when it
  picks the object up (FailedValidation with its reasons). Secrets are
  written blind and never shown: created, or, when one exists (a dry-run
  create says so, reading nothing), a merge patch of the typed key only;
  never a PUT. The preview says "replace key X of Secret Y" then.
- **A write shows at once** (`api/fresh.ts`, one mechanism for every
  screen): `applyChange` records the API server's answer, which
  `useVelero()` lays over the list of its kind until the list holds that
  version (3 minutes at most), and asks for that list again: a polled
  feed puts a per-kind counter in its query, a new query Headlamp fetches
  at once instead of answering from its 3-minute cache. "Read everything
  again" (`refresh()`) bumps every kind. Tasks never see the overlay: they
  wait for the cluster's own answer.
- **Files are read once the role is known**: no DownloadRequest or exec is
  tried while Cellar still asks what the role may do.
- **Activity**: every task, per cluster, in localStorage.
- **The app-bar badge** lists Backups and storage locations of every
  namespace once a minute, only where `velero.io` is served.

## 10. Model (pure, unit-tested, checked against Velero v1.19.0's code)

- `cron`: robfig/cron v3 `ParseStandard` and `Next` (five fields, names,
  steps, descriptors, `@every`, `CRON_TZ=`), in words.
- `runs`: a schedule's next run is `Next(last backup or creation, or last
  skip when later)`; the controller looks every minute, makes one backup
  however many runs it missed, and skips while one of its backups is New or
  InProgress. Expected runs are matched to backups (cron: each run's
  backup comes before the next run; `@every`: a chain from each backup);
  the unmatched are missed. Not judged: runs before the schedule existed,
  older than its TTL (their backups may be gone), before its last skip,
  after its last backup while paused (pauses are not recorded), and any of
  an invalid schedule.
- `rack`: rows, marks, missed and next runs, retention horizon,
  clustering, the verdict sentence; `attention`: every problem with its
  fix.
- `durability`: a location is inside this cluster (a Service name or
  address, a node, a host an Ingress of the cluster serves), outside (a
  public cloud, or a cloud provider without endpoint), or "cannot tell":
  never guessed outside; an administrator can say it with the annotation
  `cellar.magesgate.com/location: inside|outside`. A backup's volumes:
  copied out (DataUploads; a backup Velero lists from its location comes
  back without them, so its status's item operations count them, "from its
  status"), copied as files (PodVolumeBackups, which Velero's sync brings
  back), or snapshots kept in the cluster's storage (from its status: Velero
  deletes a backup's VolumeSnapshotContent objects once the snapshot is
  taken).
- `volumes`: the method a PVC gets and whether it works, with Velero's
  snapshot class order (PVC annotation, backup annotation per driver, the
  class labelled for Velero, the class with the default annotation present
  whatever its value, the only class of the driver).
- `backupSpec`: the simple flow's Backup (volume fields written out, never
  left to server defaults), back up now from a schedule (as `velero backup
  create --from-schedule`), Velero's own validations before Velero.
- `coverage`: every spec field of the 13 CRDs mapped to its screen, one
  table per screen (`model/coverage/<area>.ts`); the test reads the
  vendored CRDs (`plugin/test/crds/v1.19.0`) and fails on an unmapped, a
  stale or a pending field: every field of Velero 1.19.0 and every key of
  the ConfigMaps Velero reads (listed by hand from its code) is done. A
  field shown but never edited says so (`mode: show`: Velero writes it,
  such as a transfer's spec, edited only by Cancel); a whole subtree edited
  as YAML is one entry (`subtree`: hook rules, label expressions, resource
  filters of a volume policy). No field is left without a place.
- `scope`: what a backup covers of a namespace; `backupCoverage` and
  `madeBefore`: a backup made before a namespace, a VM or a claim existed
  holds nothing of it (the rack, the verdict, the VM rows and the details
  sections all ask it).

## 11. Code layout

```
plugin/
  scripts/gen-icons.mjs   bundles the mdi icons the sources use (prebuild)
  test/crds/v1.19.0/      the Velero CRDs, for the coverage test
  src/index.tsx           sidebar entry, the route, the app-bar badge, details sections
  src/shell/              CellarApp, TopBar, nav (routes, ViewProps, hrefs), routes (the view
                          table), Gate (being installed, not installed, cannot tell),
                          AppBadge, ActivityStrip, settings
  src/api/                client, discovery, install (is Velero here), k4all, permissions,
                          resources (KINDS), velero (useVelero, FEEDS), fresh (writes shown at once, lists read again),
                          derived (places, rack, durability, volume world), apply (dry run, JSON
                          patch, blind Secrets), tasks (runTask, until), artifacts (download or
                          CLI), managedFields, lookup
  src/model/              pure logic with tests (see §10): cron, runs, rack, attention,
                          durability, volumes, scope, backupSpec, restoreSpec, restoreWait,
                          restoreFiles, backupContents,
                          locationSpec, policies, volumePlan, matrix, transfers, nodeAgentConfig,
                          repoConfig, serverFlags, vms, coverage; types, phase, format, server,
                          badge, backupList, artifacts, execFrames, names, ownership, k4allInstall,
                          patch, diff
  src/ui/                 tokens, kit, Mark (arch, glyphs, chips), Rack, DataTable, ChangeDialog,
                          dialogs, form (with Step), reasons (role reasons, worded once),
                          LogViewer, ArtifactState, Place, Placeholder
  src/views/<area>/       overview, backups, schedules, restores, locations, volumes, vms,
                          movement, repositories, server, activity
  src/details/            the Backups section on Namespace, PVC (and VirtualMachine) pages
```

## 12. Decisions

- One route, `/backup/:view?/:a?/:b?/:c?`; `new` as the first segment of a
  view is its create flow (a backup named "new" is linked with its tab).
- Every write is previewed and can be dry-run; a destructive one lists what
  is lost and asks for the name.
- The volume fields of a Backup Cellar makes are explicit: left out, the
  server's flags decide, and on k4all those default to snapshot and copy.
- The roles are cut around Velero's cluster-admin-equivalent rights
  (ADR-0002): DownloadRequests, Restores and exec in the server pod are
  cellar-admin. In Velero's namespace only (its RoleBinding), cellar-admin
  also gets a Secret by name (a Ceph bucket claim's keys, never shown),
  makes ObjectBucketClaims, and deletes Backup records (forgetting a
  deleted location's backups, as `velero backup-location delete` does:
  the data stays in the bucket). Hooks are cellar-admin through an
  admission policy, which lets through only Velero's own server account
  by exact name (`velero-server`, `velero`) making a schedule's backups
  (any other account: a Role granting create on backuphooks; the Server
  page says when Velero's account needs it); the UI
  says "Kubernetes refuses" only when it sees it.
  ConfigMaps are read in Velero's namespace only: viewers and operators
  through a RoleBinding of `cellar-viewer-velero-ns` there.
- One look across the screens (critique pass, 2026-12-14): panels have no
  title icon (the band is the loud element); a disabled control's reason
  comes from `ui/reasons.ts` when two screens share the action, and reads
  on keyboard focus too; the numbered questions of every simple flow are
  the form kit's `Step`; how a file was read is a footnote under it; a
  task's answer is in words ("Partially failed"), never a raw phase.
- Fields k4all applies (managedFields of `k4all-operator`) are shown
  read-only with "Managed by k4all — change it in the k4all addon"
  (`model/ownership.ts`, shared with Hangar and Cairn). `useVelero().server.k4all`
  says whether k4all applies the Deployment: the Server screen then shows
  every flag as set by the k4all release, and the four ClusterConfig ones
  (node agent, default volume method, default TTL) with a link to
  `/k4all/settings/backup`.



## 13. Known limits

- Pauses are not recorded by Velero: a schedule paused and resumed shows
  the paused span as missed runs; a backup deleted by hand looks like a
  missed run (the readout says "missed, or deleted since").
- The server's time zone is taken as UTC (Velero's image) unless the
  schedule names one (`CRON_TZ=`); the week clock draws in the browser's.
- Reading a backup's files needs cellar-admin, and a location the browser
  or the server pod can reach (ADR-0001); item operations and the contents
  tarball need the download.
- "Inside this cluster" sees Services, nodes and Ingresses only: a store
  behind a LoadBalancer reached by a DNS name the cluster does not list is
  "cannot tell".
- A snapshot restore's Restore completes before the data is back (the PVC
  is populated when its pod starts): the Restores screen says so.
- A copied volume nothing uses, on a class that binds at first use, holds
  a restore up (`model/restoreWait.ts` has Velero's code path). Each volume
  is "waits", "unsure" or fine, and only facts make it the first or the
  last: a list the backup's filters may have cut, a resource modifier, a
  class or a mapping that was not read make it "unsure". The contents
  settle it, but hold Secrets: read only when asked, and only pods, claims,
  VMs and workloads are decoded. No button starts a VM: when is the
  admin's choice.
- `incrementalBytes` of transfers reports the full size on incremental runs:
  never shown as "uploaded".
- Velero refreshes its discovery every 5 minutes: back up a VM again a few
  minutes after KubeVirt is installed. Velero 1.19 resolves a resource
  policy's kinds through discovery from the resource name alone: Back up
  this VM's `virtualmachines.kubevirt.io` does not resolve, is used as it is
  (and still picks the VM), and adds one warning to each VM backup (seen on
  1.19.0). The full name stays: it names KubeVirt's API group.
- Without kubevirt-velero-plugin a backup made for one VM holds the
  VirtualMachine object only: it is not the VM's recovery point (one rule,
  `vmDisksHeld`, for the VM list, its rack and the details section: a
  recovery point holds the VM's disks; both read the PodVolumeBackups and
  DataUploads, and without them a backup that asked for file copy counts,
  as the status keeps no file copy count), and Back up this VM backs up the
  namespace instead. "A restore may import a DataVolume again" is read
  from KubeVirt's code, not verified here (no CDI on the devlab). The VM
  screens were run against KubeVirt 1.9.1's CRDs without a controller:
  what a running KubeVirt adds (status, launcher pods, the plugin's graph,
  guest freeze) is not.
- An object Velero leaves out (`velero.io/exclude-from-backup=true` on a
  VM, a PVC or a namespace, or on the namespace of the VM or PVC) keeps its
  older recovery points and Restore, and no schedule counts as protecting
  it. Back up is off with the reason where it would hold nothing of it or
  Velero refuses it: Back up this VM for a VM left out, and a details
  section's Back up now (its namespace) when the namespace is left out
  (also for a PVC labelled itself in it). A PVC labelled itself in a
  namespace that is not keeps Back up now (Velero backs its namespace up
  without that PVC), with a warning. Velero writes a labelled namespace into each new backup's
  `spec.excludedNamespaces` (since 1.10.0; before, the label left out only
  the Namespace object, not what is inside: such a backup is counted for
  the namespace and lacks the Namespace object, a README limit), so those
  backups are not counted; a label on a
  VM or a PVC leaves no trace in a backup, so one made while it is set is
  still listed: the screens say so, and to restore from a backup made
  before the label was set (Cellar does not date the label). Such a VM or
  PVC is never shown as protected or recent: its last recovery point, the
  VM page's "Holds", the rack marks (warning state) and the Restore this
  VM dialog carry the caveat that the backup may not hold it, and it does
  not count among the VMs with a recovery point from the last 24 hours.
- Headlamp 0.46's custom resource page does not render plugin sections:
  the VirtualMachine Backups section shows nowhere yet.
- The restore wizard's check for existing objects lists each kind in the
  target namespaces, and the backup's cluster-wide objects (which keep
  their names whatever the mapping) unless the restore leaves them out:
  at most 150 lists in the target namespaces (a whole-cluster restore on
  the devlab needs 107) and, on their own budget, 30 cluster-wide kinds,
  with at most 6 requests in flight for every check together. A check the
  mapping replaced drops its queued lists before they take a slot (its
  lists in flight are aborted), and a request that does not answer in 30
  seconds frees its slot and is "Not checked" ("no answer in 30 s"). What
  the role cannot list, and the kinds past a budget (with their number),
  are said ("Not checked"), never claimed absent. A check answers for the
  target namespaces of the mapping it ran for only: a changed mapping
  clears it while the next check runs, so a new target never reads "none
  of these objects are there" from an older report.
- The Ceph bucket flow (ObjectBucketClaim) and k4all's read-only flags are
  built and unit-tested, not run on a cluster with Rook or on k4all.
- Tables render 300 rows, then "Show all"; logs the last 3000 lines.
