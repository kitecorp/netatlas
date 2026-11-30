#!/usr/bin/env bash
# Starts the kind cluster netatlas-agent with Kubescape's real node agent in it, installed by netatlas's chart in reader
# mode, and runs the tests of test/node-agent/ against what the agent records. CI's node-agent job runs it; the kind
# battery cannot, because the agent needs fanotify's permission events from the node's kernel, which Docker Desktop's
# kernel lacks. The one argument names the folder where the last test saves the profiles of a meshed pod and of an init
# container, which the job uploads from a public repository: nothing else is written there, and the test counts its files.
# What the agent saw, the profile table among it, is printed by scripts/e2e/node-agent-report.sh, which the job runs
# after this script on every result, so a run that stops at a wait shows it too.
#
# The order is the trial's run 3: the workloads (e2e/node-agent/workloads.yaml) start before the agent, which profiles
# every container running when it starts, where in a kind node it sees only some of the containers that start after it.
# starter then starts again, so one of its init containers ran before the agent and one runs while it watches; again up
# to three times in all, until the agent has saved the profile of the restarted pod's app.
#
# Safe to rerun where the kernel has the events: the cluster and the outside container of an earlier run are deleted
# first, because the chart's first install is what brings Kubescape's CRDs, which the tests rely on.
set -euo pipefail

