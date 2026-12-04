#!/usr/bin/env bash
# Starts the kind cluster netatlas-cilium with Cilium 1.20.5 as its only network plugin, the workloads and policies of
# e2e/cilium, and netatlas installed by its chart, for the journey of e2e/cilium (npm run e2e:cilium), which makes real
# calls in this cluster and compares Cilium's answers with what netatlas's pages say of them. CI's cilium job runs both.
# The kind battery needs none of it: its clusters run kind's own network plugin, which enforces no Cilium policy.
#
# In order: the cluster, with no network plugin of kind's (scripts/e2e/cilium-kind.yaml); Cilium, from its chart at a
# pinned version and checksum, with the values of e2e/cilium/cilium-values.yaml and the images of images.sh; fortio's
# servers frontend, cart and payments and a fortio client in the namespace shop, and a client in legacy
# (e2e/cilium/workloads.yaml); a fortio server outside the cluster on kind's docker network; the policies of
# e2e/cilium/policies.template.yaml, with that server's address filled in; netatlas's image, built by build-image.sh and
# loaded into the cluster; the chart in the namespace netatlas, reading this cluster with its own ServiceAccount under
# the name cilium (e2e/cilium/values.yaml). The script ends only once each part the journey calls or reads is ready.
#
# Safe to rerun: the cluster and the outside server of an earlier run are deleted first. The journey signs in with the
# password scripts/e2e/test-password.mjs makes into e2e/.generated/login-password, the file the kind journeys' sign-in
# reads; a file already there is kept.
set -euo pipefail

cd "$(dirname "$0")/../.."
# CILIUM_NODE_IMAGE, the kind node; FORTIO_IMAGE, which FORTIO_IMAGE in the workloads stands for; and Cilium's three
# images.
source scripts/e2e/images.sh

CLUSTER=netatlas-cilium
CONTEXT=kind-$CLUSTER
OUTSIDE=netatlas-cilium-outside
IMAGE=netatlas:e2e
GENERATED=e2e/.generated
# Cilium's chart, by version and by the SHA-256 of its archive, which helm.cilium.io's index gives for that version. A
# version on a chart repository can be published again with other contents; the checksum makes such a change fail here.
CILIUM_CHART_VERSION=1.20.5
CILIUM_CHART_SHA256=0c7592eb75179ecf46dd3ec22145916f0164c4401214ea15afb5b230b1d11a21

# Runs one step that waits, given after the namespace of what it waits for and its name. When the step fails, the script
# says what did not become ready and prints that namespace's pods and their warning events, which tell why and hold no
# Secret's data, then stops. --cilium first also prints the last 40 log lines of Cilium's agent and operator, for a wait
# that Cilium answers: the node is Ready, and a pod gets an address, only once the agent runs.
ready() {
  local cilium=''
  if [ "$1" = --cilium ]; then
    cilium=yes
    shift
  fi
  local namespace=$1 what=$2
  shift 2
  if ! "$@"; then
    echo "cilium.sh: $what did not become ready (the lines above say how the step ended); the pods and warning events of $namespace follow" >&2
    kubectl --context "$CONTEXT" --namespace "$namespace" get pods -o wide >&2 || true
    kubectl --context "$CONTEXT" --namespace "$namespace" events --types=Warning >&2 || true
    if [ -n "$cilium" ]; then
      echo "cilium.sh: the last 40 log lines of Cilium's agent" >&2
      kubectl --context "$CONTEXT" --namespace kube-system logs daemonset/cilium --all-containers --tail=40 >&2 || true
      echo "cilium.sh: the last 40 log lines of Cilium's operator" >&2
      kubectl --context "$CONTEXT" --namespace kube-system logs deployment/cilium-operator --tail=40 >&2 || true
    fi
    exit 1
  fi
}

# Stops the script with a message that names the step, for a step that is not a wait.
fail() {
  echo "cilium.sh: $1" >&2
  exit 1
}

# 1. The cluster. kind's --wait is left out: the node is not Ready before a network plugin runs on it, and Cilium comes
# next.
if kind get clusters | grep -qx "$CLUSTER"; then
  kind delete cluster --name "$CLUSTER"
fi
kind create cluster --name "$CLUSTER" --config scripts/e2e/cilium-kind.yaml --image "$CILIUM_NODE_IMAGE"

# 2. Cilium. The archive is fetched and checked before helm reads it. Each override names an image by its digest, so the
# chart runs exactly the images of images.sh. helm --wait has waited already; the waits after it name the part that is
# not ready when one is not.
chart_dir=$(mktemp -d)
trap 'rm -rf "$chart_dir"' EXIT
helm pull cilium --repo https://helm.cilium.io --version "$CILIUM_CHART_VERSION" --destination "$chart_dir"
echo "$CILIUM_CHART_SHA256  $chart_dir/cilium-$CILIUM_CHART_VERSION.tgz" | sha256sum --check --quiet ||
  fail "Cilium's chart $CILIUM_CHART_VERSION from https://helm.cilium.io does not have the SHA-256 this script expects"
ready --cilium kube-system "Cilium's release" \
  helm install cilium "$chart_dir/cilium-$CILIUM_CHART_VERSION.tgz" --kube-context "$CONTEXT" --namespace kube-system \
  --values e2e/cilium/cilium-values.yaml \
  --set image.override="$CILIUM_IMAGE" \
  --set operator.image.override="$CILIUM_OPERATOR_IMAGE" \
  --set envoy.image.override="$CILIUM_ENVOY_IMAGE" \
  --wait --timeout 300s
