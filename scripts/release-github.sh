#!/usr/bin/env bash
# Creates the GitHub Release for the tag named, with the notes GitHub writes from the merged pull requests, through
# GitHub's REST API with curl and jq, which the runners carry where they carry no gh. It looks the tag up first and stops
# unless GitHub has it, because the API would otherwise create a missing tag from the default branch; an answer that
# is not a clear yes or no stops it too. The token comes from GH_TOKEN, and the API's address and the repository from
# GITHUB_API_URL and GITHUB_REPOSITORY, which GitHub Actions sets. curl reads the token from a header file that printf,
# a shell builtin, writes, so it is in no process's arguments.
set -euo pipefail
if (($# != 1)); then
  echo "usage: release-github.sh <tag>" >&2
  exit 2
fi
tag=$1
: "${GH_TOKEN:?release-github.sh: GH_TOKEN must hold a token that may create releases}"
: "${GITHUB_REPOSITORY:?release-github.sh: GITHUB_REPOSITORY must name the repository as <owner>/<name>}"
api="${GITHUB_API_URL:-https://api.github.com}/repos/$GITHUB_REPOSITORY"
headers() { printf 'Authorization: Bearer %s\nAccept: application/vnd.github+json\nX-GitHub-Api-Version: 2022-11-28\n' "$GH_TOKEN"; }
# Each call gets 10 seconds to connect and 60 in all, so a GitHub that stops answering fails the step in a minute, not
# at the job's time limit. curl prints nothing itself: a failure is named below with curl's exit status (7 when nothing
# answers the connection, 28 when the time runs out).
github() { curl --silent --connect-timeout 10 --max-time 60 --header @<(headers) "$@"; }
answer=$(mktemp)
trap 'rm -f "$answer"' EXIT

reached=0
found=$(github --output "$answer" --write-out '%{http_code}' "$api/git/ref/tags/$tag") || reached=$?
if ((reached != 0)); then
  echo "::error::cannot tell whether $tag is a tag on GitHub: curl could not reach GitHub (exit status $reached)" >&2
  exit 1
fi
case $found in
  200) ;;
  404)
    echo "::error::$tag is not a tag on GitHub, so no release is made for it" >&2
    exit 1
    ;;
  *)
    echo "::error::cannot tell whether $tag is a tag on GitHub: GitHub answered $found" >&2
    exit 1
    ;;
esac

# --data reads the request from jq and drops its line break. GitHub answers 201 when it created the release, and
# otherwise names its reason in the answer's message.
reached=0
created=$(jq -n -c --arg tag "$tag" '{tag_name: $tag, generate_release_notes: true}' |
  github --output "$answer" --write-out '%{http_code}' --header 'Content-Type: application/json' --data @- "$api/releases") ||
  reached=$?
if ((reached != 0)); then
  echo "::error::GitHub did not create the release for $tag: curl could not reach GitHub (exit status $reached)" >&2
  exit 1
fi
if [[ $created != 201 ]]; then
  reason=$(jq -r '.message // empty' "$answer" 2>/dev/null) || reason=
  echo "::error::GitHub did not create the release for $tag: GitHub answered $created${reason:+, $reason}" >&2
  exit 1
fi
echo "Created the release $(jq -r .html_url "$answer")"