RECORDS=${1:?usage: node-agent.sh <records folder>}
case "$RECORDS" in
  /*) ;;
  *) RECORDS=$PWD/$RECORDS ;;
esac
cd "$(dirname "$0")/../.."
source scripts/e2e/images.sh

PROFILES=containerprofiles.spdx.softwarecomposition.kubescape.io
# The profiles the wait asks for: one for each container of each workload's ReplicaSet that runs when the agent starts,
# counted in e2e/node-agent/workloads.yaml. traffic: client's 4, server's 1, late's 1; shop: recommender's 1; mesh:
# client's 4, server's 1; init: starter's app, 1 (its init container has ended by then). 13. Istio's containers, which
# that file does not write, and starter's two after its restart, which start after the agent, are left out: whether the
# agent records them is what the job reads, and the wait still requires every profile it finds to have ended.
AT_LEAST=13

# A kernel's build configuration is in /boot on most Linux distributions, and in /proc/config.gz when the kernel was
# built to carry its own (CONFIG_IKCONFIG_PROC). The line read is printed, so the job's log shows what the check saw and
# where. A kernel whose configuration cannot be read is not judged: the agent's own log, which the job prints, then says
# whether its fanotify events work.
config_file=/boot/config-$(uname -r)
if [ -r "$config_file" ] && config=$(cat "$config_file"); then
  :
elif config_file=/proc/config.gz && [ -r "$config_file" ] && config=$(gzip -dc "$config_file"); then
  :
else
  config_file=''
fi
if [ -z "$config_file" ]; then
  echo "node-agent.sh: cannot read this kernel's configuration; the node agent's log says whether its fanotify events work"
else
  # Set, the line is CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y; unset, the configuration says "# ... is not set", or has no
  # line at all when fanotify itself is off.
  fanotify=$(grep -E '^(# )?CONFIG_FANOTIFY_ACCESS_PERMISSIONS[= ]' <<<"$config" || true)
  echo "node-agent.sh: $config_file: ${fanotify:-no line for CONFIG_FANOTIFY_ACCESS_PERMISSIONS}"
  if [ "$fanotify" != CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y ]; then
    echo "node-agent.sh: this kernel has no fanotify permission events (CONFIG_FANOTIFY_ACCESS_PERMISSIONS), which Kubescape's node agent needs: run it on a machine whose kernel has them, as the netatlas-arm64 runners' kernels do (Amazon Linux 2023, kernel 6.12)" >&2
    exit 1
  fi
fi
if [ -n "$(ls -A "$RECORDS" 2>/dev/null)" ]; then
  echo "node-agent.sh: $RECORDS already holds files, and the tests count the files they write there: name an empty or new folder" >&2
  exit 1
fi

if kind get clusters | grep -qx netatlas-agent; then
  kind delete cluster --name netatlas-agent
fi
if docker container inspect netatlas-agent-outside >/dev/null 2>&1; then
  docker rm -f netatlas-agent-outside >/dev/null
fi
kind create cluster --name netatlas-agent --image "$NODE_IMAGE" --wait 120s

# fortio's servers outside the cluster on kind's network, HTTP on 8080 and TCP echo on 8078, as up.sh runs them beside
# the battery, under a name of their own so both can run on one machine.
docker run -d --name netatlas-agent-outside --network kind "$FORTIO_IMAGE" server >/dev/null
OUTSIDE_IP=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' netatlas-agent-outside)

# outside-http.example resolves to that address through the cluster's DNS, so a client looks up a name outside the
# cluster as a workload looks up any, and the agent records the name beside the address. The Corefile is checked after
# the replace, because jq's sub changes nothing when kind's Corefile has no line to put the hosts block after.
kubectl --context kind-netatlas-agent -n kube-system get configmap coredns -o json |
  jq --arg ip "$OUTSIDE_IP" '.data.Corefile |= sub("ready\n"; "ready\n    hosts {\n       \($ip) outside-http.example\n       fallthrough\n    }\n")' |
  kubectl --context kind-netatlas-agent replace -f -
if ! kubectl --context kind-netatlas-agent -n kube-system get configmap coredns -o jsonpath='{.data.Corefile}' | grep -qF "$OUTSIDE_IP outside-http.example"; then
  echo "node-agent.sh: CoreDNS's Corefile has no hosts entry for outside-http.example after the replace" >&2
  exit 1
fi
kubectl --context kind-netatlas-agent -n kube-system rollout restart deployment coredns
kubectl --context kind-netatlas-agent -n kube-system rollout status deployment coredns --timeout=120s

bash scripts/e2e/istio.sh kind-netatlas-agent

# Applied once, with the outside address already in it: a second apply that changed client's pod template would start a
# second ReplicaSet, and with it a second profile of each container.
sed -e "s|FORTIO_IMAGE|$FORTIO_IMAGE|g" -e "s|BUSYBOX_IMAGE|$BUSYBOX_IMAGE|g" -e "s/OUTSIDE_IP/$OUTSIDE_IP/g" e2e/node-agent/workloads.yaml |
  kubectl --context kind-netatlas-agent apply -f -
for namespace in shop traffic mesh init; do
  kubectl --context kind-netatlas-agent wait deployment --all --namespace "$namespace" --for=condition=Available --timeout=300s
done

# git ignores Kubescape's packaged chart, and Helm refuses to install a chart whose dependency is missing from charts/.
# update, not build: build refuses a repository this machine's Helm has not added. Chart.yaml pins the version exactly,
# so update writes the committed Chart.lock again. The lock names the version only, and Helm compares no digest of the
# file it downloads, so the content check compares the archive's bytes with the sha256 the repository commits, and the
# lock check then refuses a lock that names another version.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
helm install netatlas charts/netatlas --kube-context kind-netatlas-agent --namespace netatlas-access --create-namespace \
  --set mode=reader --set kubescape-operator.enabled=true --values e2e/node-agent/values.yaml --wait --timeout 10m
kubectl --context kind-netatlas-agent wait --for=condition=Available apiservice/v1beta1.spdx.softwarecomposition.kubescape.io --timeout=180s
kubectl --context kind-netatlas-agent -n kubescape rollout status daemonset/node-agent --timeout=300s

# The agent has found the containers that ran before it once it saves the first profile of starter's app, a minute after
# it found it (learningPeriod in e2e/node-agent/values.yaml). Only then does starter start again, so that its new init
# container runs while the agent watches.
for attempt in $(seq 60); do
  if kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o name | grep -q .; then
    break
  fi
  if [ "$attempt" -eq 60 ]; then
    echo "node-agent.sh: the node agent saved no profile of starter in 5 minutes" >&2
    exit 1
  fi
  sleep 5
done
# The agent misses some containers that start after it in a kind node: in one of the job's first three runs it recorded
# nothing of the restarted pod, and init / starter then has no record of the version that runs. So after each restart the
# script waits up to 150 seconds for the profile of the new ReplicaSet's app, and starts starter again when none comes,
# at most RESTARTS times in all. A short-lived copy counts: the agent's first save of a profile can show only as copies
# until storage folds them, and the wait below still needs every copy folded and every profile ended.
RESTARTS=3
# The pod-template-hash of starter's newest ReplicaSet, the one a restart made, by the revision the Deployment gave it.
starter_hash() {
  kubectl --context kind-netatlas-agent -n init get replicasets -l app=starter -o json |
    jq -r '.items | max_by(.metadata.annotations["deployment.kubernetes.io/revision"] | tonumber) | .metadata.labels["pod-template-hash"]'
}
# How many profiles or short-lived copies the agent saved of starter's app in the ReplicaSet of hash $1.
app_profiles() {
  kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o json |
    jq --arg hash "$1" '[.items[] | select(.metadata.labels["kubescape.io/instance-template-hash"] == $hash
        and .metadata.labels["kubescape.io/workload-container-name"] == "app")] | length'
}
# What init holds when a wait ends with none, so the job's log says what the agent saved and of which ReplicaSet.
init_profiles() {
  kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o json |
    jq -r '"node-agent.sh: init holds \(.items | length) profiles and copies", (.items[] | .metadata as $m
      | "  \($m.name) hash \($m.labels["kubescape.io/instance-template-hash"] // "-") container \($m.labels["kubescape.io/workload-container-name"] // "-") status \($m.annotations["kubescape.io/status"] // "-")\(if $m.annotations["kubescape.io/report-series-id"] == null then "" else " (a short-lived copy)" end)")'
}
for restart in $(seq "$RESTARTS"); do
  kubectl --context kind-netatlas-agent -n init rollout restart deployment/starter
  kubectl --context kind-netatlas-agent -n init rollout status deployment/starter --timeout=180s
  hash=$(starter_hash)
  deadline=$((SECONDS + 150))
  found=$(app_profiles "$hash")
  while [ "$found" -eq 0 ] && [ "$SECONDS" -lt "$deadline" ]; do
    sleep 5
    found=$(app_profiles "$hash")
  done
  if [ "$found" -gt 0 ]; then
    echo "node-agent.sh: restart $restart of at most $RESTARTS: the node agent saved the profile of starter's app in ReplicaSet $hash"
    break
  fi
  init_profiles
  if [ "$restart" -eq "$RESTARTS" ]; then
    echo "node-agent.sh: after $RESTARTS restarts of starter, the node agent has saved no profile of its app in the running ReplicaSet: no containerprofile in init labelled kubescape.io/instance-template-hash=$hash and kubescape.io/workload-container-name=app" >&2
    exit 1
  fi
  echo "node-agent.sh: restart $restart of at most $RESTARTS: no profile of starter's app in ReplicaSet $hash after 150 seconds, so starter starts again"
done

# The profiles of the four namespaces, and those that have not ended: a profile ends completed, when its learning time is
# over or its container stopped with 0, or as incomplete, failed or too-large. While a profile learns, each save is also
# written as a short-lived copy that carries kubescape.io/report-series-id, which storage folds into the profile and
# deletes; the tests require that none is left.
profiles_state() {
  kubectl --context kind-netatlas-agent get "$PROFILES" --all-namespaces -o json |
    jq -c '[.items[] | select(.metadata.namespace | IN("traffic", "shop", "mesh", "init"))
        | {name: "\(.metadata.namespace)/\(.metadata.name)", status: (.metadata.annotations["kubescape.io/status"] // ""),
           copy: (.metadata.annotations["kubescape.io/report-series-id"] != null)}]
      | {profiles: (map(select(.copy | not)) | length),
         learning: map(select((.copy | not) and (.status | IN("completed", "incomplete", "failed", "too-large") | not)) | "\(.name) \(.status)"),
         copies: map(select(.copy) | .name)}'
}

# Up to 10 minutes; the trial's run 3 took 4 minutes 44 seconds from the agent's start.
deadline=$((SECONDS + 600))
while true; do
  state=$(profiles_state)
  echo "$(date -u +%H:%M:%S) $(jq -r '"profiles \(.profiles), learning \(.learning | length), copies \(.copies | length)"' <<<"$state")"
  if [ "$(jq --argjson at_least "$AT_LEAST" '.profiles >= $at_least and (.learning | length) == 0 and (.copies | length) == 0' <<<"$state")" = true ]; then
    break
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "node-agent.sh: after 10 minutes, $(jq -r --argjson at_least "$AT_LEAST" '"\(.profiles) profiles of the \($at_least) at least; not ended: \(.learning | join(", ")); copies left: \(.copies | join(", "))"' <<<"$state")" >&2
    exit 1
  fi
  sleep 10
done

OUTSIDE_IP="$OUTSIDE_IP" RECORDS="$RECORDS" npm run test:node-agent
