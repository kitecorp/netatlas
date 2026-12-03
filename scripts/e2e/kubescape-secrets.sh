#!/usr/bin/env bash
# One run of the measurement in .github/workflows/kubescape-secrets.yml, which runs it four times, each in a job of its
# own: the value kubescape-operator.global.enableClusterWideSecretAccess true or false, with
# capabilities.nodeSbomGeneration enable or disable. It makes the kind cluster netatlas-secrets and installs netatlas's
# chart there in access mode with Kubescape on and every scan at netatlas's chart defaults. Once Kubescape is ready to
# scan, it starts two workloads that run the same packages (e2e/kubescape-secrets/workloads.yaml): private/app, whose
# image is the probe in the job's own registry, pulled with the pull Secret regcred, and public/app, whose image is
# public. It waits for what Kubescape records of both and writes the five lists the outcome script compares
# (docs/kubescape.md, "How the default is chosen"). CI only: the node agent needs fanotify's permission events from the
# kernel, and the probe's registry is one the workflow starts.
#
# Usage: kubescape-secrets.sh <true|false> <enable|disable> <out folder>. The lists go to
# <out folder>/secret-<true|false>-sbom-<enable|disable>/l1.txt to l5.txt, beside the anonymous.txt the workflow wrote
# there. The repository is public and so is the artifact: the lists name workloads, counts, control ids and suggested
# policies, nothing secret. Of Kubescape's logs only counts are printed, and of the registry's the counts of each
# client's answers under the first word of its user agent, through a filter that takes out the registry's password
# (redact). When a workload has no vulnerability manifest, the job's log, never the lists, also gets selected lines of
# Kubescape's logs, through the same filter (diagnose).
#
# It reads PROBE_REGISTRY, the container of the registry the workflow started and pushed the probe to; PROBE_NAME, the
# probe's name there; and PROBE_PASSWORD_FILE, the file that holds the registry's password, from which it makes the pull
# Secret. The password goes to the cluster through a pipe and is never printed.
set -euo pipefail

USAGE='usage: kubescape-secrets.sh <true|false> <enable|disable> <out folder>'
secret=${1:?$USAGE}
sbom=${2:?$USAGE}
out=${3:?$USAGE}
case "$secret" in
  true | false) ;;
  *)
    echo "kubescape-secrets.sh: the first argument is true or false, not $secret" >&2
    exit 2
    ;;
esac
case "$sbom" in
  enable | disable) ;;
  *)
    echo "kubescape-secrets.sh: the second argument is enable or disable, not $sbom" >&2
    exit 2
    ;;
