#!/usr/bin/env bash
# Installs Istio in the cluster of the kube context given as the first argument: atlas-b for the kind battery (up.sh),
# and the node agent's cluster (node-agent.sh), each with sidecars. Run it before the workloads that get sidecars, so
# their pods start after the injection label. Low requests let a cluster fit on a CI runner. Safe to rerun: every chart
# is upgraded in place.
#
# With ambient as the second argument it installs ambient mode instead, for the ambient cluster (ambient.sh), in the
# order of Istio 1.32's page "Install with Helm" for ambient mode (https://istio.io/v1.32/docs/ambient/install/helm/):
# base, the Gateway API's CRDs, istiod and the CNI node agent with the ambient profile, then ztunnel. Without it nothing
# of that runs, so atlas-b and the node agent's cluster get what they always got.
set -euo pipefail

CONTEXT=${1:?usage: istio.sh <kube context> [ambient]}
MODE=${2:-}
if [ -n "$MODE" ] && [ "$MODE" != ambient ]; then
  echo "usage: istio.sh <kube context> [ambient]" >&2
  exit 2
fi
ISTIO_VERSION=1.32.0
ISTIO_CHARTS=https://blob.istio.io/istio-release/charts
# The Gateway API release that Istio 1.32's ambient Helm page installs, and its experimental channel, as that page names
# it. The file is checked against this sha256 before kubectl reads it: the release's tag names the version, not the
# bytes. Measured on two separate downloads, the same as the digest GitHub's API gives for the release's asset.
GATEWAY_API_CRDS=https://github.com/kubernetes-sigs/gateway-api/releases/download/v1.6.1/experimental-install.yaml
GATEWAY_API_SHA256=d7fa77650e4ef28fca0411536fcb5e237deb4d50301cfded3be49d9a1b7bbd02

kubectl --context "$CONTEXT" create namespace istio-system --dry-run=client -o yaml | kubectl --context "$CONTEXT" apply -f -
helm upgrade --install istio-base base --kube-context "$CONTEXT" --namespace istio-system \
  --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" --set defaultRevision=default --wait

if [ "$MODE" = ambient ]; then
  # A waypoint is a Gateway, and Istio's page installs the CRDs before istiod.
  crds=$(mktemp)
  trap 'rm -f "$crds"' EXIT
  curl --fail --silent --show-error --location "$GATEWAY_API_CRDS" --output "$crds"
  # GNU coreutils writes sha256sum, which the runners' Linux carries; a Mac without it has shasum.
  if command -v sha256sum >/dev/null 2>&1; then
    measured=$(sha256sum <"$crds")
  else
    measured=$(shasum -a 256 <"$crds")
  fi
  measured=${measured%% *}
  if [ "$measured" != "$GATEWAY_API_SHA256" ]; then
    echo "istio.sh: $GATEWAY_API_CRDS has the sha256 $measured, where this script names $GATEWAY_API_SHA256" >&2
    exit 1
  fi
  kubectl --context "$CONTEXT" apply --server-side -f "$crds"
  kubectl --context "$CONTEXT" wait --for=condition=Established --timeout=60s \
    crd/gatewayclasses.gateway.networking.k8s.io crd/gateways.gateway.networking.k8s.io
fi

# In ambient mode istiod gets --set profile=ambient; with one argument the line is the one it always was.
helm upgrade --install istiod istiod --kube-context "$CONTEXT" --namespace istio-system \
  --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" ${MODE:+--set "profile=$MODE"} \
  --set autoscaleEnabled=false \
  --set resources.requests.cpu=100m --set resources.requests.memory=256Mi \
  --set global.proxy.resources.requests.cpu=10m --set global.proxy.resources.requests.memory=32Mi \
  --wait

if [ "$MODE" = ambient ]; then
  helm upgrade --install istio-cni cni --kube-context "$CONTEXT" --namespace istio-system \
    --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" --set profile=ambient --wait
  helm upgrade --install ztunnel ztunnel --kube-context "$CONTEXT" --namespace istio-system \
    --repo "$ISTIO_CHARTS" --version "$ISTIO_VERSION" --wait
fi
