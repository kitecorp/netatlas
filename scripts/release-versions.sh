#!/usr/bin/env bash
# Checks that every place naming the version a release publishes names the same one: package.json, the chart's
# version and appVersion, each image of its artifacthub.io/images annotation, which must be the one the release pushes,
# the tag in each address of its artifacthub.io/screenshots annotation, and the version in the docs' commands: each
# `--version` of the chart and each file address on raw.githubusercontent.com, and each tag the docs fetch the Terraform
# example at. A release publishes the image and the chart under one version, and Artifact Hub does not read a version
# of the chart again once it has indexed it, so a place left behind stays wrong there.
# Given the git tag (v<version>), it compares every place with the tag; without one, with package.json, so CI finds a
# disagreement before anyone pushes a tag. It prints the version when every place agrees, and otherwise one error for
# each value that disagrees, on stderr, where GitHub Actions reads ::error:: lines too.
set -euo pipefail
if (($# > 1)); then
  echo "usage: release-versions.sh [v<major>.<minor>.<patch>, the git tag of the release]" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/.." && pwd)
chart=$root/charts/netatlas/Chart.yaml
status=0
fail() {
  echo "::error::$*" >&2
  status=1
}

# The jobs that run this install yq (mikefarah's) first. A value it cannot read stops the check, naming what it could
# not read, rather than reading as no value; yq's own reason, a parse error or a missing yq, follows on the next line.
read_yaml() {
  local what=$1 expression=$2 file=$3 out
  if ! out=$(yq -oy "$expression" "$file" 2>&1); then
    echo "::error::yq could not read $what:" >&2
    echo "$out" >&2
    exit 1
  fi
  printf '%s\n' "$out"
}

package=$(read_yaml package.json '.version' "$root/package.json")
if (($# == 1)); then
  version=${1#v}
  against="the tag is $1"
  [[ $package == "$version" ]] || fail "package.json version is $package where $against"
else
  version=$package
  against="package.json version is $package"
fi

value=$(read_yaml 'Chart.yaml version' '.version' "$chart")
[[ $value == "$version" ]] || fail "Chart.yaml version is $value where $against"
value=$(read_yaml 'Chart.yaml appVersion' '.appVersion' "$chart")
[[ $value == "$version" ]] || fail "Chart.yaml appVersion is $value where $against"

# Each annotation is YAML written inside a string, so it is read twice: the string, then the list in it. yq prints each
# entry after "- ", so an entry with no value is still a line: as a bare empty line at the end of the list, the command
# substitution would drop it, and the entry would pass unchecked.
entries() {
  read_yaml "Chart.yaml $1" "(.annotations[\"$1\"] // \"[]\") | from_yaml | .[] | \"- \" + (.$2 // \"\")" "$chart"
}

# The image the release pushes (release.yml), so an image of another repository disagrees even with the right tag.
pushed=ghcr.io/kitecorp/netatlas:$version
images=$(entries artifacthub.io/images image)
if [[ -z $images ]]; then
  fail "Chart.yaml artifacthub.io/images names no image"
else
  while IFS= read -r entry; do
    image=${entry#- }
    [[ $image == "$pushed" ]] ||
      fail "Chart.yaml artifacthub.io/images names ${image:-an entry with no image} where $against: the release pushes $pushed"
  done <<<"$images"
fi

# Only an address at the release's own tag shows the pictures of that version: another tag shows another version's,
# and a branch moves after the release.
at_tag='^https://raw\.githubusercontent\.com/[^/]+/[^/]+/([^/]+)/'
addresses=$(entries artifacthub.io/screenshots url)
if [[ -z $addresses ]]; then
  fail "Chart.yaml artifacthub.io/screenshots names no address"
else
  while IFS= read -r entry; do
    address=${entry#- }
    [[ $address =~ $at_tag && ${BASH_REMATCH[1]} == "v$version" ]] ||
      fail "Chart.yaml artifacthub.io/screenshots names ${address:-an entry with no url} where $against: each address must be a file at the tag v$version on raw.githubusercontent.com"
  done <<<"$addresses"
fi

# The docs' commands name the release too: the chart a person installs or upgrades to, and the files a person applies
# from the repository, such as the reader access. A command left behind installs another version's chart or applies
# another version's rules. Each hit is file:line:text, from the README, the chart's README and the docs pages.
docs_files=()
# The glob is the repository's, so the check reads the same files from any folder it is run in.
for file in "$root"/README.md "$root"/charts/netatlas/README.md "$root"/docs/*.md; do
  if [[ -f $file ]]; then docs_files+=("${file#"$root/"}"); fi
done
docs_hits() {
  ((${#docs_files[@]} > 0)) || return 0
  (cd "$root" && grep -H -n -o -E "$1" "${docs_files[@]}") || true
}
installs=$(docs_hits 'oci://ghcr\.io/kitecorp/charts/netatlas --version [^[:space:]`]+')
if [[ -z $installs ]]; then
  fail "the docs name no chart version to install"
else
  while IFS= read -r hit; do
    file=${hit%%:*} rest=${hit#*:}
    line=${rest%%:*} named=${rest##* }
    [[ $named == "$version" ]] || fail "$file line $line installs the chart at --version $named where $against"
  done <<<"$installs"
fi
addresses=$(docs_hits 'https://raw\.githubusercontent\.com/kitecorp/netatlas/[^[:space:])`"]+')
if [[ -z $addresses ]]; then
  fail "the docs name no file at a release tag"
else
  while IFS= read -r hit; do
    file=${hit%%:*} rest=${hit#*:}
    line=${rest%%:*} address=${rest#*:}
    [[ $address =~ $at_tag && ${BASH_REMATCH[1]} == "v$version" ]] ||
      fail "$file line $line names $address where $against: each address must be a file at the tag v$version on raw.githubusercontent.com"
  done <<<"$addresses"
fi

# A person applies the Terraform example as the docs fetch it: a clone of the repository at a tag, or that tag fetched
# and checked out in the clone that holds the example's state. At another tag the role gets another version's rules,
# and a branch moves after the release. A command is read whole, whichever order its options are in and over as many
# lines as it is continued on, and named by the line it starts on. Each kind must be named on some page, so a page that
# loses its command fails even while another page keeps the other kind.
# Each line of the docs pages as the shell reads it, file:line:text, with a line that ends in a backslash joined to the
# next.
docs_commands() {
  local file text n start continued
  ((${#docs_files[@]} > 0)) || return 0
  for file in "${docs_files[@]}"; do
    n=0 continued=''
    while IFS= read -r text || [[ -n $text ]]; do
      n=$((n + 1))
      [[ -n $continued ]] || start=$n
      if [[ $text == *\\ ]]; then
        continued+="${text%\\} "
        continue
      fi
      printf '%s:%s:%s\n' "$file" "$start" "$continued$text"
      continued=''
    done <"$root/$file"
  done
}
example_at() {
  local file=$1 line=$2 named=${3%%\`*}
  [[ $named == "v$version" ]] || fail "$file line $line fetches the Terraform example at $named where $against: the example must be the one at the tag v$version"
}
clones=0 fetches=0
commands=$(docs_commands | grep -E 'git (clone|fetch) ' || true)
while IFS= read -r command; do
  [[ -n $command ]] || continue
  file=${command%%:*} rest=${command#*:}
  line=${rest%%:*} text=${rest#*:}
  # Each command of the line on its own line, so a word is read only in the command it belongs to.
  parts=${text//&&/$'\n'}
  while IFS= read -r part; do
    read -r -a words <<<"$part"
    if [[ $part == *'git clone '* && $part == *kitecorp/netatlas* ]]; then
      tags=0
      for ((i = 0; i < ${#words[@]}; i++)); do
        case ${words[i]} in
          --branch=*) example_at "$file" "$line" "${words[i]#--branch=}" ;;
          --branch | -b) example_at "$file" "$line" "${words[i + 1]-}" ;;
          *) continue ;;
        esac
        tags=$((tags + 1))
      done
      # A clone that names no tag has its own error, so it counts as a clone named.
      clones=$((clones + 1))
      ((tags > 0)) || fail "$file line $line clones kitecorp/netatlas with no tag where $against: the example must be the one at the tag v$version"
    # A checkout or switch is read only on a line that fetches: elsewhere it is a person's own work, such as a branch
    # for a change. Its last word is what it checks out.
    elif [[ $text == *'git fetch '* ]]; then
      if [[ $part == *'git fetch '* ]]; then
        for ((i = 0; i < ${#words[@]}; i++)); do
          [[ ${words[i]} == tag ]] || continue
          example_at "$file" "$line" "${words[i + 1]-}"
          fetches=$((fetches + 1))
        done
      elif [[ $part == *'git checkout '* || $part == *'git switch '* ]]; then
        example_at "$file" "$line" "${words[${#words[@]} - 1]}"
        fetches=$((fetches + 1))
      fi
    fi
  done <<<"$parts"
done <<<"$commands"
# The example's path at a ref, as terraform init -from-module takes it, is read too, so it cannot name another tag. It
# counts as neither kind: main.tf reads the chart's rules from the repository around the example, so the docs give it
# in a clone.
while IFS= read -r hit; do
  [[ -n $hit ]] || continue
  file=${hit%%:*} rest=${hit#*:}
  example_at "$file" "${rest%%:*}" "${hit##*ref=}"
done <<<"$(docs_hits 'examples/terraform/eks-access\?ref=[^[:space:]"&`]+')"
((clones > 0)) || fail "the docs name no tag to clone the Terraform example at"
((fetches > 0)) || fail "the docs name no tag to fetch the Terraform example at"

((status == 0)) && echo "$version"
exit "$status"
