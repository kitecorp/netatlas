#!/usr/bin/env bash
# bash scripts/e2e/proxy.sh [remove]
# Installs proxied, the netatlas release in atlas-a that the proxy journey (playwright.proxy.config.ts) signs in to, in
# a namespace of its own. It runs with login.type proxy: the chart's oauth2-proxy stands in front of netatlas and signs
# people in from an htpasswd file of two names, e2e-writer, the one name in login.proxy.writers, and e2e-reader. Their
# passwords are made at run time in git-ignored files the journey reads, and reach the cluster only as hashes, in the
# Secret proxy-secret.mjs writes straight into kubectl apply.
# It runs after install.sh, whose image netatlas:e2e it installs and whose fetch of Kubescape's chart into charts/ Helm
# needs. With remove, it takes away all it made: the release, its namespace and the two password files. Remove it before
# the kind journeys run again, since a release more in atlas-a changes their counts.
set -euo pipefail

cd "$(dirname "$0")/../.."

CONTEXT=kind-atlas-a
RELEASE=proxied
NAMESPACE=netatlas-proxied
SECRET=proxied-oauth2
WRITER=e2e-writer
READER=e2e-reader
WRITER_PASSWORD=e2e/.generated/proxy-writer-password
READER_PASSWORD=e2e/.generated/proxy-reader-password

case "${1:-}" in
  '') ;;
  remove)
    # Before the namespace: Helm keeps the release there, and the release names proxied's cluster-wide roles and
    # bindings.
    helm uninstall "$RELEASE" --kube-context "$CONTEXT" --namespace "$NAMESPACE" --ignore-not-found
    kubectl --context "$CONTEXT" delete namespace "$NAMESPACE" --ignore-not-found --wait=true --timeout=120s
    rm -f "$WRITER_PASSWORD" "$READER_PASSWORD"
    exit 0
    ;;
  *)
    echo 'usage: bash scripts/e2e/proxy.sh [remove]' >&2
    exit 2
    ;;
esac

# The release's values. --set-json for the lists, since an oauth2-proxy flag holds a = of its own.
VALUES=(
  --set mode=writer
  # The image install.sh loaded into atlas-a, which the node has, so it pulls nothing for it. Not image.pullPolicy=Never
  # as install.sh sets: the chart gives oauth2-proxy's container the same policy, and its image is one the node pulls.
  --set image.repository=netatlas --set image.tag=e2e --set image.pullPolicy=IfNotPresent
  # Its own cluster alone, under the name the journey opens.
  --set-json 'clusters=[{"name":"local","login":{"type":"inCluster"}}]'
  # With the chart's NetworkPolicy on, kindnet would drop the journey's calls from another pod (a timeout, not a
  # refusal), and the journey shows that only the proxy reaches netatlas with no NetworkPolicy enforcer.
  --set networkPolicy.enabled=false
  --set login.type=proxy
  --set login.proxy.existingSecret="$SECRET"
  # The address playwright.proxy.config.ts opens through its port-forward to the Service.
  --set login.proxy.address=http://localhost:3001
  # Where the chart mounts the Secret's htpasswd key. With an htpasswd file oauth2-proxy shows its own form and needs no
  # e-mail rule.
  --set-json 'login.proxy.args=["--htpasswd-file=/etc/oauth2-proxy/htpasswd"]'
  --set-json "login.proxy.writers=[\"$WRITER\"]"
  # Rolls the pod on every install, as install.sh does, so a rebuilt image with the same tag is the one that runs.
  --set-string podAnnotations.build="$(date -u +%Y%m%dT%H%M%SZ)"
)

node scripts/e2e/test-password.mjs "$WRITER_PASSWORD"
node scripts/e2e/test-password.mjs "$READER_PASSWORD"
kubectl --context "$CONTEXT" create namespace "$NAMESPACE" --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -
# Before the release, whose pod takes its secrets from it as it starts.
node scripts/e2e/proxy-secret.mjs "$NAMESPACE" "$SECRET" "$WRITER=$WRITER_PASSWORD" "$READER=$READER_PASSWORD" |
  kubectl --context "$CONTEXT" apply -f -
helm upgrade --install "$RELEASE" charts/netatlas --kube-context "$CONTEXT" --namespace "$NAMESPACE" \
  "${VALUES[@]}" \
  --wait --timeout 300s
