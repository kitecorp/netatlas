#!/usr/bin/env bash
# Creates the GitHub Release for the tag named, through GitHub's REST API with curl and jq, which the runners carry where
# they carry no gh. Its notes are the chart's artifacthub.io/changes, one list item each, which GitHub puts above the
# notes it writes from the merged pull requests: the chart links its "Release notes" to this page, and a change such as
# "uninstall before you upgrade" must be read there. It looks the tag up first and stops unless GitHub has it, because
# the API would otherwise create a missing tag from the default branch; an answer that is not a clear yes or no stops it
# too. The token comes from GH_TOKEN, and the API's address and the repository from GITHUB_API_URL and
# GITHUB_REPOSITORY, which GitHub Actions sets. curl reads the token from a header file that printf, a shell builtin,
# writes, so it is in no process's arguments.
set -euo pipefail
if (($# != 1)); then
  echo "usage: release-github.sh <tag>" >&2
  exit 2
fi
tag=$1
: "${GH_TOKEN:?release-github.sh: GH_TOKEN must hold a token that may create releases}"
: "${GITHUB_REPOSITORY:?release-github.sh: GITHUB_REPOSITORY must name the repository as <owner>/<name>}"
api="${GITHUB_API_URL:-https://api.github.com}/repos/$GITHUB_REPOSITORY"
chart=$(cd "$(dirname "$0")/.." && pwd)/charts/netatlas/Chart.yaml

# The job that runs this installs no yq, so the annotation is read here with bash and jq. Chart.yaml writes it as a
# block (`artifacthub.io/changes: |`) of lines `    - "<change>"`, which ends at the first line that is not blank and is
# indented less. Each change is written in double quotes, as YAML needs for a change that holds ': ', and such a YAML
# string is read as the JSON string it also is. A line in any other form stops the release, naming the line's number,
# rather than leaving a change out of the notes.
if [[ ! -r $chart ]]; then
  echo "::error::cannot read $chart, whose artifacthub.io/changes are the release's notes" >&2
  exit 1
fi
changes=()
inside=false
number=0
while IFS= read -r line || [[ -n $line ]]; do
  number=$((number + 1))
  if [[ $inside == false ]]; then
    [[ $line == '  artifacthub.io/changes: |' ]] && inside=true
    continue
  fi
  [[ $line =~ ^[[:space:]]*$ ]] && continue
  [[ $line =~ ^\ {4} ]] || break
  quoted=${line#    - }
  if [[ $quoted == "$line" || $quoted != \"*\" ]] ||
    ! change=$(jq -r -s 'if length == 1 and (.[0] | type) == "string" then .[0] else error("not one string") end' <<<"$quoted" 2>/dev/null); then
    echo "::error::cannot read the change on line $number of $chart: write each change of artifacthub.io/changes as - \"<change>\"" >&2
    exit 1
  fi
  changes+=("- $change")
done <"$chart"
if ((${#changes[@]} == 0)); then
  echo "::error::$chart lists no change in artifacthub.io/changes, so the release would say nothing of this version" >&2
  exit 1
fi
notes=$(IFS=$'\n' && printf '%s' "${changes[*]}")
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

# --data reads the request from jq and drops its line break. GitHub puts body above the notes it writes ("If body is
# specified, the body will be pre-pended to the automatically generated notes", the REST API's Create a release). It
# answers 201 when it created the release, and otherwise names its reason in the answer's message.
reached=0
created=$(jq -n -c --arg tag "$tag" --arg notes "$notes" '{tag_name: $tag, generate_release_notes: true, body: $notes}' |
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
