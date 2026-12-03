#!/usr/bin/env bash
# Starts the kind cluster netatlas-ambient with Istio in ambient mode, the Gateway API and one waypoint, and installs
# netatlas in it with its chart, for the journey of e2e/ambient (npm run e2e:ambient), which makes real calls in this
# cluster and compares Istio's answers with what netatlas's pages say of them. CI's ambient job runs both. The kind
# battery needs none of it: atlas-b's Istio runs sidecars only, and ambient mode there would change what its journeys
# assert.
#
# In order: the cluster; Istio in ambient mode (istio.sh with ambient); fortio's servers recommender, frontend and cart
# in the namespace shop, which is in ambient mode and uses the waypoint shop/waypoint (e2e/ambient/workloads.yaml);
# netatlas's image, built by build-image.sh and loaded into the cluster; the chart in the namespace netatlas, reading
# this cluster with its own ServiceAccount under the name ambient (e2e/ambient/values.yaml). The script ends only once
# each part the journey calls or reads is ready.
#
# Safe to rerun: the cluster of an earlier run is deleted first. The journey signs in with the password
# scripts/e2e/test-password.mjs makes into e2e/.generated/login-password, the file the kind journeys' sign-in reads; a
# file already there is kept.
set -euo pipefail

cd "$(dirname "$0")/../.."
# NODE_IMAGE, the kind node, and FORTIO_IMAGE, which FORTIO_IMAGE in the workloads stands for.
source scripts/e2e/images.sh

CLUSTER=netatlas-ambient
CONTEXT=kind-$CLUSTER
IMAGE=netatlas:e2e
GENERATED=e2e/.generated

# Runs one step that waits, given after the namespace of what it waits for and its name. When the step fails, the script
# says what did not become ready and prints that namespace's pods and their warning events, which tell why and hold no
# Secret's data, then stops. --istiod first also prints istiod's last 40 log lines, for a wait that istiod answers: it
# writes the Gateway's status and makes the waypoint's Deployment, so its log says why either is missing.
ready() {
  local istiod=''
  if [ "$1" = --istiod ]; then
    istiod=yes
    shift
  fi
  local namespace=$1 what=$2
  shift 2
  if ! "$@"; then
    echo "ambient.sh: $what did not become ready (the lines above say how the step ended); the pods and warning events of $namespace follow" >&2
    kubectl --context "$CONTEXT" --namespace "$namespace" get pods -o wide >&2 || true
    kubectl --context "$CONTEXT" --namespace "$namespace" events --types=Warning >&2 || true
    if [ -n "$istiod" ]; then
      echo "ambient.sh: istiod's last 40 log lines" >&2
      kubectl --context "$CONTEXT" --namespace istio-system logs deployment/istiod --tail=40 >&2 || true
    fi
    exit 1
  fi
}

# netatlas takes a waypoint with no address for one that ztunnel skips (Istio's waypoint page: a call goes straight to
# its destination when "the named waypoint does not exist or has no address"), and so would the journey's pages. Istio
# writes the address of the waypoint's Service into the Gateway's status. Up to 2 minutes.
waypoint_addressed() {
  local attempt address
  for attempt in $(seq 60); do
    address=$(kubectl --context "$CONTEXT" --namespace shop get gateways.gateway.networking.k8s.io waypoint -o jsonpath='{.status.addresses[*].value}')
    if [ -n "$address" ]; then
      echo "ambient.sh: the Gateway waypoint has the address $address (attempt $attempt)"
      return 0
    fi
    sleep 2
  done
  return 1
}

# 1. The cluster.
if kind get clusters | grep -qx "$CLUSTER"; then
  kind delete cluster --name "$CLUSTER"
fi
kind create cluster --name "$CLUSTER" --image "$NODE_IMAGE" --wait 120s

# 2. Istio in ambient mode. Each chart's helm --wait has waited already; the waits after it name the part that is not
# ready when one is not.
ready istio-system "Istio in ambient mode (scripts/e2e/istio.sh)" bash scripts/e2e/istio.sh "$CONTEXT" ambient
ready istio-system "istiod" kubectl --context "$CONTEXT" --namespace istio-system rollout status deployment/istiod --timeout=120s
ready istio-system "the CNI node agent (DaemonSet istio-cni-node)" \
  kubectl --context "$CONTEXT" --namespace istio-system rollout status daemonset/istio-cni-node --timeout=120s
ready istio-system "ztunnel (DaemonSet ztunnel)" kubectl --context "$CONTEXT" --namespace istio-system rollout status daemonset/ztunnel --timeout=120s

# 3. The workloads and the waypoint.
sed -e "s|FORTIO_IMAGE|$FORTIO_IMAGE|g" e2e/ambient/workloads.yaml | kubectl --context "$CONTEXT" apply -f -

# 4. What the journey calls. The Gateway is named with its group, because Istio's base chart also defines a kind
# Gateway (networking.istio.io). istiod makes the waypoint's Deployment and Service for the Gateway and names them after
# it: the class istio-waypoint drops the class suffix other Gateways get (DisableNameSuffix, classinfo.go in
# pilot/pkg/config/kube/gatewaycommon at Istio 1.32.0). The CNI node agent marks each pod it put in ambient mode with
# the annotation ambient.istio.io/redirection: enabled, which is also how netatlas tells a pod in ambient mode.
ready shop "the Deployments recommender, frontend and cart" \
  kubectl --context "$CONTEXT" --namespace shop wait deployment/recommender deployment/frontend deployment/cart \
  --for=condition=Available --timeout=300s
ready shop "ambient mode for the pods of recommender, frontend and cart (the annotation ambient.istio.io/redirection: enabled)" \
  kubectl --context "$CONTEXT" --namespace shop wait pod --selector 'app in (recommender,frontend,cart)' \
  --for=jsonpath='{.metadata.annotations.ambient\.istio\.io/redirection}'=enabled --timeout=120s
ready --istiod shop "the Gateway waypoint (its condition Programmed)" \
  kubectl --context "$CONTEXT" --namespace shop wait gateways.gateway.networking.k8s.io/waypoint \
  --for=condition=Programmed --timeout=180s
ready shop "the Gateway waypoint's address" waypoint_addressed
ready --istiod shop "the waypoint's Deployment waypoint, which istiod makes for the Gateway" \
  kubectl --context "$CONTEXT" --namespace shop wait deployment/waypoint --for=create --for=condition=Available --timeout=180s

# 5. The image, built by build-image.sh and loaded into the cluster.
bash scripts/e2e/build-image.sh
kind load docker-image "$IMAGE" --name "$CLUSTER"

# 6. The chart, as install.sh installs it in atlas-a. Helm refuses to install a chart whose dependency is missing from
# charts/, which git ignores, even with Kubescape off; fetched and checked as install.sh fetches and checks it. --set-file
# reads the password from its file, so it is in no command line.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
node scripts/e2e/test-password.mjs "$GENERATED/login-password"
ready netatlas "netatlas's release" \
  helm install netatlas charts/netatlas --kube-context "$CONTEXT" --namespace netatlas --create-namespace \
  --values e2e/ambient/values.yaml \
  --set-file login.password="$GENERATED/login-password" \
  --set image.repository=netatlas --set image.tag=e2e --set image.pullPolicy=Never \
  --wait --timeout 300s
ready netatlas "netatlas's Deployment" kubectl --context "$CONTEXT" --namespace netatlas rollout status deployment/netatlas --timeout=120s
