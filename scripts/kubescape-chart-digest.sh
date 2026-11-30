#!/usr/bin/env bash
# Checks that the Kubescape chart in charts/netatlas/charts is, byte for byte, the archive the repository pinned in
# charts/kubescape-operator.sha256, a line as sha256sum writes it. Every place that runs helm dependency update runs this
# right after it, before anything reads the archive: the release builds it into netatlas's chart, and CI and the test
# clusters install it.
#
# Chart.lock alone does not hold the bytes. Its digest is Helm's hash of the dependencies' names, versions and
# repositories, and Helm compares no digest of the file it downloads, so an archive replaced at Kubescape's address under
# the same version passes the lock. The pin sits outside the chart's folder, so helm package does not publish it.
#
# When Chart.yaml moves Kubescape to another version, the fetch writes an archive of another name, which this check
# refuses until a person downloads the new version, measures its sha256 and commits it here.
set -euo pipefail

cd "$(dirname "$0")/.."

pin=charts/kubescape-operator.sha256
folder=charts/netatlas/charts
# The archive's name has no slash, so the check reads only a file of that folder.
entry_format='^([0-9a-f]{64})  (kubescape-operator-[^/[:space:]]+\.tgz)$'

lines=0
entry=''
if [[ -f $pin ]]; then
  while IFS= read -r text || [[ -n $text ]]; do
    lines=$((lines + 1))
    entry=$text
  done <"$pin"
fi
if ((lines == 1)) && [[ $entry =~ $entry_format ]]; then
  pinned=${BASH_REMATCH[1]}
  name=${BASH_REMATCH[2]}
else
  echo "::error::$pin is not one line of a sha256 and an archive name, as sha256sum writes it" >&2
  exit 1
fi

archive=$folder/$name
if [[ ! -f $archive ]]; then
  echo "::error::$folder holds no $name, the archive $pin names" >&2
  exit 1
fi

# GNU coreutils writes sha256sum, which the runners' Linux carries; a Mac without it has shasum. Both print the sha256
# first, then the name, here - for standard input.
if command -v sha256sum >/dev/null 2>&1; then
  measured=$(sha256sum <"$archive")
else
  measured=$(shasum -a 256 <"$archive")
fi
measured=${measured%% *}

if [[ $measured != "$pinned" ]]; then
  echo "::error::$archive has the sha256 $measured, where $pin names $pinned" >&2
  exit 1
fi
echo "kubescape-chart-digest.sh: $archive has the sha256 $measured, the one $pin names"
