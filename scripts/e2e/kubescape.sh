#!/usr/bin/env bash
# Installs netatlas's chart in atlas-b as a cluster netatlas reads would have it: access mode, whose account and roles
# the journeys' global setup uses when it adds atlas-b on the page, with Kubescape on and its storage alone
# (e2e/kubescape-values.yaml). Then it writes the fixed results of src/model/fixtures/kubescape/ into storage, with the
# example objects of e2e/kubescape-examples/ after them, so the findings journeys read the same figures on every run,
# and the connection profiles Kubescape's node agent recorded in a trial, and checks that storage builds from them the
# NetworkPolicies it suggested in that trial. Run it after up.sh
# and before the journeys, and again after anything that starts storage again (up.sh after journey 99): storage runs its
# cleanup when it starts, and that deletes the results of Istio's injected containers, which no Deployment's template
# names, and the manifest of the pause image, which no container runs, and by its source the profiles of a pod template
# no pod runs (deleteByTemplateHashOrWlid in kubescape/storage's pkg/registry/file/cleanup.go). Safe to rerun: the CRDs
# and the release are applied again, and each result and profile is deleted, then created again.
set -euo pipefail

cd "$(dirname "$0")/../.."

FIXTURES=src/model/fixtures/kubescape
KINDS=vulnerabilitymanifestsummaries,workloadconfigurationscansummaries,vulnerabilitymanifests,workloadconfigurationscans
PROFILES=containerprofiles.spdx.softwarecomposition.kubescape.io

# git ignores Kubescape's packaged chart, and Helm refuses to install a chart whose dependency is missing from charts/.
# update, not build: build refuses a repository this machine's Helm has not added. Chart.yaml pins the version exactly,
# so update writes the committed Chart.lock again. The lock names the version only, and Helm compares no digest of the
# file it downloads, so the content check compares the archive's bytes with the sha256 the repository commits, and the
# lock check then refuses a lock that names another version.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock

# Helm creates a chart's CRDs only on its first install, so they are applied on every run, as a release that turns
# Kubescape on later must do. This also restores a CRD that test/kind-chart/crd-check.test.ts deleted and did not put
# back.
kubectl --context kind-atlas-b apply -f deploy/kubescape-crds.yaml
# A setup of an earlier netatlas may have left objects in atlas-b with the setup's label, such as the writer pair it made
# beside a release without the writer role, and Helm will not install an object of the same name over one of another
# owner. A setup now makes nothing beside the release, so these find only what such a run left. The release makes the
# log Role netatlas-logs in Kubescape's namespace, where a setup without a release may have made one of the same name.
kubectl --context kind-atlas-b -n netatlas-access delete serviceaccount,role,rolebinding,secret -l app.kubernetes.io/managed-by=netatlas-setup --ignore-not-found
kubectl --context kind-atlas-b -n kubescape delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup --ignore-not-found
kubectl --context kind-atlas-b delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup --ignore-not-found
# access.writer=true: the journeys' global setup sets atlas-b up in mode writer, and journey 23 applies there with
# netatlas's own account, which the release's writer role lets it do.
helm upgrade --install netatlas charts/netatlas --kube-context kind-atlas-b --namespace netatlas-access --create-namespace \
  --set mode=access --set access.writer=true --values e2e/kubescape-values.yaml --wait --timeout 5m
kubectl --context kind-atlas-b wait --for=condition=Available apiservice/v1beta1.spdx.softwarecomposition.kubescape.io --timeout=180s

