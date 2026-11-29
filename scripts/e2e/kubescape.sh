#!/usr/bin/env bash
# Installs Kubescape's storage alone in atlas-b (e2e/kubescape-values.yaml) and writes the fixed results of
# src/model/fixtures/kubescape/ into it, so the findings journeys read the same figures on every run. Run it
# after up.sh, and again after anything that starts storage again (up.sh after journey 99): storage runs its
# cleanup when it starts, and that deletes the results of Istio's injected containers, which no Deployment's
# template names, and the manifest of the pause image, which no container runs. Safe to rerun: each object is
# deleted, then created again.
set -euo pipefail

cd "$(dirname "$0")/../.."

FIXTURES=src/model/fixtures/kubescape
KINDS=vulnerabilitymanifestsummaries,workloadconfigurationscansummaries,vulnerabilitymanifests,workloadconfigurationscans

helm upgrade --install kubescape kubescape-operator --repo https://kubescape.github.io/helm-charts/ --version 1.42.0 \
  --skip-crds --kube-context kind-atlas-b -n kubescape --create-namespace \
  -f e2e/kubescape-values.yaml --wait --timeout 5m
kubectl --context kind-atlas-b wait --for=condition=Available apiservice/v1beta1.spdx.softwarecomposition.kubescape.io --timeout=180s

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

echo "kubescape fixtures: $(kubectl --context kind-atlas-b get "$KINDS" --all-namespaces -o name | wc -l | tr -d ' ')"
