#!/usr/bin/env bash
# Builds netatlas's image from the working tree as netatlas:e2e, the image the kind battery installs: install.sh runs
# this before it loads the image into atlas-a and installs the chart with image.repository netatlas and image.tag e2e,
# and ambient.sh does the same for the ambient cluster. --load puts the image into docker, where kind load reads it,
# also when the builder in use is a BuildKit container, as in CI, where the BuildKit inside docker is too old for the
# Dockerfile.
set -euo pipefail

cd "$(dirname "$0")/../.."

docker buildx build --load --tag netatlas:e2e .