esac
case "$out" in
  /*) ;;
  *) out=$PWD/$out ;;
esac
# No apostrophe in these messages: inside "${...}" bash reads one as the start of a quoted string.
: "${PROBE_REGISTRY:?kubescape-secrets.sh: PROBE_REGISTRY names the container of the registry the workflow started for the probe}"
: "${PROBE_NAME:?kubescape-secrets.sh: PROBE_NAME is the name of the probe in its registry}"
: "${PROBE_PASSWORD_FILE:?kubescape-secrets.sh: PROBE_PASSWORD_FILE holds the password of the registry, from which the pull Secret is made}"
cd "$(dirname "$0")/../.."
source scripts/e2e/images.sh
source scripts/e2e/fanotify-check.sh

run=secret-$secret-sbom-$sbom
lists=$out/$run
mkdir -p "$lists"
PROFILES=containerprofiles.spdx.softwarecomposition.kubescape.io
API=/apis/spdx.softwarecomposition.kubescape.io/v1beta1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Whether an IPv4 address is in 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16, the ranges Kubescape's scanner reaches over
# plain http (go-containerregistry's rule for a registry at a private address).
private_address() {
  local IFS=.
  local -a part
  read -r -a part <<<"$1"
  [ "${#part[@]}" -eq 4 ] || return 1
  [ "${part[0]}" -eq 10 ] || { [ "${part[0]}" -eq 172 ] && [ "${part[1]}" -ge 16 ] && [ "${part[1]}" -le 31 ]; } || { [ "${part[0]}" -eq 192 ] && [ "${part[1]}" -eq 168 ]; }
}

# The requests the probe's registry answered, from its access log, where no credential is written: each client as the
# registry saw it, by the first word of its user agent, then how many of its requests got each answer, for example
# "containerd/v2.3.4 200=5 401=2; docker/29.9.3 201=4". That word is what the client calls itself, a program or the
# library it pulls with, and a program can call itself by its library's name alone, so the line names each client as
# written and guesses no program behind it. Clients and answers are sorted bytewise, so every run prints one order.
# Counts only, so a failure is named without printing a log line.
registry_requests() {
  docker logs "$PROBE_REGISTRY" 2>/dev/null | awk -F'"' '
    $2 ~ /^[A-Z]+ \/v2\// {
      split($3, after, " ")
      split($6, agent, " ")
      print ((agent[1] == "") ? "(none)" : agent[1]), after[1]
    }' | LC_ALL=C sort | uniq -c | awk '
    $2 != client { line = line ((line == "") ? "" : "; ") $2; client = $2 }
    { line = line " " $3 "=" $1 }
    END { print ((line == "") ? "none" : line) }'
}

# redact <what>: the one way out of the diagnosis and of the registry's line, whose user agents are words each client
# chose. The registry's password, and the base64 of probe:<password> that a pull Secret and a scan command carry, become
# a fixed marker; each line is cut to 400 characters after that, so a cut cannot leave part of the password. bash's own
# read and replacement keep both values off every command line. The workflow masks the password in the job's log too:
# this is the second lock. Without the password to look for, nothing of <what> is printed.
redact() {
  local what=$1 password encoded line marker='<probe password>'
  password=$(cat "$PROBE_PASSWORD_FILE" 2>/dev/null)
  encoded=$(jq -R -s -r '"probe:" + rtrimstr("\n") | @base64' 2>/dev/null <"$PROBE_PASSWORD_FILE")
  if [ -z "$password" ] || [ -z "$encoded" ]; then
    echo "kubescape-secrets.sh: $what is not printed: the password it must take out could not be read"
    cat >/dev/null
    return 0
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line//"$password"/"$marker"}
    line=${line//"$encoded"/"$marker"}
    printf '%s\n' "${line:0:400}"
  done
}

registry_line() {
  echo "kubescape-secrets.sh: requests the probe's registry answered, by client and answer: $(registry_requests)" |
    redact "the line of the registry's requests"
}

if kind get clusters | grep -qx netatlas-secrets; then
  kind delete cluster --name netatlas-secrets
fi
# The node image's containerd keeps no folder of registry settings (its config_path is empty), and without one it pulls
# from any registry but localhost over https only. kind merges this into the node's containerd config and restarts it.
kind create cluster --name netatlas-secrets --image "$NODE_IMAGE" --wait 120s --config - <<'EOF'
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
containerdConfigPatches:
  - |-
    [plugins."io.containerd.grpc.v1.cri".registry]
      config_path = "/etc/containerd/certs.d"
EOF
kubectl --context kind-netatlas-secrets create namespace private
kubectl --context kind-netatlas-secrets create namespace public

# The registry joins kind's network, where the node and every pod reach it by its address: a pod's traffic to an address
# outside the cluster leaves with its node's address.
docker network connect kind "$PROBE_REGISTRY"
registry_ip=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' "$PROBE_REGISTRY")
# Kubescape's scanner speaks plain http only to a registry at a private address, and Kubescape has no setting for that
# which reaches a pod's pull Secret. kind's network takes its address from docker's pools, which are private unless the
# runner's docker is set otherwise.
if ! private_address "$registry_ip"; then
  echo "kubescape-secrets.sh: The probe's registry is at $registry_ip on kind's network, which is not a private address, so Kubescape's scanner would not use plain http for it: see docs/kubescape.md, \"The probe image\"." >&2
  exit 1
fi
address=$registry_ip:5000
echo "kubescape-secrets.sh: the probe's registry is at $address on kind's network"
# containerd reads this file at each pull: this one address, over plain http.
for node in $(kind get nodes --name netatlas-secrets); do
  docker exec "$node" mkdir -p "/etc/containerd/certs.d/$address"
  printf 'server = "http://%s"\n' "$address" | docker exec -i "$node" cp /dev/stdin "/etc/containerd/certs.d/$address/hosts.toml"
done

# The pull Secret for that address, made by jq from the password file and handed to kubectl on its standard input, so
# the password is on no command line and in no other file. jq's @base64 writes one line, where coreutils' base64 breaks
# its output every 76 characters.
jq -R -s --arg server "$address" '{apiVersion: "v1", kind: "Secret", type: "kubernetes.io/dockerconfigjson",
  metadata: {name: "regcred", namespace: "private"},
  data: {".dockerconfigjson": ({auths: {($server): {auth: ("probe:" + rtrimstr("\n") | @base64)}}} | tojson | @base64)}}' \
  <"$PROBE_PASSWORD_FILE" | kubectl --context kind-netatlas-secrets apply -f -

# Fetched and checked as node-agent.sh fetches and checks Kubescape's chart, for its reasons.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
helm install netatlas charts/netatlas --kube-context kind-netatlas-secrets --namespace netatlas-access --create-namespace \
  --set mode=access --set kubescape-operator.enabled=true --values e2e/kubescape-secrets/values.yaml \
  --set kubescape-operator.global.enableClusterWideSecretAccess="$secret" \
  --set kubescape-operator.capabilities.nodeSbomGeneration="$sbom" --wait --timeout 10m
kubectl --context kind-netatlas-secrets wait --for=condition=Available apiservice/v1beta1.spdx.softwarecomposition.kubescape.io --timeout=180s
# The node agent reports ready only once it watches the node's containers, so a container that starts after this is one
# it sees start.
kubectl --context kind-netatlas-secrets -n kubescape rollout status daemonset/node-agent --timeout=300s
# Kubescape is ready to scan once both Deployments are Available: the operator starts its watches of pods and profiles
# only after the scanner passes its readiness check, which it passes only with its vulnerability database loaded, and
# the operator reports itself ready only after those watches have started. So the workloads below start into a
# Kubescape that scans, as they would in a cluster that already runs it.
kubectl --context kind-netatlas-secrets -n kubescape wait deployment/kubevuln deployment/operator --for=condition=Available --timeout=300s

# The workloads start only now, as a workload a person deploys into a cluster that runs Kubescape does. The node agent
# marks its record of a container it did not see start, one already running when the agent started, as partial, and at
# the chart's defaults the scanner refuses to scan from a partial record ("container profile is partial (workload
# restart required)"); with a record there, the operator asks for no scan of the image alone either. So a workload that
# started before Kubescape can get no vulnerability manifest at all. A container the agent misses, as node-agent.sh
# records it once did in a kind node, shows as a workload with no line in L3, and the rule's check V5 then holds the
# measurement void, so the outcome never reads that line as one the value lost. A workload that never starts, a probe
# its pull Secret cannot pull above all, would leave nothing to measure, so the run stops here with the namespace's
# warnings, which name the image and the registry's answer and hold no credential.
sed -e "s|PROBE_IMAGE|$address/$PROBE_NAME|" -e "s|FORTIO_IMAGE|$FORTIO_IMAGE|" e2e/kubescape-secrets/workloads.yaml |
  kubectl --context kind-netatlas-secrets apply -f -
for namespace in private public; do
  if ! kubectl --context kind-netatlas-secrets wait deployment --all --namespace "$namespace" --for=condition=Available --timeout=300s; then
    echo "kubescape-secrets.sh: $namespace/app did not start in 300 seconds; the warnings in $namespace:" >&2
    kubectl --context kind-netatlas-secrets get events --namespace "$namespace" --field-selector type=Warning >&2 || true
    registry_line >&2
    exit 1
  fi
done

# One record of storage, by its address under $API, on standard output. Storage answers NotFound for a record it does
# not hold, a suggested policy before it holds a profile of the workload or a scan its cleanup deleted after the list
# named it: that prints nothing and is not a failure. Any other failure prints kubectl's error and returns 1.
read_record() {
  if kubectl --context kind-netatlas-secrets get --raw "$API/$1" 2>"$work/record-error"; then
    return 0
  fi
  if grep -q NotFound "$work/record-error"; then
    return 0
  fi
  cat "$work/record-error" >&2
  return 1
}

# L1 to L4, each sorted, with the field paths of src/model/fixtures/kubescape/, from what storage serves. It returns
# non-zero when a list cannot be read, so the poll reads them all again; a record storage answers NotFound for is no
# line, not a failure (read_record).
write_lists() {
  local ns policy scan body
  # L1, the vulnerability manifests (what Findings reads), read as netatlas reads them: a list asked with
  # resourceVersion=fullSpec, because a plain list answers every summary with its counts at 0. Without a limit the one
  # answer holds every summary. Each count is by severity, in netatlas's order, so two runs whose scans found different
  # counts write different lines.
  kubectl --context kind-netatlas-secrets get --raw "$API/vulnerabilitymanifestsummaries?resourceVersion=fullSpec" | jq -r '.items[] | .metadata as $m
    | select($m.labels["kubescape.io/workload-namespace"] | IN("private","public"))
    | "\($m.labels["kubescape.io/workload-namespace"])/\($m.labels["kubescape.io/workload-name"])/\($m.labels["kubescape.io/workload-container-name"]) context=\($m.labels["kubescape.io/context"]) status=\($m.annotations["kubescape.io/status"]) \(.spec.severities as $counts | ["critical","high","medium","low","negligible","unknown"] | map("\(.)=\($counts[.].all)") | join(" "))"' |
    sort >"$lists/l1.txt" || return 1
  # L2, the configuration scans: the controls each failed, did not evaluate and passed with incomplete coverage. Of the
  # statuses a control can have, those two are the ones that depend on what Kubescape could collect: not evaluated
  # (status skipped, sub-status notEvaluated) when it could collect none of the resource types the control reads, passed
  # with incomplete coverage (status passed, sub-status incompleteCoverage) when it could not collect one of them.
  # Taking away its access to Secrets can move a control into one of them, and a line that named only the failed ones
  # would show such a control as gone, or not show the change at all.
  # Storage answers a plain list of the scans from their metadata alone, with spec.controls null, so a line built from
  # it names no control whatever the scan found. The list gives the scans' names, and each scan is then read whole with
  # a GET, as netatlas reads a workload's scan for its page.
  kubectl --context kind-netatlas-secrets get workloadconfigurationscans -A -o json |
    jq -r '.items[].metadata | select(.namespace | IN("private","public")) | "\(.namespace)/workloadconfigurationscans/\(.name)"' \
      >"$work/l2-scans" || return 1
  : >"$work/l2"
  while IFS= read -r scan; do
    body=$(read_record "namespaces/$scan") || return 1
    if [ -n "$body" ]; then
      jq -r 'def ids(f): [(.spec.controls // {}) | to_entries[] | select(.value.status | f) | .key] | sort | join(",");
        "\(.metadata.namespace)/\(.metadata.name) failed=\(ids(.status == "failed"))"
          + " not-evaluated=\(ids(.status == "skipped" and .subStatus == "notEvaluated"))"
          + " incomplete=\(ids(.status == "passed" and .subStatus == "incompleteCoverage"))"' \
        <<<"$body" >>"$work/l2" || return 1
    fi
  done <"$work/l2-scans"
  sort "$work/l2" >"$lists/l2.txt" || return 1
  # L3, the profiles, without the short-lived copies storage folds into them.
  kubectl --context kind-netatlas-secrets get "$PROFILES" -A -o json | jq -r '.items[] | .metadata as $m
    | select(($m.namespace | IN("private","public")) and $m.annotations["kubescape.io/report-series-id"] == null)
    | "\($m.namespace)/\($m.labels["kubescape.io/workload-name"])/\($m.labels["kubescape.io/workload-container-name"]) status=\($m.annotations["kubescape.io/status"])"' |
    sort >"$lists/l3.txt" || return 1
  # L4, the suggested NetworkPolicies, private before public, which is their sorted order. jq -S sorts every key, so
  # every run prints one order. Storage stamps the object with the time of the read, so only its policy is kept.
  : >"$lists/l4.txt"
  for ns in private public; do
    policy=$(read_record "namespaces/$ns/generatednetworkpolicies/deployment-app") || return 1
    if [ -n "$policy" ]; then
      jq -S -c --arg ns "$ns" '{workload: "\($ns)/deployment-app", spec: .spec.spec}' <<<"$policy" >>"$lists/l4.txt" || return 1
    fi
  done
}

# Whether both workloads have all four records: a vulnerability manifest, a configuration scan, a profile that has
# ended and a suggested NetworkPolicy. While a profile learns, its status still changes, and so may the policy built
# from it, so a run that stopped then would not compare with one that stopped later. A profile ends completed, when its
# learning time is over, or as incomplete, failed or too-large (node-agent.sh).
complete() {
  local ns profiles ended
  for ns in private public; do
    grep -q "^$ns/" "$lists/l1.txt" || return 1
    grep -q "^$ns/" "$lists/l2.txt" || return 1
    profiles=$(grep -c "^$ns/" "$lists/l3.txt" || true)
    ended=$(grep -c -E "^$ns/[^ ]+ status=(completed|incomplete|failed|too-large)$" "$lists/l3.txt" || true)
    if [ "$profiles" -eq 0 ] || [ "$profiles" -ne "$ended" ]; then
      return 1
    fi
    grep -q -F "\"workload\":\"$ns/deployment-app\"" "$lists/l4.txt" || return 1
  done
}

count() {
  wc -l <"$lists/$1.txt" | tr -d ' '
}

# The workloads that have no line in L1 yet. A run has ended with L1 empty for both while the other lists were
# complete, and nothing in its log said why: that is what diagnose explains.
without_l1() {
  local ns missing=''
  for ns in private public; do
    grep -q "^$ns/" "$lists/l1.txt" 2>/dev/null || missing="$missing${missing:+ and }$ns/app"
  done
  echo "$missing"
}

# The diagnosis must never fail the run, so its kubectl calls each have a time limit.
diagnosis_kubectl() {
  kubectl --context kind-netatlas-secrets --namespace kubescape --request-timeout=20s "$@"
}

# One command of the diagnosis, its output in the file named second. A command that fails prints one line instead,
# naming it with the first line of its error, and the diagnosis goes on.
attempt() {
  local what=$1 output=$2 status=0
  shift 2
  "$@" >"$output" 2>"$work/diagnosis-error" || status=$?
  if [ "$status" -ne 0 ]; then
    echo "  $what failed (exit $status): $(head -n 1 "$work/diagnosis-error")"
  fi
  return "$status"
}

# How often the containers of a component of Kubescape restarted, from the pods diagnose read. A component that
# restarted may have logged the reason in the container before.
restarts_of() {
  local restarts
  restarts=$(jq --arg component "$1" '[.items[] | select(.metadata.labels["app.kubernetes.io/component"] == $component)
    | .status.containerStatuses[]?.restartCount] | add // 0' "$work/diagnosis-pods.json" 2>/dev/null) || restarts=0
  echo "${restarts:-0}"
}

# log_lines <workload> <scans|sbom> [--previous]: the size of a log and two selections of it, the lines at warning,
# error or fatal (the last 30) and the lines that speak of what decides whether a scan runs (the last 40). Kubescape's
# components write JSON with a level field, the Kubernetes client writes W, E or F before the date, and a line of plain
# text tells only by its words. For the node agent, whose log is long and mostly about other things, both selections
# keep only the lines that speak of an SBOM.
log_lines() {
  local workload=$1 which=current problems=. scope='' about words
  if [ "$2" = sbom ]; then
    problems=sbom scope=' that speak of an SBOM' about=sbom words='an SBOM'
  else
    about='scan|ready|available|grype|vulnerability db|vuln db|database|sbom|watch|starting|profile'
    words='a scan, being ready, the vulnerability database, an SBOM, a profile or a watch starting'
  fi
  shift 2
  if [ "$#" -gt 0 ]; then
    which=previous
  fi
  attempt "kubectl logs $workload, $which container" "$work/diagnosis-log" \
    diagnosis_kubectl logs "$workload" --all-containers "$@" || return 0
  echo "-- $workload, $which log, lines: $(wc -l <"$work/diagnosis-log" | tr -d ' '); those at warning, error or fatal$scope (last 30):"
  awk -v about="$problems" '{ line = tolower($0) }
    (line ~ /"level":"(warn|warning|error|dpanic|panic|fatal)"/ || line ~ /level=(warn|warning|error|fatal)/ ||
      line ~ /^[wef][0-9][0-9][0-9][0-9] / ||
      (substr(line, 1, 1) != "{" && line ~ /error|fail|denied|reject|unauthori|forbidden|panic/)) && line ~ about' \
    "$work/diagnosis-log" | tail -n 30 | or_none
  echo "-- $workload, $which log: lines that speak of $words (last 40):"
  awk -v about="$about" 'tolower($0) ~ about' "$work/diagnosis-log" | tail -n 40 | or_none
}

# Passes on what it reads, or says none, so an empty selection reads as one and not as a part left out.
or_none() {
  local text
  text=$(cat)
  if [ -n "$text" ]; then
    printf '%s\n' "$text"
  else
    echo "  none"
  fi
}

# What storage holds of one kind that a scan writes, with each object's status and the label L1 selects by, so a
# manifest written under other labels shows here while L1 stays empty. A list is small: storage leaves out the spec.
storage_kind() {
  local kind=$1
  if diagnosis_kubectl get "$kind.spdx.softwarecomposition.kubescape.io" --all-namespaces -o json \
    >"$work/diagnosis-kind.json" 2>"$work/diagnosis-error"; then
    jq -r --arg kind "$kind" '"-- \($kind) in storage: \(.items | length)",
      (.items | sort_by(.metadata.namespace, .metadata.name) | .[:40][] | .metadata
        | "  \(.namespace)/\(.name) status=\(.annotations["kubescape.io/status"] // "none") workload-namespace=\(.labels["kubescape.io/workload-namespace"] // "none")")' \
      "$work/diagnosis-kind.json" 2>/dev/null || echo "  jq could not read the $kind kubectl returned"
  elif grep -q -E "doesn't have a resource type|could not find the requested resource" "$work/diagnosis-error"; then
    echo "-- $kind in storage: not served"
  else
    echo "  kubectl get $kind failed: $(head -n 1 "$work/diagnosis-error")"
  fi
}

# diagnose <when> <the workloads with no line in L1>: why a workload has no vulnerability manifest, for the job's log
# alone. The lists folder is the artifact and the outcome script reads it, so nothing of this goes there. It reads no
# Secret and no environment. Each part tells apart one cause: the operator never finds the scanner ready (its database
# not loaded, or the scanner out of reach), the operator sends scans that the scanner fails, or the scanner writes
# manifests under labels L1 does not select by.
diagnose() {
  {
    echo "kubescape-secrets.sh: diagnosis, $1: no vulnerability manifest for $2"
    echo "-- the pods of kubescape:"
    if attempt "kubectl get pods" "$work/diagnosis-pods.json" diagnosis_kubectl get pods -o json; then
      jq -r '.items[] | [.status.containerStatuses[]?] as $c
        | "  \(.metadata.name) \(.status.phase) ready=\([$c[] | select(.ready)] | length)/\($c | length) restarts=\([$c[].restartCount] | add // 0) age=\(now - (.metadata.creationTimestamp | fromdateiso8601) | floor | "\(. / 60 | floor)m\(. % 60)s")"
          + ([$c[] | select(.restartCount > 0) | "; \(.name) last ended \(.lastState.terminated.reason // "unknown") exit \(.lastState.terminated.exitCode // "unknown")"]
            + [$c[] | select(.state.waiting) | "; \(.name) waiting \(.state.waiting.reason // "unknown")"] | join(""))' \
        "$work/diagnosis-pods.json" 2>/dev/null || echo "  jq could not read the pods kubectl returned"
    fi
    for component in operator kubevuln; do
      log_lines "deployment/$component" scans
      if [ "$(restarts_of "$component")" != 0 ]; then
        log_lines "deployment/$component" scans --previous
      fi
    done
    if [ "$sbom" = enable ]; then
      log_lines daemonset/node-agent sbom
      if [ "$(restarts_of node-agent)" != 0 ]; then
        log_lines daemonset/node-agent sbom --previous
      fi
    fi
    for kind in sbomsyfts vulnerabilitymanifests vulnerabilitymanifestsummaries; do
      storage_kind "$kind"
    done
    echo "-- warning events of kubescape (last 30):"
    if attempt "kubectl get events" "$work/diagnosis-out" diagnosis_kubectl get events --field-selector type=Warning; then
      tail -n 30 "$work/diagnosis-out" | or_none
    fi
    if clients=$(registry_requests); then
      echo "-- requests the probe's registry answered, by client and answer: $clients"
    else
      echo "  docker logs of the probe's registry failed, so its clients are not known"
    fi
    echo "kubescape-secrets.sh: end of the diagnosis, $1"
  } 2>&1 | redact "the diagnosis"
}

# Every 30 seconds, up to 25 minutes from when both workloads are Available. A record still missing then shows in the
# lists by its absence, and the outcome script judges it, as a line the value cost or as a measurement V5 holds void, so
# the time running out is not a failure here; only lists that cannot be read at the last poll are. At 8 minutes the
# profiles' 5 minutes of learning are over and a scan of either image has had time to end, so a workload with no
# vulnerability manifest then is explained while the poll goes on, and again at its end to show what changed.
deadline=$((SECONDS + 1500))
early=$((SECONDS + 480))
explained=0
while true; do
  written=0
  write_lists && written=1
  if [ "$written" -eq 1 ] && complete; then
    echo "kubescape-secrets.sh: both workloads have all four records"
    break
  fi
  if [ "$explained" -eq 0 ] && [ "$SECONDS" -ge "$early" ]; then
    explained=1
    missing=$(without_l1)
    if [ -n "$missing" ]; then
      diagnose "8 minutes into the poll" "$missing" || true
    fi
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "kubescape-secrets.sh: after 25 minutes, the lists hold what Kubescape recorded by then"
    break
  fi
  if [ "$written" -eq 1 ]; then
    echo "$(date -u +%H:%M:%S) lines: l1 $(count l1), l2 $(count l2), l3 $(count l3), l4 $(count l4)"
  fi
  sleep 30
done
missing=$(without_l1)
if [ -n "$missing" ]; then
  diagnose "after the poll" "$missing" || true
fi
if [ "$written" -ne 1 ]; then
  echo "kubescape-secrets.sh: Kubescape's records could not be read at the last poll, so this run has no lists" >&2
  exit 1
fi

# L5, the accounts' Secret access. kubectl auth can-i prints yes or no and exits 1 for no, which is an answer.
: >"$lists/l5.txt"
for sa in kubescape operator node-agent; do
  echo "$sa list secrets -A: $(kubectl --context kind-netatlas-secrets auth can-i list secrets --all-namespaces --as="system:serviceaccount:kubescape:$sa")" >>"$lists/l5.txt"
done

# The operator and kubevuln are where a refused read of a pull Secret, or a refused pull, shows. Of their logs this
# prints only counts: the lines that say forbidden, and of kubevuln's the lines that name the probe's registry, with
# those that say it refused the pull and those that say it could not be reached. A line that names the registry also
# names the image's digest, so 401 counts only as a number of its own, not inside a digest, a time or a longer number.
for deployment in operator kubevuln; do
  if ! log=$(kubectl --context kind-netatlas-secrets -n kubescape logs "deployment/$deployment" --all-containers 2>/dev/null); then
    echo "kubescape-secrets.sh: the log of $deployment could not be read"
    continue
  fi
  echo "kubescape-secrets.sh: lines that say forbidden in the log of $deployment: $(grep -c -i forbidden <<<"$log" || true)"
  if [ "$deployment" = kubevuln ]; then
    named=$(grep -F "$address" <<<"$log" || true)
    echo "kubescape-secrets.sh: lines of kubevuln's log that name the probe's registry: $(grep -c . <<<"$named" || true), of which refused (401 or unauthorized): $(grep -c -i -E '(^|[^0-9a-z.])401([^0-9a-z]|$)|unauthorized' <<<"$named" || true), could not reach it (refused, no route, timeout, or https): $(grep -c -i -E 'connection refused|no route to host|i/o timeout|deadline exceeded|HTTP response to HTTPS client' <<<"$named" || true)"
  fi
done
registry_line

for list in l1 l2 l3 l4 l5; do
  echo "== $run $list"
  cat "$lists/$list.txt"
done
