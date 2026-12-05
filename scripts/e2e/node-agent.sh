#!/usr/bin/env bash
# Starts the kind cluster netatlas-agent with Kubescape's real node agent and vulnerability scan in it, installed by
# netatlas's chart in reader mode, and runs the tests of test/node-agent/ against what Kubescape records. CI's node-agent
# job runs it; the kind battery cannot, because the agent needs fanotify's permission events from the node's kernel,
# which Docker Desktop's kernel lacks. The one argument names the folder where the tests save the profiles of a meshed
# pod and of an init container, the vulnerability summary of starter's fortio with the loaded list it names, and the
# alert lines the node agent wrote, which the job uploads from a public repository: nothing else is written there, and
# the tests count the files they write.
# What Kubescape saw, the profile table and the summaries among it, is printed by scripts/e2e/node-agent-report.sh,
# which the job runs after this script on every result, so a run that stops at a wait shows it too.
#
# The order is the trial's run 3: the workloads (e2e/node-agent/workloads.yaml) start before the agent, which profiles
# every container running when it starts, where in a kind node it sees only some of the containers that start after it.
# starter then starts again, so one of its init containers ran before the agent and one runs while it watches; again up
# to three times in all, until the agent has saved the profiles of the restarted pod's app and fortio.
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
# client's 4, server's 1; init: starter's app and fortio, 2 (its init container has ended by then); alerts: shell's 1.
# 15. Istio's
# containers, which that file does not write, and starter's three after its restart, which start after the agent, are
# left out: whether the agent records them is what the job reads, and the wait still requires every profile it finds to
# have ended.
AT_LEAST=15

source scripts/e2e/fanotify-check.sh
if [ -n "$(ls -A "$RECORDS" 2>/dev/null)" ]; then
  echo "node-agent.sh: $RECORDS already holds files, and the tests count the files they write there: name an empty or new folder" >&2
  exit 1
fi

# kubevuln downloads Grype's vulnerability database on every run, and reports ready only once it has loaded it. It reads
# the listing at this address: kubevuln's default listingURL (config/config.go in kubevuln v0.3.578; Kubescape's chart
# sets none) with the path Grype v0.121.0 adds for its v6 databases. Asked here, before anything is made, so that a host
# that does not answer, or no longer serves that listing, says so at once, not as a chart install that timed out ten
# minutes later.
VULN_DB_LISTING=https://grype.anchore.io/databases/v6/latest.json
if ! vuln_db=$(curl -fsS --max-time 30 --retry 3 --retry-delay 10 "$VULN_DB_LISTING" | jq -er '.path'); then
  echo "node-agent.sh: the vulnerability database cannot be fetched: $VULN_DB_LISTING gave no database to download (the error is above): its host does not answer, the runner cannot reach it, or it no longer serves the v6 listing that kubevuln v0.3.578 reads. kubevuln cannot become ready without it, so nothing is installed." >&2
  exit 1
