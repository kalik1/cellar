#!/usr/bin/env bash
# cluster-bundles.sh OUTDIR
#
# Writes Cellar's cluster objects as the file each GitHub Release carries,
# for distributions that install it next to the plugin image of the same
# release (k4all, as the component "cellar"):
#
#   cellar-cluster.yaml  the roles cellar-viewer, cellar-operator,
#                        cellar-admin and cellar-admin-cluster
#                        (distribution/rbac.yaml), all ClusterRoles: the
#                        RoleBinding of cellar-admin in Velero's namespace is
#                        the administrator's.
#
# src/distribution.test.ts checks that it holds no namespaced object.
set -euo pipefail

out=${1:?output directory}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$out"

{
  echo "# Cellar's roles, from distribution/rbac.yaml (https://github.com/kalik1/cellar)."
  echo "---"
  cat "$root/distribution/rbac.yaml"
} > "$out/cellar-cluster.yaml"

echo "cellar-cluster.yaml: $(grep -c '^kind:' "$out/cellar-cluster.yaml") objects"