# Storage starts its cleanup as it starts, beside its API, and the API answers before that pass ends: after a restart of
# storage, the pass deleted the pause image's manifest after this script had written it (measured: the script printed
# 15 fixtures, and 14 were left a minute later). So nothing is written before storage logs the line that ends the pass,
# "finished cleanup task. sleeping..." (RunCleanupTask, pkg/registry/file/cleanup.go line 287 in kubescape/storage
# v0.0.382, the storage of the Kubescape that charts/netatlas/Chart.yaml pins). Read the line again whenever that version
# moves: a storage that words it otherwise fails here and never skips the wait. The log is the pod's of the
# Deployment's current revision, not a pod still terminating after an upgrade or a restart. The pass took 4 s on a Mac
# (measured); the wait gives it 120 s.
kubectl --context kind-atlas-b -n kubescape rollout status deployment/storage --timeout=300s
storage_revision=$(kubectl --context kind-atlas-b -n kubescape get deployment storage -o jsonpath='{.metadata.annotations.deployment\.kubernetes\.io/revision}')
storage_template=$(kubectl --context kind-atlas-b -n kubescape get replicasets -l app=storage -o json |
  yq -p=json -e ".items[] | select(.metadata.annotations[\"deployment.kubernetes.io/revision\"] == \"$storage_revision\") | .metadata.labels[\"pod-template-hash\"]")
storage_pod=$(kubectl --context kind-atlas-b -n kubescape get pods -l app=storage,pod-template-hash="$storage_template" -o json |
  yq -p=json -e '[.items[] | select(.metadata.deletionTimestamp == null)] | .[0].metadata.name')
CLEANUP_ENDED='"msg":"finished cleanup task. sleeping..."'
for attempt in $(seq 60); do
  if log=$(kubectl --context kind-atlas-b -n kubescape logs "pod/$storage_pod" 2>&1) && grep -qF "$CLEANUP_ENDED" <<<"$log"; then
    break
  fi
  if [ "$attempt" -eq 60 ]; then
    echo "kubescape.sh: storage's pod $storage_pod did not log $CLEANUP_ENDED within 120 s; its last lines:" >&2
    tail -n 20 <<<"$log" >&2
    exit 1
  fi
  sleep 2
done

