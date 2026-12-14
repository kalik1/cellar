# A backup's files are read two ways, chosen by the location

Velero keeps a backup's log, results, resource list, volume details, item
operations and contents as files in its storage location, not in
Kubernetes. Cellar reads them in one of two ways, behind one function
(`readArtifact` in `plugin/src/api/artifacts.ts`), and chooses at run time:

- **Download**: a DownloadRequest makes Velero sign a URL to the file, and
  the browser fetches it and unpacks the gzip (`DecompressionStream`).
  Velero signs for the location's `publicUrl`, else its `s3Url`.
- **The Velero CLI in the server pod**: `/velero backup logs` and
  `describe --details -o json`, run over an exec WebSocket opened like
  Headlamp's own (argv only: the image has no shell), in the pod labelled
  `name=velero` (the chart's Deployment selector also matches the node
  agents).

On the dev cluster (Velero 1.19.0, MinIO; `ai/velero/devlab` README,
"Findings"), each works where the other does not: an `s3Url` that is a
Service name is unreachable from the browser but fine from the pod; a
`publicUrl` the browser reaches (with CORS) is fine for the browser and,
when it is a local address, unreachable from the pod. So a location whose
signed address only the cluster resolves tries the CLI first; any other
tries the download first; a way that cannot work is explained and not
tried; a way that failed goes last for the session. The UI says which way
a file was read and, when none works, why each did not and which role the
other needs.

## Considered Options

- **The API server's service proxy to the S3 Service**: it forwards the
  client's Host header, so the SigV4 signature does not match (403
  SignatureDoesNotMatch); and it covers only a store that is a Service of
  the cluster.
- **Download only**: least privilege, but a location without `publicUrl`
  (the usual first setup, an in-cluster object store) would show no log.
- **CLI only**: always reachable for in-cluster stores, but needs exec in
  Velero's namespace and breaks with a browser-only `publicUrl`.

## Consequences

- Both ways are cellar-admin (ADR-0002): a DownloadRequest can fetch the
  contents, Secrets included; exec runs as Velero's cluster-admin account.
- The CLI cannot give item operations or the contents tarball: those need
  the download.
- Headlamp over https with an `http://` publicUrl is mixed content: the
  browser refuses it, and Cellar says so before trying.