fi
echo "node-agent.sh: kubevuln will download the vulnerability database $vuln_db"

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
for namespace in shop traffic mesh init alerts; do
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
# The label selector of a Deployment in kubescape, read from its own spec, so its pods are found however Kubescape's
# chart labels them.
selector_of() {
  kubectl --context kind-netatlas-agent -n kubescape get deployment "$1" -o json |
    jq -er '.spec.selector.matchLabels | to_entries | map("\(.key)=\(.value)") | join(",")'
}
# kubevuln's pod, whether it is ready and how often it restarted, and its log's lines about the database: kubevuln logs
# "updating grype DB" with the listing it reads, then "grype DB updated" or "failed to update grype DB" with the error.
# Called on the way out of a failed wait, so each part says what it could not read and never stops the script itself.
kubevuln_state() {
  local selector pods log
  if ! selector=$(selector_of kubevuln); then
    echo "  kubescape has no Deployment kubevuln that could be read: kubectl's error is above"
    return 0
  fi
  if pods=$(kubectl --context kind-netatlas-agent -n kubescape get pods -l "$selector" -o json); then
    # A pod the scheduler could not place says why: kubevuln asks for 1000Mi of memory and 5Gi of the node's disk
    # (kubevuln.resources.requests in Kubescape's chart 1.42.0), which a small runner may not have.
    jq -r '.items[] | (.status.containerStatuses // []) as $c
      | "  \(.metadata.name) ready \([$c[].ready] | length > 0 and all), restarts \([$c[].restartCount] | add // 0)"
        + ([(.status.conditions // [])[] | select(.type == "PodScheduled" and .status == "False") | ", not scheduled: \(.message // "-")"] | join(""))' <<<"$pods" ||
      echo "  kubevuln's pods could not be read: jq's error is above"
  else
    echo "  kubevuln's pods could not be listed: kubectl's error is above"
  fi
  if ! log=$(kubectl --context kind-netatlas-agent -n kubescape logs deployment/kubevuln --tail=-1); then
    echo "  kubevuln's log could not be read: kubectl's error is above"
  elif ! grep -i 'grype DB' <<<"$log" | tail -n 20; then
    echo "  kubevuln's log has no line about the vulnerability database"
  fi
}

# --wait includes kubevuln, which is ready only once it has downloaded and loaded the vulnerability database.
if ! helm install netatlas charts/netatlas --kube-context kind-netatlas-agent --namespace netatlas-access --create-namespace \
  --set mode=access --set kubescape-operator.enabled=true --values e2e/node-agent/values.yaml --wait --timeout 10m; then
  {
    echo "node-agent.sh: the chart's install did not finish. kubevuln is ready only once it has downloaded and loaded the vulnerability database $vuln_db; its pod and its log's lines about the database:"
    kubevuln_state
  } >&2
  exit 1
fi
kubectl --context kind-netatlas-agent wait --for=condition=Available apiservice/v1beta1.spdx.softwarecomposition.kubescape.io --timeout=180s
kubectl --context kind-netatlas-agent -n kubescape rollout status daemonset/node-agent --timeout=300s

# The agent has found the containers that ran before it once it saves the first profile of starter, a minute after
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
# script waits up to 150 seconds for the profiles of the new ReplicaSet's app and fortio, and starts starter again when
# either does not come, at most RESTARTS times in all. Both are needed: app's for the record of a pod that started after
# the agent, fortio's for the loaded counts below. A short-lived copy counts: the agent's first save of a profile can
# show only as copies until storage folds them, and the wait below still needs every copy folded and every profile ended.
RESTARTS=3
# The pod-template-hash of starter's newest ReplicaSet, the one a restart made, by the revision the Deployment gave it.
starter_hash() {
  kubectl --context kind-netatlas-agent -n init get replicasets -l app=starter -o json |
    jq -r '.items | max_by(.metadata.annotations["deployment.kubernetes.io/revision"] | tonumber) | .metadata.labels["pod-template-hash"]'
}
# Which of starter's containers app and fortio have neither a profile nor a short-lived copy in the ReplicaSet of hash
# $1, as one line: empty once the agent saved both.
starter_missing() {
  kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o json |
    jq -r --arg hash "$1" '[.items[].metadata.labels | select(.["kubescape.io/instance-template-hash"] == $hash)
        | .["kubescape.io/workload-container-name"]] as $saved | ["app", "fortio"] - $saved | join(" and ")'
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
  missing=$(starter_missing "$hash")
  while [ -n "$missing" ] && [ "$SECONDS" -lt "$deadline" ]; do
    sleep 5
    missing=$(starter_missing "$hash")
  done
  if [ -z "$missing" ]; then
    echo "node-agent.sh: restart $restart of at most $RESTARTS: the node agent saved the profiles of starter's app and fortio in ReplicaSet $hash"
    break
  fi
  init_profiles
  if [ "$restart" -eq "$RESTARTS" ]; then
    echo "node-agent.sh: after $RESTARTS restarts of starter, the node agent has saved no profile of its $missing in the running ReplicaSet: no containerprofile in init labelled kubescape.io/instance-template-hash=$hash and kubescape.io/workload-container-name of $missing" >&2
    exit 1
  fi
  echo "node-agent.sh: restart $restart of at most $RESTARTS: no profile of starter's $missing in ReplicaSet $hash after 150 seconds, so starter starts again"
done

# The profiles of the five namespaces, and those that have not ended: a profile ends completed, when its learning time is
# over or its container stopped with 0, or as incomplete, failed or too-large. While a profile learns, each save is also
# written as a short-lived copy that carries kubescape.io/report-series-id, which storage folds into the profile and
# deletes; the tests require that none is left.
profiles_state() {
  kubectl --context kind-netatlas-agent get "$PROFILES" --all-namespaces -o json |
    jq -c '[.items[] | select(.metadata.namespace | IN("traffic", "shop", "mesh", "init", "alerts"))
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

# Loaded counts come only from a scan with relevancy of a profile whose completion is complete
# (adapters/v1/container_profile.go in kubevuln v0.3.578), and the node agent marks complete only the profile of a
# container it watched from its start: here the containers of starter's pod that the restarts above started. The counts
# are read for fortio, whose program is a file Syft gives packages to (e2e/node-agent/workloads.yaml says why app has
# none). Its summary is written in init as deployment-starter-fortio, labelled with the workload and the container, and
# names as its loaded list the filtered manifest, which bears the profile's name. One scan writes both, the manifest
# first (storeCVEAndSummary, core/services/scan.go), so once the summary names it both are there.
# Up to 15 minutes, a bound well above the need: the operator asks kubevuln for a scan each time the agent saves a
# profile; kubevuln runs them one at a time and at once refuses those of containers it did not watch from their start;
# no image is scanned otherwise, because the operator sends a scan of a whole image only with a backend, which this
# cluster has not. So only starter's restarted pod is scanned, each scan within kubevuln's limit of 5 minutes
# (scanTimeout in kubevuln's config/config.go, kubevuln.config.scanTimeout in Kubescape's chart 1.42.0). The database
# itself is loaded by now, since the install above waited for kubevuln to be ready.
LOADED_WAIT=900
# A plain list leaves every summary's spec empty, the loaded list with it; resourceVersion=fullSpec gives whole objects
# (kubescape/storage v0.0.382, pkg/registry/file/storage.go).
init_summaries() {
  kubectl --context kind-netatlas-agent get --raw \
    "/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/init/vulnerabilitymanifestsummaries?resourceVersion=fullSpec"
}
# Each profile of starter, of every ReplicaSet and container, with what kubevuln reads before it gives loaded counts.
starter_profiles() {
  kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o json |
    jq -r '.items[] | .metadata as $m | select($m.labels["kubescape.io/workload-name"] == "starter")
      | "  profile \($m.name) container \($m.labels["kubescape.io/workload-container-name"] // "-") hash \($m.labels["kubescape.io/instance-template-hash"] // "-") status \($m.annotations["kubescape.io/status"] // "-") completion \($m.annotations["kubescape.io/completion"] // "-")"' ||
    echo "  the profiles of init could not be read: the error is above"
}
# lines_naming <deployment> <profile> <meaning of none>: for each pod of a Deployment in kubescape, the lines of its log
# that name the profile, the last 40, and those of its container before the last restart when it restarted, which a
# new container's log no longer holds. The operator logs "scanning container profile" with the profile's name when it
# asks for a scan (watcher/containerprofilewatcher.go in operator v0.2.209); kubevuln logs "scan started", then "scan
# complete" or the error, with the name (ScanCP, core/services/scan.go in kubevuln v0.3.578). So no line at all is an
# answer too, which the third argument says.
lines_naming() {
  local deployment=$1 profile=$2 none=$3 selector pods pod restarts which log
  local -a previous
  if ! selector=$(selector_of "$deployment") || ! pods=$(kubectl --context kind-netatlas-agent -n kubescape get pods -l "$selector" -o json); then
    echo "  the pods of $deployment could not be read: kubectl's error is above"
    return 0
  fi
  while read -r pod restarts; do
    for which in current previous; do
      previous=()
      if [ "$which" = previous ]; then
        [ "$restarts" -gt 0 ] || continue
        previous=(--previous)
      fi
      echo "  $deployment, pod $pod, $which log: its lines that name $profile, the last 40"
      if ! log=$(kubectl --context kind-netatlas-agent -n kubescape logs "pod/$pod" --all-containers --tail=-1 ${previous[@]+"${previous[@]}"}); then
        echo "    that log could not be read: kubectl's error is above"
      elif ! grep -F -- "$profile" <<<"$log" | tail -n 40; then
        echo "    none: $none"
      fi
    done
  done < <(jq -r '.items[] | "\(.metadata.name) \([(.status.containerStatuses // [])[].restartCount] | add // 0)"' <<<"$pods")
}
fortio_profile=$(kubectl --context kind-netatlas-agent -n init get "$PROFILES" -o json |
  jq -r --arg hash "$hash" '[.items[] | .metadata | select(.labels["kubescape.io/instance-template-hash"] == $hash
      and .labels["kubescape.io/workload-container-name"] == "fortio" and .annotations["kubescape.io/report-series-id"] == null) | .name] | .[0] // ""')
if [ -z "$fortio_profile" ]; then
  echo "node-agent.sh: init holds no profile of starter's fortio in ReplicaSet $hash, so no summary can name its loaded list" >&2
  init_profiles >&2
  exit 1
fi
deadline=$((SECONDS + LOADED_WAIT))
while true; do
  if summaries=$(init_summaries) && state=$(jq -c --arg profile "$fortio_profile" '(.items // []) as $all | {
      summaries: ($all | length),
      loaded: ([$all[] | select((.spec.vulnerabilitiesRef.relevant.name // "") != "")] | length),
      found: ([$all[] | select(.metadata.labels["kubescape.io/workload-name"] == "starter"
        and .metadata.labels["kubescape.io/workload-container-name"] == "fortio"
        and .spec.vulnerabilitiesRef.relevant.name == $profile)] | .[0])}' <<<"$summaries"); then
    echo "$(date -u +%H:%M:%S) summaries of init $(jq .summaries <<<"$state"), naming a loaded list $(jq .loaded <<<"$state")"
    if [ "$(jq '.found != null' <<<"$state")" = true ]; then
      # Kubescape leaves out a count of 0, so a grade it gives no loaded count reads - here.
      echo "node-agent.sh: the summary $(jq -r .found.metadata.name <<<"$state") of starter's fortio names $fortio_profile as its loaded list; its loaded counts by grade: $(jq -r '.found.spec.severities // {} | to_entries | map("\(.key) \(.value.relevant // "-")") | join(", ")' <<<"$state")"
      break
    fi
  else
    echo "$(date -u +%H:%M:%S) the summaries of init could not be listed or read: the error is above"
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    # Which did not happen: no summary, a summary without a loaded list, a profile that never completed from its start,
    # the operator never asking for the scan, or kubevuln's scan failing; and whether kubevuln ran at all.
    {
      echo "node-agent.sh: after $((LOADED_WAIT / 60)) minutes no summary of starter's fortio in ReplicaSet $hash names its loaded list $fortio_profile"
      if summaries=$(init_summaries); then
        jq -r '"  init holds \(.items // [] | length) summaries", ((.items // [])[] | .metadata as $m
          | "  \($m.name) container \($m.labels["kubescape.io/workload-container-name"] // "-") status \($m.annotations["kubescape.io/status"] // "-") context \($m.labels["kubescape.io/context"] // "-") loaded list \(.spec.vulnerabilitiesRef.relevant.name // "" | if . == "" then "-" else . end)")' <<<"$summaries" ||
          echo "  the summaries of init could not be read: jq's error is above"
      else
        echo "  the summaries of init could not be listed: kubectl's error is above"
      fi
      starter_profiles
      kubevuln_state
      lines_naming operator "$fortio_profile" "the operator asked kubevuln for no scan of this profile"
      lines_naming kubevuln "$fortio_profile" "kubevuln started no scan of this profile"
    } >&2
    exit 1
  fi
  sleep 30
done

# shell's profile has ended (the wait above), so cp is a process the node agent did not learn, which R0001 reports.
# Once: the rule's cooldown sends one alert per container. Run last, right before the tests, so the alert is among the
# node agent's newest lines when test/node-agent/alerts.test.ts first reads the log, which takes the last 1000 lines.
kubectl --context kind-netatlas-agent -n alerts exec deploy/shell -- cp /bin/busybox /dev/shm/echo

OUTSIDE_IP="$OUTSIDE_IP" RECORDS="$RECORDS" npm run test:node-agent
