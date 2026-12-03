#!/usr/bin/env bash
# Checks that every place naming the version a release publishes names the same one: package.json, the chart's
# version and appVersion, netatlas's image in its artifacthub.io/images annotation, which must be the one the release
# pushes, the tag in each address of its artifacthub.io/screenshots annotation and in the address of its icon, and the
# version in the docs' commands: each `--version` of the chart and each file address on raw.githubusercontent.com,
# each tag the docs fetch the Terraform example at, the version the docs' prose names netatlas at in the two forms
# read below, and the tag of netatlas's image and the appVersion the docs name. A release publishes the image and the chart under one version, and Artifact Hub does not read a
# version of the chart again once it has indexed it, so a place left behind stays wrong there. It also checks that the
# annotation's oauth2-proxy entry names its image by tag and digest, that its other images are Kubescape's, and that
# every place naming Kubescape's chart names the version the chart depends on.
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

# The entry named netatlas is the image the release pushes (release.yml), so an image of another repository disagrees
# even with the right tag. The entry named oauth2-proxy is the image the chart runs beside netatlas with login.type
# proxy, which values.yaml pins by tag and digest where Dependabot moves both; it is held to that form, so a copy that
# lost its digest fails here. Every other entry is an image of Kubescape's chart, which the chart installs when Kubescape
# is on. This check runs before the release sets Helm up, so it cannot render the chart: it holds those entries only to
# their registries, and the chart test holds them to the render. An entry with no image is held to netatlas's, so its
# error names the one image every listing must name. The names and the images are read in the same order, an entry a
# line each.
pushed=ghcr.io/kitecorp/netatlas:$version
kubescape_registry=quay.io/kubescape/
proxy_pinned='^quay\.io/oauth2-proxy/oauth2-proxy:[A-Za-z0-9_][A-Za-z0-9_.-]*@sha256:[0-9a-f]{64}$'
names=$(entries artifacthub.io/images name)
images=$(entries artifacthub.io/images image)
if [[ -z $images ]]; then
  fail "Chart.yaml artifacthub.io/images names no image"
