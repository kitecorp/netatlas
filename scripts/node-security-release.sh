#!/usr/bin/env bash
# Fails when Node.js has published a security release of the image's major line that is newer than the version the
# Dockerfile's node image names. node is the one process in the image, and the image scan cannot see it: Trivy reads
# Alpine's package list and package.json files, and node is neither. nodejs.org's list of releases marks each release
# that fixes a vulnerability with "security": true, so this check reads it there. It fails closed: an answer it cannot
# read stops it, as a newer security release would.
# CI runs it beside the image scan, and the release before it pushes the image.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
index=https://nodejs.org/dist/index.json
fail() {
  echo "::error::$*" >&2
  exit 1
}

# Both stages must name one version: the build's node and the node the image runs are meant to be the same.
versions=$(grep -E '^FROM ' "$root/Dockerfile" | grep -o -E 'node:[0-9]+\.[0-9]+\.[0-9]+-alpine' | sed -E 's/^node:(.*)-alpine$/\1/' |
  sort -u -t. -k1,1n -k2,2n -k3,3n) || true
[[ -n $versions ]] || fail "the Dockerfile names no node:<version>-alpine image"
if [[ $versions == *$'\n'* ]]; then
  fail "the Dockerfile's node image references name different versions: $(paste -sd' ' - <<<"$versions")"
fi
current=$versions

err=$(mktemp)
trap 'rm -f "$err"' EXIT
releases=$(curl --fail --silent --show-error --location "$index" 2>"$err") || fail "cannot read $index: $(<"$err")"

# Versions compare as numbers, part by part: as text, 26.9.3 would sort after 26.13.1.
newest=$(jq -r --arg current "$current" '
  def parts: ltrimstr("v") | split(".") | map(tonumber);
  ($current | parts) as $c
  | [.[] | select(.security == true) | .version | parts | select(.[0] == $c[0] and . > $c)]
  | max // empty
  | map(tostring) | join(".")' <<<"$releases" 2>/dev/null) || fail "$index did not answer with a list of releases"
if [[ -n $newest ]]; then
  fail "Node.js $newest is a security release newer than $current, the version of the Dockerfile's node image: move both node image references to $newest or later"
fi
echo "Node.js $current, the version of the Dockerfile's node image, has no newer security release in the ${current%%.*} line"
