#!/usr/bin/env bash
# Builds netatlas and installs it with its chart in atlas-a, reading atlas-a with its own
# ServiceAccount and atlas-b with a reader token. The token and the CA go from one cluster to the
# other through a pipe and are never printed.
set -euo pipefail

cd "$(dirname "$0")/../.."

IMAGE=netatlas:e2e
GENERATED=e2e/.generated

# 1. The token of the read access that kubescape.sh installed in atlas-b with the chart in access mode, which
# Kubernetes fills in. So kubescape.sh runs first.
for attempt in $(seq 90); do
  [ -n "$(kubectl --context kind-atlas-b -n netatlas-access get secret netatlas-token -o go-template='{{if .data}}{{if .data.token}}filled{{end}}{{end}}')" ] && break
  if [ "$attempt" -eq 90 ]; then
    echo "install.sh: netatlas-token in atlas-b holds no token after 90 seconds: scripts/e2e/kubescape.sh installs it, run that first" >&2
    exit 1
  fi
  sleep 1
done

# 2. The same token and CA in atlas-a, as the Secret the chart mounts. The go-template writes the new
# Secret's manifest with the values still base64, straight into kubectl apply.
kubectl --context kind-atlas-a create namespace netatlas --dry-run=client -o yaml | kubectl --context kind-atlas-a apply -f -
kubectl --context kind-atlas-b -n netatlas-access get secret netatlas-token -o go-template='apiVersion: v1
kind: Secret
type: Opaque
metadata:
  name: netatlas-atlas-b
  namespace: netatlas
data:
  token: {{index .data "token"}}
  ca.crt: {{index .data "ca.crt"}}
' | kubectl --context kind-atlas-a apply -f -

# 3. The values, with atlas-b's API server and its Prometheus NodePort at atlas-b's address on the kind
# network, which atlas-a's pods reach. And the battery's password, made once for this machine in a git-ignored
# file only its owner reads, so none is written in the repository; the sign-in setup of the kind journeys
# (playwright.kind.config.ts) reads the same file. A file already there is kept, so a run against an install
# made earlier signs in with that install's password.
ATLAS_B_IP=$(docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' atlas-b-control-plane)
mkdir -p "$GENERATED"
sed -e "s|ATLAS_B_SERVER|https://$ATLAS_B_IP:6443|" -e "s|ATLAS_B_IP|$ATLAS_B_IP|g" e2e/values.template.yaml > "$GENERATED/values.yaml"
node scripts/e2e/test-password.mjs "$GENERATED/login-password"

# 4. The image, loaded into atlas-a, and the chart. --set-file reads the password from its file, so it is
# in no command line. The build annotation rolls the pod on every
# install, so a rebuilt image with the same tag is the one that runs. --load puts the image into
# docker, where kind load reads it, also when the builder in use is a BuildKit container, as in CI,
# where the BuildKit inside docker is too old for the Dockerfile.
docker buildx build --load --tag "$IMAGE" .
kind load docker-image "$IMAGE" --name atlas-a
# Helm refuses to install a chart whose dependency is missing from charts/, which git ignores, even with Kubescape off,
# and this script also runs on its own after a code change. Fetched and checked as kubescape.sh fetches and checks it,
# for its reasons.
helm dependency update charts/netatlas
bash scripts/kubescape-chart-digest.sh
git diff --exit-code -- charts/netatlas/Chart.lock
helm upgrade --install netatlas charts/netatlas --kube-context kind-atlas-a --namespace netatlas \
  --values "$GENERATED/values.yaml" \
  --set-file login.password="$GENERATED/login-password" \
  --set image.repository=netatlas --set image.tag=e2e --set image.pullPolicy=Never \
  --set-string podAnnotations.build="$(date -u +%Y%m%dT%H%M%SZ)" \
  --wait --timeout 300s