else
  # A listing of Kubescape's images alone would pass every entry and leave out the one image the release pushes.
  named_netatlas=0
  while IFS= read -r name <&3 && IFS= read -r image <&4; do
    name=${name#- } image=${image#- }
    [[ $name != netatlas ]] || named_netatlas=$((named_netatlas + 1))
    if [[ $name == oauth2-proxy && -n $image ]]; then
      [[ $image =~ $proxy_pinned ]] ||
        fail "Chart.yaml artifacthub.io/images names $image for oauth2-proxy where $against: oauth2-proxy's entry must be quay.io/oauth2-proxy/oauth2-proxy with a tag and a sha256 digest"
    elif [[ $name != netatlas && -n $image ]]; then
      [[ $image == "$kubescape_registry"* ]] ||
        fail "Chart.yaml artifacthub.io/images names $image where $against: an image other than netatlas and oauth2-proxy must be one of Kubescape's, under $kubescape_registry"
    elif [[ $image != "$pushed" ]]; then
      fail "Chart.yaml artifacthub.io/images names ${image:-an entry with no image} where $against: the release pushes $pushed"
    fi
  done 3<<<"$names" 4<<<"$images"
  ((named_netatlas > 0)) || fail "Chart.yaml artifacthub.io/images names no entry named netatlas where $against: the release pushes $pushed"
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
# The chart's icon is read the same way: Artifact Hub downloads it when it indexes a version, so it must be the file at
# that version's tag. A chart with no icon shows none there.
icon=$(read_yaml 'Chart.yaml icon' '.icon // ""' "$chart")
if [[ -z $icon ]]; then
  fail "Chart.yaml names no icon where $against: the icon must be a file at the tag v$version on raw.githubusercontent.com"
elif [[ ! $icon =~ $at_tag || ${BASH_REMATCH[1]} != "v$version" ]]; then
  fail "Chart.yaml icon is $icon where $against: the icon must be a file at the tag v$version on raw.githubusercontent.com"
fi

# The docs' commands name the release too: the chart a person installs or upgrades to, and the files a person applies
# from the repository, such as Kubescape's CRDs. A command left behind installs another version's chart or applies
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

# A page that says which netatlas it describes names the release in its prose too, and a page left behind there
# describes another release. Two forms are read as the release's own: the chart's address in backticks followed by
# ", version" and the version in backticks, as the install page lists what a release publishes, and a line that starts
# with netatlas, a space, the version and a space, the page's subject ("netatlas 0.4.0 shows"). A version anywhere else
# names an earlier release on purpose and is not read: after before, from or of ("set up before 0.4.0"), inside a
# sentence ("A cluster that netatlas 0.3.1 set up"), in the README's history lines ("0.3.0 adds"), and in the
# possessive the chart's refusal quotes ("netatlas 0.4.0's defaults"), which stays true in every later release and which
# the line's start keeps out: the version there is followed by an apostrophe, not a space.
release_subject='^netatlas ([0-9][0-9A-Za-z.+-]*) '
release_listed='`oci://ghcr\.io/kitecorp/charts/netatlas`, version `([^`[:space:]]+)`'
# The install page also names the image the release pushes, and the chart's appVersion, which an empty image tag means,
# so a page left behind there names another release's image. netatlas's image is read by its address and tag anywhere
# in a line, the tag ending before a sentence's full stop; another image is not read, the chart repository's own
# ghcr.io/kitecorp/charts/netatlas among them. The appVersion is read as the first text in backticks after the word on
# the same line, when that text starts with a digit: the chart's README names the appVersion beside `IfNotPresent`, a
# word, which is not read.
image_named='ghcr\.io/kitecorp/netatlas:([A-Za-z0-9_.-]*[A-Za-z0-9_-])'
app_version_named='appVersion[^`]*`([0-9][^`[:space:]]*)`'
# <pattern whose first group is a version>, <the words before the version in the error>, [<the words after its against>]:
# every docs line the pattern reads fails when the version is not the release's, named by its file and line.
docs_name_the_release() {
  local pattern=$1 before=$2 after=${3-} hit file rest line text
  while IFS= read -r hit; do
    [[ -n $hit ]] || continue
    file=${hit%%:*} rest=${hit#*:}
    line=${rest%%:*} text=${rest#*:}
    [[ $text =~ $pattern ]] || continue
    [[ ${BASH_REMATCH[1]} == "$version" ]] || fail "$file line $line names $before${BASH_REMATCH[1]} where $against$after"
  done <<<"$(docs_hits "$pattern")"
}
docs_name_the_release "$release_subject" 'netatlas '
docs_name_the_release "$release_listed" 'netatlas '
docs_name_the_release "$image_named" 'ghcr.io/kitecorp/netatlas:' ": the release pushes $pushed"
docs_name_the_release "$app_version_named" "the chart's appVersion "

# A person applies the Terraform example as the docs fetch it: a clone of the repository at a tag, or that tag fetched
# and checked out in the clone that holds the example's state. At an older tag the example makes its own ClusterRole,
# which the chart's access mode cannot install over, and a branch moves after the release. A command is read whole,
# whichever order its options are in and over as many lines as it is continued on, and named by the line it starts on.
# Each kind must be named on some page, so a page that loses its command fails even while another page keeps the other
# kind.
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
  # Each command of the line on its own line, so a word counts only in the command it belongs to.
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
    # A checkout or switch counts only on a line that fetches: elsewhere it is a person's own work, such as a branch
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
# counts as neither kind, because the docs give the example in a clone.
while IFS= read -r hit; do
  [[ -n $hit ]] || continue
  file=${hit%%:*} rest=${hit#*:}
  example_at "$file" "${rest%%:*}" "${hit##*ref=}"
done <<<"$(docs_hits 'examples/terraform/eks-access\?ref=[^[:space:]"&`]+')"
((clones > 0)) || fail "the docs name no tag to clone the Terraform example at"
((fetches > 0)) || fail "the docs name no tag to fetch the Terraform example at"

# The package builds in Kubescape's chart at the version of Chart.yaml's dependency, so every other place that names
# Kubescape's chart must name that version: Chart.lock, which helm dependency update writes from Chart.yaml, the first
# line of the CRDs file a person applies before turning Kubescape on, which scripts/kubescape-crds.sh writes, and
# KUBESCAPE_CHART in src/model/kubescape.ts, the chart a page tells a Kubescape that serves no profiles this release was
# tested with. A hand edit of Chart.yaml leaves the lock behind, and a Dependabot pull request moves the chart's files but
# never the CRDs file or the constant. With no dependency there is nothing to compare, and any of them would pass.
kubescape_version='.dependencies[] | select(.name == "kubescape-operator") | .version'
kubescape=$(read_yaml "Chart.yaml's dependency kubescape-operator" "$kubescape_version" "$chart")
kubescape_in() {
  local file=$1 named=$2
  [[ $named == "$kubescape" ]] ||
    fail "$file names Kubescape's chart ${named:-with no version} where Chart.yaml's dependency is $kubescape"
}
if [[ -z $kubescape ]]; then
  fail "Chart.yaml names no dependency kubescape-operator"
else
  # Each file is read in an assignment of its own: inside a command's argument, a read that failed would pass as no
  # version instead of stopping the check.
  value=$(read_yaml "Chart.lock's kubescape-operator" "$kubescape_version" "$root/charts/netatlas/Chart.lock")
  kubescape_in Chart.lock "$value"
  crds=deploy/kubescape-crds.yaml
  header="^# Kubescape's CRDs from its chart kubescape-operator ([^,[:space:]]+),"
  first=$(head -n 1 "$root/$crds")
  value=''
  if [[ $first =~ $header ]]; then value=${BASH_REMATCH[1]}; fi
  kubescape_in "$crds" "$value"
  # A constant renamed or moved is a file with no such line, which names no version, so the check fails for it too.
  model=src/model/kubescape.ts
  constant="^export const KUBESCAPE_CHART = '([^'[:space:]]+)';\$"
  value=''
  while IFS= read -r line; do
    if [[ $line =~ $constant ]]; then
      value=${BASH_REMATCH[1]}
      break
    fi
  done <"$root/$model"
  kubescape_in "$model" "$value"
  # The docs tell a person which Kubescape this release was tested with and give the command that installs Kubescape's
  # own chart, for a cluster that keeps its own Kubescape. A version left behind there installs a Kubescape this release
  # was not tested with. Each is read as the page writes it: the sentence names `kubescape-operator`, version <v>, and
  # the command names the chart kubescape-operator as a word of its own, so the value kubescape-operator.enabled in the
  # command that installs netatlas's chart is not read as one. A page that names no Kubescape version passes.
  tested='`kubescape-operator`, version ([^,[:space:]`]+)'
  installs_kubescape='(^|[[:space:]])kubescape-operator([[:space:]]|$)'
  named_version='--version[=[:space:]]+([^[:space:]`]+)'
  while IFS= read -r command; do
    [[ -n $command ]] || continue
    file=${command%%:*} rest=${command#*:}
    line=${rest%%:*} text=${rest#*:}
    if [[ $text =~ $tested ]]; then
      named=${BASH_REMATCH[1]}
    elif [[ $text =~ $installs_kubescape && $text =~ $named_version ]]; then
      named=${BASH_REMATCH[1]}
    else
      continue
    fi
    [[ $named == "$kubescape" ]] ||
      fail "$file line $line names Kubescape's chart $named where Chart.yaml's dependency is $kubescape"
  done <<<"$(docs_commands | grep -e 'kubescape-operator' || true)"
fi

((status == 0)) && echo "$version"
exit "$status"
