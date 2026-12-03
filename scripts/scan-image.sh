#!/usr/bin/env bash
# Builds the image of each platform the release publishes from the working tree and scans what Trivy can read in it:
# the Alpine packages, from Alpine's list of installed packages, and the server's npm packages, from their package.json
# files. It fails when either image holds a HIGH or CRITICAL vulnerability that has a fixed version in one of them;
# findings with no fix yet are left out, since no change here can remove them. It also fails when Trivy reads no Alpine
# packages, because a scan that cannot see them passes whatever they hold, and when they include Alpine's package
# manager or busybox, the shell.
# node itself is in neither list, and Trivy's documentation reads versions only from Go and Rust programs, so
# node-security-release.sh beside this script checks node's version against Node.js's own list of releases.
# The scanner is Trivy, the one Artifact Hub runs for the security report on the chart's listing, so this check and
# that report count the same findings. Its release is pinned in trivy-image beside this script by version and digest.
# Trivy 0.69.4 and the Docker Hub tags 0.69.5 and 0.69.6 were published by an attacker in March 2026
# (GHSA-69fq-xp46-6x23): before the pin moves, check the new release's signature as Trivy's documentation says
# (cosign verify, with the identity of its release workflow), and pin the digest that check names.
# CI runs it after the build of both platforms, and the release before it pushes the image; each build here takes its
# layers from that build's cache.
set -euo pipefail
# An empty or unpinned file would otherwise reach docker run and pull whatever the tag points to now.
pin="$(dirname "$0")/trivy-image"
image=$(cat "$pin" 2>/dev/null) || true
if [[ ! $image =~ ^[^[:space:]@]+:[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$ ]]; then
  echo "scan-image.sh: $pin must hold the Trivy image tagged with its version and pinned by digest (<image>:<major>.<minor>.<patch>@sha256:<digest>)" >&2
  exit 1
fi
# Without jq the report below could not be read, and that would read as a scan that found no Alpine packages.
if ! command -v jq >/dev/null; then
  echo "scan-image.sh: jq is needed to read Trivy's report" >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/images" "$work/cache" "$work/reports"

# The names of the Alpine packages in report $1 built from Alpine's source $2. Alpine builds more than one package from
# one source, so each package is read by its source's name as well as its own. A report jq cannot read has failed the
# check that Alpine packages were read already.
built_from() {
  jq -r --arg source "$2" '[.Results[]? | select(.Class == "os-pkgs") | .Packages[]? |
    select(.Name == $source or .SrcName == $source) | .Name] | unique | join(", ")' "$1" || true
}

# The platforms release.yml publishes. Given an archive, Trivy ignores --platform and reads the first image in it, so
# each platform is built into an archive of its own.
status=0
for platform in linux/amd64 linux/arm64; do
  name=${platform//\//-}
  echo "Scanning the $platform image"
  docker buildx build --quiet --platform "$platform" --output "type=docker,dest=$work/images/$name.tar" "$root" >/dev/null
  # Trivy runs as the caller, so its cache, which the second scan reuses, and its report belong to the caller on a Linux
  # host too. It sends no usage data and asks for no version notice: the only download is the vulnerability database.
  # Trivy exits 1 when it cannot scan, so a finding exits 2 and the two read differently. The report lists every package
  # it read, which is how the check below knows the Alpine packages were read.
  scan=0
  docker run --rm --user "$(id -u):$(id -g)" \
    --volume "$work/images:/images:ro" --volume "$work/cache:/cache" --volume "$work/reports:/reports" \
    "$image" image --input "/images/$name.tar" --cache-dir /cache \
    --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 2 \
    --format json --list-all-pkgs --output "/reports/$name.json" \
    --no-progress --disable-telemetry --skip-version-check || scan=$?
  if ((scan != 0 && scan != 2)); then
    echo "::error::Trivy could not scan the $platform image (exit status $scan); its log above says why" >&2
    status=1
    continue
  fi
  report=$work/reports/$name.json
  read_os=yes
  if ! jq -e 'any(.Results[]?; .Class == "os-pkgs" and ((.Packages // []) | length) > 0)' "$report" >/dev/null; then
    echo "::error::Trivy read no Alpine packages in the $platform image, so none of them was checked" >&2
    status=1
    read_os=no
  fi
  # The server never runs Alpine's package manager, and it and the libraries only it needs held every finding of
  # Artifact Hub's report on the image of 0.5.0: the Dockerfile takes it out, and apk takes those libraries with it. A
  # node image or a change that brings it back fails here, whether or not its libraries have a finding yet. Its library,
  # libapk, is the package that needs those libraries, and only its source's name finds it.
  manager=$(built_from "$report" apk-tools)
  if [[ -n $manager ]]; then
    echo "::error::the $platform image holds Alpine's package manager (packages built from apk-tools: $manager), which the server never runs; the Dockerfile's files stage removes it" >&2
    status=1
  fi
  # The server starts no program but node, and busybox, the shell, held the finding of the image's scan on 3 December
  # 2026, whose fix was in no published node or Alpine image: the Dockerfile takes it out. apk keeps busybox, with no
  # error, while a package that stays needs it, so a node image or a change that brings it back fails here, whether or
  # not it has a finding yet.
  shell=$(built_from "$report" busybox)
  if [[ -n $shell ]]; then
    echo "::error::the $platform image holds a shell (packages built from busybox: $shell), which the server never runs; the Dockerfile's files stage removes it" >&2
    status=1
  fi
  if ((scan == 2)); then
    jq -r '.Results[]? | .Target as $target | .Vulnerabilities[]? |
      "\(.Severity) \(.VulnerabilityID) in \(.PkgName) \(.InstalledVersion), fixed in \(.FixedVersion) (\(.PkgPath // $target))"' "$report"
    echo "::error::the $platform image holds a HIGH or CRITICAL vulnerability that has a fixed version; the lines above name each" >&2
    status=1
  # After the package manager's or the shell's error the platform's image has failed, so no line says it passed.
  elif [[ $read_os == yes && -z $manager && -z $shell ]]; then
    echo "The $platform image's Alpine and npm packages hold no HIGH or CRITICAL vulnerability that has a fixed version"
  fi
done
exit "$status"
