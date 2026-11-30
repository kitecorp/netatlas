#!/usr/bin/env bash
# Installs Istio in the cluster of the kube context given as the one argument: atlas-b for the kind battery (up.sh), and
# the node agent's cluster (node-agent.sh). Run it before the workloads that get sidecars, so their pods start after
# the injection label. Low requests let a cluster fit on a CI runner. Safe to rerun: both charts are upgraded in place.
set -euo pipefail

CONTEXT=${1:?usage: istio.sh <kube context>}
ISTIO_VERSION=1.32.0
ISTIO_CHARTS=https://blob.istio.io/istio-release/charts

kubectl --context "$CONTEXT" create namespace istio-system --dry-run=client -o yaml | kubectl --context "$CONTEXT" apply -f -
helm upgrade --install istio-base base --kube-context "$CONTEXT" --namespace istio-system \
  --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" --set defaultRevision=default --wait
helm upgrade --install istiod istiod --kube-context "$CONTEXT" --namespace istio-system \
  --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" \
  --set autoscaleEnabled=false \
  --set resources.requests.cpu=100m --set resources.requests.memory=256Mi \
  --set global.proxy.resources.requests.cpu=10m --set global.proxy.resources.requests.memory=32Mi \
  --wait
