#!/usr/bin/env bash
# Starts the two kind clusters the kind journeys read and puts the example shop in both: atlas-a,
# where netatlas runs, and atlas-b, with Istio, Istio's sample Prometheus and a load generator that
# calls a server in its namespace, the shop's recommender and fortio's servers in a container outside
# both clusters. Safe to rerun: an existing cluster is kept, a stopped atlas-b (the unreachable journey
# stops it) and a stopped outside container are started again, and the shop's objects are applied
# again, which restores a policy an Apply journey changed.
set -euo pipefail

cd "$(dirname "$0")/../.."

# NODE_IMAGE, the kind node, and FORTIO_IMAGE, for the servers outside the clusters, the shop's recommender and the
# traffic namespace.
source scripts/e2e/images.sh
# Istio's sample Prometheus at a fixed commit of the 1.32 line, the Istio that istio.sh installs, so a rerun gets the
# same objects.
PROMETHEUS=https://raw.githubusercontent.com/istio/istio/19cc19624069db78ce5c6940b7be94c540eecfb0/samples/addons/prometheus.yaml
MANIFESTS=e2e/manifests
GENERATED=e2e/.generated
APPLY=(apply --server-side --force-conflicts --field-manager netatlas-e2e)

for cluster in atlas-a atlas-b; do
  if ! kind get clusters | grep -qx "$cluster"; then
    kind create cluster --name "$cluster" --image "$NODE_IMAGE" --wait 120s
  elif [ "$(docker inspect -f '{{.State.Running}}' "$cluster-control-plane")" != true ]; then
    docker start "$cluster-control-plane"
  fi
done

# A restarted node answers again only once its API server is up; three minutes is long past that.
for cluster in atlas-a atlas-b; do
  for attempt in $(seq 90); do
    kubectl --context "kind-$cluster" get --raw /readyz >/dev/null 2>&1 && break
    if [ "$attempt" -eq 90 ]; then
      echo "up.sh: the API server of $cluster did not answer /readyz within 3 minutes" >&2
      exit 1
    fi
    sleep 2
  done
done

# Istio first, so the shop's pods start after the injection label and get their sidecars.
bash scripts/e2e/istio.sh kind-atlas-b

# The Prometheus that scrapes the sidecars every 15 s, and the NodePort netatlas reaches it through.
kubectl --context kind-atlas-b "${APPLY[@]}" -f "$PROMETHEUS" -f "$MANIFESTS/prometheus-nodeport.yaml"
kubectl --context kind-atlas-b rollout status deployment/prometheus -n istio-system --timeout=300s

# fortio's servers outside both clusters, HTTP on 8080 and TCP echo on 8078, on the kind network that
# kind created with the first cluster. The load generator's manifest takes the container's address,
# which can change when the container starts again, so the manifests are written on every run.
if docker container inspect netatlas-outside >/dev/null 2>&1; then
  docker start netatlas-outside >/dev/null
else
  docker run -d --name netatlas-outside --network kind "$FORTIO_IMAGE" server >/dev/null
fi
OUTSIDE_IP=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' netatlas-outside)
mkdir -p "$GENERATED"
sed "s|FORTIO_IMAGE|$FORTIO_IMAGE|g" "$MANIFESTS/workloads.template.yaml" > "$GENERATED/workloads.yaml"
sed -e "s|FORTIO_IMAGE|$FORTIO_IMAGE|g" -e "s/OUTSIDE_IP/$OUTSIDE_IP/g" "$MANIFESTS/traffic.template.yaml" > "$GENERATED/traffic.yaml"

# Each pod of a namespace that is not ready, under a header: its name, its Ready condition, then the readiness and
# restarts of its containers and of its init containers, where a sidecar that never got its configuration restarts.
unready_pods() {
  kubectl --context "$1" get pods --namespace "$2" --field-selector=status.phase!=Succeeded \
    -o custom-columns='NAME:.metadata.name,READY:.status.conditions[?(@.type=="Ready")].status,CONTAINERS READY:.status.containerStatuses[*].ready,RESTARTS:.status.containerStatuses[*].restartCount,INIT READY:.status.initContainerStatuses[*].ready,INIT RESTARTS:.status.initContainerStatuses[*].restartCount' |
    awk 'NR == 1 || $2 != "True"'
}

# The shop's NetworkPolicies are applied with its workloads, so every run starts the shop's pods under them, as a node
# that restarts does. Applying them again also restores a policy an Apply journey changed.
for cluster in atlas-a atlas-b; do
  context="kind-$cluster"
  apply=(kubectl --context "$context" "${APPLY[@]}")
  "${apply[@]}" -f "$MANIFESTS/namespaces.yaml"
  if [ "$cluster" = atlas-b ]; then
    kubectl --context "$context" label namespace shop payments istio-injection=enabled --overwrite
  fi
  "${apply[@]}" -f "$GENERATED/workloads.yaml" -f "$MANIFESTS/network-policies.yaml"
  if [ "$cluster" = atlas-b ]; then
    # istiod validates AuthorizationPolicies. On a node that was just started again, the Deployment can
    # still say it is available before istiod answers, so the apply is tried until istiod takes it.
    for attempt in $(seq 60); do
      "${apply[@]}" -f "$MANIFESTS/istio-policies.yaml" && break
      [ "$attempt" -lt 60 ] || exit 1
      sleep 5
    done
    # Its ServiceEntry goes through the same validation, which istiod now answers.
    "${apply[@]}" -f "$GENERATED/traffic.yaml"
    # After traffic.yaml, which makes the namespace these accounts live in.
    "${apply[@]}" -f "$MANIFESTS/create-access.yaml"
    namespaces=(ingress shop payments traffic)
  else
    "${apply[@]}" -f "$MANIFESTS/apply-access.yaml"
    namespaces=(ingress shop payments)
  fi
  # Only the shop's namespaces, and atlas-b's traffic: netatlas's own Deployment in atlas-a may be the
  # one that is broken. Istio's helm --wait already waited for istiod, and the rollout above for Prometheus.
  for ns in "${namespaces[@]}"; do
    kubectl --context "$context" wait deployment --all --namespace "$ns" --for=condition=Available --timeout=300s
    # A Deployment is available while one of its pods is stuck, so every pod is waited for.
    if ! kubectl --context "$context" wait pod --all --namespace "$ns" --field-selector=status.phase!=Succeeded --for=condition=Ready --timeout=300s; then
      rows=$(unready_pods "$context" "$ns")
      echo "$rows" >&2
      tail -n +2 <<<"$rows" | while read -r name _; do
        echo "up.sh: pod $name in $ns of $cluster is not ready" >&2
      done
      exit 1
    fi
  done
  # The traffic namespace's own policy goes on once its pods are ready, as its manifest says.
  if [ "$cluster" = atlas-b ]; then
    "${apply[@]}" -f "$MANIFESTS/traffic-policies.yaml"
  fi
done
