#!/usr/bin/env bash
# Builds netatlas and installs it with its chart in atlas-a, reading atlas-a with its own ServiceAccount. atlas-b is in
# the values as a cluster added on the page, which the journeys' global setup adds on every run with kind's admin
# kubeconfig, so no token goes from one cluster to the other here.
set -euo pipefail

cd "$(dirname "$0")/../.."

IMAGE=netatlas:e2e
GENERATED=e2e/.generated

# 1. The values, with atlas-b's Prometheus NodePort at atlas-b's address on the kind network, which atlas-a's pods
# reach. And the battery's password, made once for this machine in a git-ignored file only its owner reads, so none is
# written in the repository; the sign-in setup of the kind journeys (playwright.kind.config.ts) reads the same file. A
# file already there is kept, so a run against an install made earlier signs in with that install's password.
ATLAS_B_IP=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' atlas-b-control-plane)
mkdir -p "$GENERATED"
sed -e "s|ATLAS_B_IP|$ATLAS_B_IP|g" e2e/values.template.yaml > "$GENERATED/values.yaml"
node scripts/e2e/test-password.mjs "$GENERATED/login-password"

# 2. The image, built by build-image.sh and loaded into atlas-a, and the chart. --set-file reads the password
# from its file, so it is in no command line. The build annotation rolls the pod on every install, so a rebuilt
# image with the same tag is the one that runs. --create-namespace, because nothing else makes netatlas's namespace
# in a fresh atlas-a.
bash scripts/e2e/build-image.sh
kind load docker-image "$IMAGE" --name atlas-a
# Helm refuses to install a chart whose dependency is missing from charts/, which git ignores, even with Kubescape off,
# and this script also runs on its own after a code change. Fetched and checked as kubescape.sh fetches and checks it,
# for its reasons.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
helm upgrade --install netatlas charts/netatlas --kube-context kind-atlas-a --namespace netatlas --create-namespace \
  --values "$GENERATED/values.yaml" \
  --set-file login.password="$GENERATED/login-password" \
  --set image.repository=netatlas --set image.tag=e2e --set image.pullPolicy=Never \
  --set-string podAnnotations.build="$(date -u +%Y%m%dT%H%M%SZ)" \
  --wait --timeout 300s