# create, not apply: the files keep the uid they were read with, and storage gives a written object a new
# one, so an apply of the same file fails with "field is immutable". create also adds no last-applied
# annotation, so what storage serves back is the fixture.
# --validate=false: storage's published schema lists VulnerabilityMetadata as a required field, but its JSON
# writes that field's contents inline, so a check against that schema refuses storage's own manifests.
# kubectl runs that check itself when it cannot yet tell that the server checks fields: measured right after
# the APIService turned Available, where the first create was refused and the same file passed a minute later.
for f in "$FIXTURES"/*.get.json; do
  kubectl --context kind-atlas-b delete -f "$f" --ignore-not-found
  kubectl --context kind-atlas-b create --validate=false -f "$f"
done

# Examples, not recordings: atlas-b runs no scan, so Kubescape never writes a summary with loaded counts here. The
# summary is the recorded recommender summary with what kubevuln v0.3.578 adds after a scan with relevancy (StoreCVE and
# StoreCVESummary in repositories/apiserver.go): the label filtered, loaded counts, and a reference to a loaded list
# named by the container instance's slug. That list is the recorded fortio image manifest, renamed, labelled filtered,
# with relevancy, and cut to 10 of its 12 matches. Its other labels and annotations are still the image manifest's, not
# the ones kubevuln writes on a loaded list, and the cut is made up so that Only in loaded packages visibly narrows the
# list: every match of that image sits in /usr/bin/fortio, so kubevuln keeps all of them or none. netatlas reads only a
# list's matches. The summary keeps the recorded one's name, so it replaces it. Written after the recordings and in the
# same way, deleted then created.
for f in e2e/kubescape-examples/*.json; do
  kubectl --context kind-atlas-b delete -f "$f" --ignore-not-found
  kubectl --context kind-atlas-b create --validate=false -f "$f"
done

echo "kubescape fixtures: $(kubectl --context kind-atlas-b get "$KINDS" --all-namespaces -o name | wc -l | tr -d ' ')"

# The profiles, written as the results above are. A list item is how a LIST shows a profile, without its spec, so it is
# not an object to write. Run 3's profiles of client, server and recommender name the pod template each ran in the
# trial; they are written with the template that workload's pod runs in atlas-b, as Kubescape copies it from the pod's
# pod-template-hash label, so they are the records of the version that runs here. client's and server's templates
# differ from the trial's, and client's also from one machine to another, because its template carries the outside
# container's address. Run 1's client profile keeps its hash, an earlier version, and late's two keep theirs, of a
# workload atlas-b does not run. No pod runs those three templates, so storage's cleanup deletes them each time storage
# starts (its other runs are 240h apart, e2e/kubescape-values.yaml), and the global setup then asks for this script.
# Only the profiles of shop and traffic, the namespaces of these workloads in atlas-b (scripts/e2e/up.sh): the folder
# also holds the node-agent job's records of mesh and init (scripts/e2e/node-agent.sh), which the unit tests read and
# which name namespaces atlas-b does not have, so storage refuses them.
for f in "$FIXTURES"/containerprofiles.shop.*.json "$FIXTURES"/containerprofiles.traffic.*.json; do
  namespace='' app=''
  case "$f" in
    *.list-item.json) continue ;;
    *.replicaset-client-7bd77d9764-*) namespace=traffic app=client ;;
    *.replicaset-server-bd67554f-*) namespace=traffic app=server ;;
    *.replicaset-recommender-587c8cb65-*) namespace=shop app=recommender ;;
  esac
  kubectl --context kind-atlas-b delete -f "$f" --ignore-not-found
  if [ -z "$app" ]; then
    kubectl --context kind-atlas-b create --validate=false -f "$f"
  else
    template=$(kubectl --context kind-atlas-b -n "$namespace" get pods -l app="$app" -o jsonpath='{.items[0].metadata.labels.pod-template-hash}')
    kubectl label --local -f "$f" kubescape.io/instance-template-hash="$template" --overwrite -o json |
      kubectl --context kind-atlas-b create --validate=false -f -
  fi
done

echo "kubescape profiles: $(kubectl --context kind-atlas-b get "$PROFILES" --all-namespaces -o name | wc -l | tr -d ' ')"

# Storage builds a workload's suggested NetworkPolicy each time it is read, from the workload's profiles in its
# namespace, an earlier version's included (Get in kubescape/storage's pkg/registry/file/generatednetworkpolicy.go), so
# from these profiles it must build the policies it built from them in the trial. Only the policy and the addresses it
# names are compared, because storage stamps the object with the time of the read; sort_keys puts both sides' keys in
# one order, and -p=json reads both as JSON, where yq reads standard input as YAML by default.
policy_body() {
  yq -p=json -o=json -I=0 'sort_keys(..) | {"spec": .spec.spec, "policyRef": .policyRef}'
}

# Storage answers NotFound until it holds a profile of the workload, so it is given 12 reads, 10 s apart.
served_policy() {
  local attempt
  for attempt in $(seq 12); do
    kubectl --context kind-atlas-b get --raw "/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/$1/generatednetworkpolicies/$2" && return 0
    [ "$attempt" -eq 12 ] || sleep 10
  done
  return 1
}

different=0
for policy in traffic/deployment-client shop/deployment-recommender; do
  namespace=${policy%/*} name=${policy#*/}
  want=$(policy_body <"$FIXTURES/generatednetworkpolicies.$namespace.$name.json")
  if ! served=$(served_policy "$namespace" "$name"); then
    echo "kubescape.sh: storage built no $name in $namespace from the profiles in 12 reads, 10 s apart" >&2
    different=1
    continue
  fi
  got=$(policy_body <<<"$served")
  if [ "$got" != "$want" ]; then
    echo "kubescape.sh: storage's $name in $namespace is not the fixture's" >&2
    echo "fixture: $want" >&2
    echo "storage: $got" >&2
    different=1
  fi
done
[ "$different" -eq 0 ] || exit 1
echo "generated policies: deployment-client and deployment-recommender equal the fixtures"