ready --cilium kube-system "Cilium's agent (DaemonSet cilium)" \
  kubectl --context "$CONTEXT" --namespace kube-system rollout status daemonset/cilium --timeout=180s
ready --cilium kube-system "Cilium's operator (Deployment cilium-operator)" \
  kubectl --context "$CONTEXT" --namespace kube-system rollout status deployment/cilium-operator --timeout=180s
ready --cilium kube-system "Cilium's Envoy (DaemonSet cilium-envoy), which answers the HTTP rule of the policy frontend-l7" \
  kubectl --context "$CONTEXT" --namespace kube-system rollout status daemonset/cilium-envoy --timeout=180s
ready --cilium kube-system "the node (its condition Ready, which it reaches once Cilium runs on it)" \
  kubectl --context "$CONTEXT" wait nodes --all --for=condition=Ready --timeout=180s
# CoreDNS is the first pod that needs an address from Cilium, and the clients' DNS rules name it.
ready --cilium kube-system "CoreDNS (Deployment coredns)" \
  kubectl --context "$CONTEXT" --namespace kube-system rollout status deployment/coredns --timeout=180s
# Cilium registers its own kinds when it starts, not with the chart; the policies below need the two policy kinds.
ready --cilium kube-system "Cilium's two policy kinds (CustomResourceDefinitions)" \
  kubectl --context "$CONTEXT" wait \
  customresourcedefinitions/ciliumnetworkpolicies.cilium.io customresourcedefinitions/ciliumclusterwidenetworkpolicies.cilium.io \
  --for=create --for=condition=Established --timeout=120s

# 3. The workloads, and the fortio server outside the cluster, on the docker network kind made for it. The server of an
# earlier run is removed, since its address can change when it starts again.
sed -e "s|FORTIO_IMAGE|$FORTIO_IMAGE|g" e2e/cilium/workloads.yaml | kubectl --context "$CONTEXT" apply -f -
if docker container inspect "$OUTSIDE" >/dev/null 2>&1; then
  docker rm --force "$OUTSIDE" >/dev/null
fi
docker run -d --name "$OUTSIDE" --network kind "$FORTIO_IMAGE" server >/dev/null
OUTSIDE_IP=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' "$OUTSIDE")
[[ "$OUTSIDE_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  fail "the fortio server outside the cluster ($OUTSIDE) has no IPv4 address on the docker network kind, but '$OUTSIDE_IP'"
echo "cilium.sh: the fortio server outside the cluster has the address $OUTSIDE_IP"
ready --cilium shop "the Deployments frontend, cart, payments and client of shop" \
  kubectl --context "$CONTEXT" --namespace shop wait deployment/frontend deployment/cart deployment/payments deployment/client \
  --for=condition=Available --timeout=180s
ready --cilium legacy "the Deployment client of legacy" \
  kubectl --context "$CONTEXT" --namespace legacy wait deployment/client --for=condition=Available --timeout=180s

# 4. The policies, written to the git-ignored folder with the outside server's address. Cilium's operator checks each
# Cilium policy and writes the result into its condition Valid: a policy Cilium refused would make every call that
# depends on it fail for a reason the journey cannot tell apart from a wrong verdict, so the script stops here instead.
mkdir -p "$GENERATED"
sed -e "s|OUTSIDE_IP|$OUTSIDE_IP|g" e2e/cilium/policies.template.yaml > "$GENERATED/cilium-policies.yaml"
kubectl --context "$CONTEXT" apply -f "$GENERATED/cilium-policies.yaml"
ready --cilium shop "the Cilium policies of shop (their condition Valid)" \
  kubectl --context "$CONTEXT" --namespace shop wait ciliumnetworkpolicies.cilium.io --all --for=condition=Valid --timeout=120s
ready --cilium legacy "the Cilium policy of legacy (its condition Valid)" \
  kubectl --context "$CONTEXT" --namespace legacy wait ciliumnetworkpolicies.cilium.io --all --for=condition=Valid --timeout=120s
ready --cilium kube-system "the Cilium policy refuse-legacy-to-cart (its condition Valid)" \
  kubectl --context "$CONTEXT" wait ciliumclusterwidenetworkpolicies.cilium.io/refuse-legacy-to-cart --for=condition=Valid --timeout=120s

# 5. The image, built by build-image.sh and loaded into the cluster.
bash scripts/e2e/build-image.sh
kind load docker-image "$IMAGE" --name "$CLUSTER"

# 6. The chart, as ambient.sh installs it. Helm refuses to install a chart whose dependency is missing from charts/,
# which git ignores, even with Kubescape off; fetched and checked as install.sh fetches and checks it. --set-file reads
# the password from its file, so it is in no command line.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
node scripts/e2e/test-password.mjs "$GENERATED/login-password"
ready netatlas "netatlas's release" \
  helm install netatlas charts/netatlas --kube-context "$CONTEXT" --namespace netatlas --create-namespace \
  --values e2e/cilium/values.yaml \
  --set-file login.password="$GENERATED/login-password" \
  --set image.repository=netatlas --set image.tag=e2e --set image.pullPolicy=Never \
  --wait --timeout 300s
ready netatlas "netatlas's Deployment" kubectl --context "$CONTEXT" --namespace netatlas rollout status deployment/netatlas --timeout=120s
