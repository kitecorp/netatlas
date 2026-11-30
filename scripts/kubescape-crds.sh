#!/usr/bin/env bash
# Writes deploy/kubescape-crds.yaml, the CRDs of Kubescape's chart that a first install of netatlas's chart with
# Kubescape on creates, and charts/netatlas/files/kubescape-crds.txt, their names, one a line, which the chart's CRD
# check reads because Helm reads no file outside the chart. Helm installs a chart's crds/ folders only on a first
# install, so a release that turns Kubescape on later applies the file first. Kubescape's templates render other CRDs,
# which are ordinary objects of the release, upgraded and deleted with it, so only the crds/ folders count. When
# Kubescape's version in Chart.yaml moves, run helm dependency update charts/netatlas, stage the Chart.lock it writes,
# write the new archive's sha256 into charts/kubescape-operator.sha256 as sha256sum prints it, measured on two separate
# downloads of that version, then run this script; the chart test holds both files to the chart's render.
set -euo pipefail

cd "$(dirname "$0")/.."

CHART=charts/netatlas
CRDS=deploy/kubescape-crds.yaml
NAMES=$CHART/files/kubescape-crds.txt

# -e makes yq fail when Chart.yaml names no such dependency, so no file is written with an empty version.
version=$(yq -e '.dependencies[] | select(.name == "kubescape-operator") | .version' "$CHART/Chart.yaml")

# update, not build: build refuses a repository that this machine's Helm has not added, and adding one would change the
# person's own Helm configuration. Chart.yaml pins the version exactly, so update leaves Chart.lock as it is; when it
# does not, the lock moved, which is a person's decision to review, not a side effect of writing these files. The lock
# names the version only, so the CRDs are written only from the archive whose bytes the repository pinned.
helm dependency update "$CHART"
bash scripts/kubescape-chart-digest.sh
if ! git diff --quiet -- "$CHART/Chart.lock"; then
  echo "kubescape-crds.sh: after helm dependency update, $CHART/Chart.lock differs from the one git holds. Review that change and stage it, then run this script again." >&2
  exit 1
fi
rendered=$(helm template t "$CHART" --include-crds --values "$CHART/ci/two-clusters-values.yaml" \
  --set kubescape-operator.enabled=true)

# helm template starts every document with a --- line and then its # Source: line, so a document is kept whole, its
# separator with it, when the line after its separator names a crds/ folder.
crds=$(awk '
  /^---$/ { start = NR; keep = 0; next }
  NR == start + 1 { keep = /^# Source: .*\/crds\// ; if (keep) print "---" }
  keep
' <<<"$rendered")
if [[ -z $crds ]]; then
  echo "kubescape-crds.sh: the render with Kubescape on holds no document from a crds/ folder" >&2
  exit 1
fi

{
  printf "# Kubescape's CRDs from its chart kubescape-operator %s, which a first install of netatlas's chart with Kubescape on creates. Written by scripts/kubescape-crds.sh: apply it before turning Kubescape on in a release that exists.\n" "$version"
  printf '%s\n' "$crds"
} >"$CRDS"
# LC_ALL=C sorts by byte, the same order on macOS and on Linux.
yq -N '.metadata.name' "$CRDS" | LC_ALL=C sort >"$NAMES"
echo "kubescape-crds.sh: wrote $CRDS and $NAMES, $(wc -l <"$NAMES" | tr -d ' ') CRDs of kubescape-operator $version"
