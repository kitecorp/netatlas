#!/usr/bin/env bash
# What Kubescape's node agent saw in the kind cluster netatlas-agent, which CI's node-agent job prints after
# scripts/e2e/node-agent.sh on every result, a failure and a timeout too: the runner's kernel and machine, every pod of
# the cluster, the agent's pod with its restarts and when it started, each pod of init with its ReplicaSet's hash and when
# each of its containers started, so each reads as started before or after the agent, the profiles the tests read, the
# vulnerability summaries with the loaded list each names, kubevuln's last lines, and the agent's whole log. Whether a
# pod that starts after the agent gets a record, and its summary a loaded list, is what the job's init / starter rows
# rely on, and these lines are how a person reads it from a run.
#
# A step before node-agent.sh, or the script before it made the cluster or installed the chart, can be what failed, so
# each part says what is missing when it cannot be read, and the script always exits 0: a red step here would sit beside
# the step that failed and read as a second failure. It takes no argument. The repository is public, and so is the
# job's log: nothing here prints a token or the environment.
set -uo pipefail

CONTEXT=kind-netatlas-agent
PROFILES=containerprofiles.spdx.softwarecomposition.kubescape.io

echo "== The runner's kernel and machine"
uname -r
uname -m

if ! kind get clusters 2>/dev/null | grep -qx netatlas-agent; then
  echo "The kind cluster netatlas-agent was never made, so there are no pods, no profiles and no node agent's log to show."
  exit 0
fi

echo "== Every pod of netatlas-agent"
kubectl --context "$CONTEXT" get pods --all-namespaces -o wide ||
  echo "The pods of netatlas-agent could not be listed: kubectl's error is above."

echo "== The node agent's pod: each container's restarts and when it last started"
agent_pods=''
if ! kubectl --context "$CONTEXT" -n kubescape get daemonset node-agent >/dev/null 2>&1; then
  echo "The DaemonSet node-agent in kubescape was never made, so there is no node agent's pod or log to show."
else
  # The DaemonSet's own selector names its pods, so this reads them however Kubescape's chart labels them.
  if ! selector=$(kubectl --context "$CONTEXT" -n kubescape get daemonset node-agent -o json |
    jq -er '.spec.selector.matchLabels | to_entries | map("\(.key)=\(.value)") | join(",")'); then
    echo "The node agent's DaemonSet has no selector that could be read: the error is above."
  elif ! agent_pods=$(kubectl --context "$CONTEXT" -n kubescape get pods -l "$selector" -o json); then
    echo "The node agent's pods could not be listed: kubectl's error is above."
    agent_pods=''
  else
    jq -r '.items[] | .metadata.name as $pod | (.status.containerStatuses // [])[]
      | "\($pod) container \(.name): restarts \(.restartCount), started \(.state.running.startedAt // "-")"
        + (if .lastState.terminated then ", last ended \(.lastState.terminated.reason // "-") with exit code \(.lastState.terminated.exitCode) at \(.lastState.terminated.finishedAt // "-")" else "" end)' <<<"$agent_pods"
  fi
fi

echo "== Each pod of init: its ReplicaSet's hash and when each container started, against the node agent's start above"
if ! kubectl --context "$CONTEXT" -n init get pods -o json |
  jq -r '.items[] | . as $p
    | "\($p.metadata.name) hash \($p.metadata.labels["pod-template-hash"] // "-"), pod started \($p.status.startTime // "-")",
      (($p.status.initContainerStatuses // [])[]
        | "  init container \(.name) started \(.state.running.startedAt // .state.terminated.startedAt // "-")"
          + (if .state.terminated then ", ended \(.state.terminated.finishedAt // "-")" else "" end)),
      (($p.status.containerStatuses // [])[] | "  container \(.name) started \(.state.running.startedAt // .state.terminated.startedAt // "-")")'; then
  echo "The pods of init could not be read: the error is above."
fi

# Each profile the tests read, by its workload and container, as a person reading the job's log looks them up.
echo "== The profiles of traffic, shop, mesh and init: namespace, name, workload, container, container type, status, completion"
if ! kubectl --context "$CONTEXT" get "$PROFILES" --all-namespaces -o json |
  jq -r '.items[] | select(.metadata.namespace | IN("traffic", "shop", "mesh", "init")) | .metadata as $m
    | [$m.namespace, $m.name, $m.labels["kubescape.io/workload-name"], $m.labels["kubescape.io/workload-container-name"],
       $m.annotations["kubescape.io/workload-container-type"], $m.annotations["kubescape.io/status"], $m.annotations["kubescape.io/completion"]]
    | map(. // "-") | @tsv'; then
  echo "The profiles could not be read: the error is above."
fi

# Each summary of the four namespaces with the loaded list it names and its loaded counts, or - where it gives none, as
# a person reading the job's log compares them with the profiles above. Kubescape scans here only the containers it
# watched from their start, those of starter's restarted pod, and without a backend no whole image, so the other
# namespaces should hold none. A plain list leaves every summary's spec empty, so the list asks storage for
# whole objects with resourceVersion=fullSpec.
echo "== The vulnerability summaries of traffic, shop, mesh and init: namespace, name, container, status, context, loaded list, loaded counts"
if ! kubectl --context "$CONTEXT" get --raw "/apis/spdx.softwarecomposition.kubescape.io/v1beta1/vulnerabilitymanifestsummaries?resourceVersion=fullSpec" |
  jq -r '(.items // [])[] | select(.metadata.namespace | IN("traffic", "shop", "mesh", "init")) | .metadata as $m
    | [$m.namespace, $m.name, $m.labels["kubescape.io/workload-container-name"], $m.annotations["kubescape.io/status"],
       $m.labels["kubescape.io/context"], .spec.vulnerabilitiesRef.relevant.name,
       ((.spec.severities // {}) | to_entries | map(select(.value.relevant != null) | "\(.key) \(.value.relevant)") | join(", "))]
    | map(if . == null or . == "" then "-" else . end) | @tsv'; then
  echo "The vulnerability summaries could not be read: the error is above."
fi

# kubevuln logs each scan it starts and ends, and the database it downloads, so its last lines say whether a scan ran and
# why one failed. The job gives kubevuln no registry credential, so its log holds none.
echo "== kubevuln's log, its last 200 lines"
if ! kubectl --context "$CONTEXT" -n kubescape get deployment kubevuln >/dev/null 2>&1; then
  echo "The Deployment kubevuln in kubescape was never made, so there is no log of kubevuln to show."
elif ! kubectl --context "$CONTEXT" -n kubescape logs deployment/kubevuln --all-containers --tail=200; then
  echo "kubevuln's log could not be read: kubectl's error is above."
fi

echo "== The node agent's whole log"
if [ -n "$agent_pods" ]; then
  if ! kubectl --context "$CONTEXT" -n kubescape logs daemonset/node-agent --all-containers --tail=-1; then
    echo "The node agent's log could not be read: kubectl's error is above."
  fi
  # A container that restarted began a new log; the one before the restart is where it said why it stopped.
  jq -r '.items[] | .metadata.name as $pod | (.status.containerStatuses // [])[] | select(.restartCount > 0) | "\($pod) \(.name)"' <<<"$agent_pods" |
    while read -r pod container; do
      echo "== The log of $pod's container $container before its last restart"
      kubectl --context "$CONTEXT" -n kubescape logs "pod/$pod" --container "$container" --previous --tail=-1 ||
        echo "That log could not be read: kubectl's error is above."
    done
else
  echo "There is no node agent's pod whose log could be read."
fi
exit 0
