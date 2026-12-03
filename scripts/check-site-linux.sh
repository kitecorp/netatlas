#!/usr/bin/env bash
# Runs scripts/check-site.sh on a built site in Ubuntu, pinned by digest in ubuntu-image beside this script, with its
# GNU grep and mawk, and with git, jq and file added in the container: the tools the check was written against. CI's
# site job and pages.yml run the check this way, because CI's runners carry another awk and other releases of grep
# and file, as macOS does; on a Mac this shows before a push what CI will find. The repository, its git data and the
# site are mounted without write access, and the container is removed when it ends. It takes what check-site.sh takes.
set -euo pipefail
if (($# < 1 || $# > 2)); then
  echo "usage: check-site-linux.sh <built site folder> [<site address it was built for>]" >&2
  exit 2
fi
pin="$(dirname "$0")/ubuntu-image"
image=$(cat "$pin" 2>/dev/null) || true
if [[ ! $image =~ ^ubuntu:[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$ ]]; then
  echo "check-site-linux.sh: $pin must hold the Ubuntu image pinned by digest (ubuntu:<release>@sha256:<digest>)" >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
site=$(cd "$1" && pwd)
# check-site.sh asks git for the tracked files, and a worktree keeps its git data in the repository it was added from.
git_data=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)
mounts=(-v "$root:$root:ro" -v "$site:/site:ro")
[[ $git_data == "$root"/* ]] || mounts+=(-v "$git_data:$git_data:ro")
docker run --rm -e LANG=C.UTF-8 "${mounts[@]}" -w "$root" "$image" bash -c '
  DEBIAN_FRONTEND=noninteractive
  { apt-get update && apt-get install -y git jq file; } >/dev/null 2>&1 || { echo "check-site-linux.sh: apt-get could not add git, jq and file" >&2; exit 1; }
  git config --global --add safe.directory "*"
  scripts/check-site.sh /site "$@"' check-site-linux.sh "${@:2}"
