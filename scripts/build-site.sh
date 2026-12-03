#!/usr/bin/env bash
# Builds the site into the folder named: the landing page and the docs index from site/layouts, the pages under docs/,
# the privacy note from site/privacy.md, the pictures under docs/screenshots/, the demo videos under docs/demo/, the
# style sheet, fonts and icon under site/static, and each
# page's title and description and the demo's lengths from site/data (site/hugo.toml says how), with the Hugo release
# pinned in hugo-image beside this script. The landing page reads the chart's version from
# charts/netatlas/, and every footer the README's Made by section. The repository is mounted without write access, so a build
# changes nothing in it: Hugo keeps the smaller copies of the pictures it makes in its cache in the container. Links to
# files the site does not publish lead to them on GitHub at the commit checked out. The site's address is baseURL in
# site/hugo.toml, the root of the site's domain, or the address given after the folder, which every absolute address
# the build writes then names; that one may be under a path, since every link between pages is relative.
# scripts/check-site.sh checks what it built, given the same address.
set -euo pipefail
if (($# < 1 || $# > 2)); then
  echo "usage: build-site.sh <output folder> [<site address, https://<host>/ or https://<host>/<path>/>]" >&2
  exit 2
fi
address=()
if (($# == 2)); then
  if [[ ! $2 =~ ^https://[^[:space:]/]+/([^[:space:]]*/)?$ ]]; then
    echo "build-site.sh: the site address must be https://<host>/ or https://<host>/<path>/, not $2" >&2
    exit 2
  fi
  address=(--baseURL "$2")
fi
# An empty file would otherwise reach docker run and read as Hugo failing to build.
pin="$(dirname "$0")/hugo-image"
image=$(cat "$pin" 2>/dev/null) || true
if [[ ! $image =~ ^[^[:space:]@]+:v[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$ ]]; then
  echo "build-site.sh: $pin must hold the Hugo image tagged with its version and pinned by digest (<image>:v<major>.<minor>.<patch>@sha256:<digest>)" >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
# Hugo reads {{< and {{% as the start of its own shortcode anywhere in Markdown it renders, in a code block too, and
# the first text of a page as front matter when it starts with -, +, { or #+: it refuses a line that is not its
# delimiter and drops the text up to the closing one. GitHub shows each as written. The pages under docs/ and the
# privacy note, site/privacy.md, are built as they are, and every footer renders a section of the README, so a page or a
# README that holds a shortcode, or a page that would start with front matter, is refused here, before Hugo runs, with
# the line that holds it.
found=$(cd "$root" && {
  grep -n -H -F -e '{{<' -e '{{%' README.md docs/*.md site/privacy.md | sed 's/^/shortcode:/' || true
  awk 'FNR == 1 { looking = 1 } looking && /[^[:space:]]/ { looking = 0; if (/^[[:space:]]*([-+{]|#\+)/) print "front matter:" FILENAME ":" FNR ":" $0 }' docs/*.md site/privacy.md
}) || true
if [[ -n $found ]]; then
  while IFS= read -r line; do
    kind=${line%%:*} rest=${line#*:}
    file=${rest%%:*} rest=${rest#*:}
    if [[ $kind == shortcode ]]; then
      reading="the start of a shortcode in {{< or {{%, even in a code block"
    else
      reading="the start of the page as front matter"
    fi
    echo "build-site.sh: $file line ${rest%%:*} holds \"${rest#*:}\": Hugo would read $reading, where GitHub shows the text as written" >&2
  done <<<"$found"
  exit 1
fi
# The folder must hold this build alone, so no file of an earlier build is checked or published with it, and it is never
# emptied here, so naming the wrong folder cannot delete anything.
mkdir -p "$1"
if [[ -n $(ls -A "$1") ]]; then
  echo "build-site.sh: $1 is not empty; name an empty or new folder" >&2
  exit 1
fi
out=$(cd "$1" && pwd)
commit=$(git -C "$root" rev-parse HEAD)
# Hugo runs as the caller's user, so the files it writes belong to the caller on a Linux host too, with its cache in the
# container, which that user can write. The image's entrypoint is skipped: it runs npm install when the folder holds a
# package.json. A warning, such as a page Hugo found no template for, fails the build.
docker run --rm --user "$(id -u):$(id -g)" --entrypoint hugo --workdir /project \
  --volume "${root}:/project:ro" --volume "${out}:/site" \
  --env HUGO_PARAMS_COMMIT="$commit" --env HUGO_CACHEDIR=/tmp/hugo-cache \
  "$image" build --config site/hugo.toml --destination /site --panicOnWarning ${address[@]+"${address[@]}"}
