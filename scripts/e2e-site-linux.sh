#!/usr/bin/env bash
# Runs the site's browser tests (npm run e2e:site) on a built site in Playwright's own image, pinned by its release and
# digest in playwright-image beside this script: Ubuntu with that release's Chromium and WebKit and every library they
# need. CI's site job runs them this way, because Playwright installs no library and runs no WebKit on the Linux of
# CI's runners, and anyone with docker can run them the same way. The image's release must be the @playwright/test
# release npm ci installed: Playwright checks that itself and names both when they differ. The tests use the
# repository's node_modules as they are, since the test runner is plain JavaScript, so an install made on macOS serves
# too. The site is mounted at its own path with :ro, so SITE_DIR names the same folder in the container as outside it,
# and the tests run as the caller, so the reports they write in the repository belong to the caller. Arguments after
# the folder go to playwright test, to run one file or one project.
set -euo pipefail
if (($# < 1)); then
  echo "usage: e2e-site-linux.sh <built site folder> [<playwright test arguments>...]" >&2
  exit 2
fi
# An empty or unpinned file would otherwise reach docker run and pull whatever the tag points to now.
pin="$(dirname "$0")/playwright-image"
image=$(cat "$pin" 2>/dev/null) || true
if [[ ! $image =~ ^mcr\.microsoft\.com/playwright:v[0-9]+\.[0-9]+\.[0-9]+-[a-z]+@sha256:[0-9a-f]{64}$ ]]; then
  echo "e2e-site-linux.sh: $pin must hold Playwright's image tagged with its release and pinned by digest (mcr.microsoft.com/playwright:v<major>.<minor>.<patch>-<ubuntu>@sha256:<digest>)" >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
site=$(cd "$1" && pwd)
# --init reaps the browsers' child processes and --ipc=host gives Chromium the shared memory it needs, as Playwright's
# page on its image asks. The caller's user has no home in the image, so HOME is a folder every user can write. npx
# would otherwise end with a notice that a newer npm exists, which says nothing about the tests. --no makes npx stop
# when node_modules holds no playwright, where it would fetch the newest release from npm and run that.
docker run --rm --init --ipc=host --user "$(id -u):$(id -g)" \
  -v "$root:$root" -v "$site:$site:ro" -w "$root" \
  -e HOME=/tmp -e CI -e SITE_DIR="$site" -e npm_config_update_notifier=false \
  "$image" npx --no playwright test --config playwright.site.config.ts "${@:2}"
