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

Type: Headlamp's font only. Scale (rem): band verdict 1.375/500, page title 1.25/600,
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
  written blind (create, else PUT without resourceVersion) and never shown.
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
  copied out (DataUploads), copied as files (PodVolumeBackups), or snapshots
  kept in the cluster's storage (from its status: Velero deletes a backup's
  VolumeSnapshotContent objects once the snapshot is taken).
- `volumes`: the method a PVC gets and whether it works, with Velero's
  snapshot class order (PVC annotation, backup annotation per driver, the
  class labelled for Velero, the class with the default annotation present
  whatever its value, the only class of the driver).
- `backupSpec`: the simple flow's Backup (volume fields written out, never
  left to server defaults), back up now from a schedule (as `velero backup
  create --from-schedule`), Velero's own validations before Velero.
- `coverage`: every spec field of the 13 CRDs mapped to its screen, one
  table per screen (`model/coverage/<area>.ts`); the test reads the
  vendored CRDs (`plugin/test/crds/v1.19.0`) and fails on an unmapped or a
  stale field. Fields of screens not built yet are "pending". The keys of
  the ConfigMaps Velero reads are listed by hand.

## 11. Code layout

```
plugin/
  scripts/gen-icons.mjs   bundles the mdi icons the sources use (prebuild)
  test/crds/v1.19.0/      the Velero CRDs, for the coverage test
  src/index.tsx           sidebar entry, the route, the app-bar badge, details sections
  src/shell/              CellarApp, TopBar, nav (routes, ViewProps, hrefs), routes (the view
                          table), Gate (not installed, cannot tell), AppBadge, ActivityStrip, settings
  src/api/                client, discovery, k4all, permissions, resources (KINDS), velero
                          (useVelero, FEEDS), derived (places, rack, durability, volume world),
                          apply (dry run, JSON patch, blind Secrets), tasks (runTask, until),
                          artifacts (download or CLI), managedFields
  src/model/              pure logic with tests (see §10), types, phase, format, server, badge,
                          backupList, artifacts, execFrames, names, ownership, patch, diff
  src/ui/                 tokens, kit, Mark (arch, glyphs, chips), Rack, DataTable, ChangeDialog,
                          dialogs, form, LogViewer, ArtifactState, Place, Placeholder
  src/views/<area>/       overview, backups (built); schedules, restores, locations, volumes,
                          vms, movement, repositories, server, activity (placeholders)
  src/details/            sections on Headlamp's own pages (pending)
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
  cellar-admin.
- Fields k4all applies (managedFields of `k4all-operator`) are shown
  read-only with "Managed by k4all — change it in the k4all addon"
  (`model/ownership.ts`, shared with Hangar and Cairn). `useVelero().server.k4all`
  says whether k4all applies the Deployment, for the Server screen (pending)
  to show its flags read-only with a link to `/k4all/settings/backup`.

## 13. Known limits

- Pauses are not recorded by Velero: a schedule paused and resumed shows
  the paused span as missed runs; a backup deleted by hand looks like a
  missed run (the readout says "missed, or deleted since").
- The server's time zone is taken as UTC (Velero's image) unless the
  schedule names one (`CRON_TZ=`).
- Reading a backup's files needs cellar-admin, and a location the browser
  or the server pod can reach (ADR-0001); item operations and the contents
  tarball need the download.
- "Inside this cluster" sees Services, nodes and Ingresses only: a store
  behind a LoadBalancer reached by a DNS name the cluster does not list is
  "cannot tell".
- A snapshot restore's Restore completes before the data is back (the PVC
  is populated when its pod starts): the Restores screen must say so.
- `incrementalBytes` of transfers reports the full size on incremental runs:
  never shown as "uploaded".
- Tables render 300 rows, then "Show all"; logs the last 3000 lines.
