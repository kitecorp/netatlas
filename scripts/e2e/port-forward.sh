#!/usr/bin/env bash
# The web server of the journeys that run against kind clusters: kubectl port-forward on <port> to a netatlas Service,
# started again a second after each exit. With the port alone it reaches netatlas in atlas-a, as
# playwright.kind.config.ts runs it. The context, namespace and Service name another release:
# playwright.proxy.config.ts passes them for the release behind oauth2-proxy in atlas-a,
# playwright.ambient.config.ts for the release in the ambient cluster, and playwright.cilium.config.ts for the release
# in the Cilium cluster. A port-forward ends when the pod it reached goes,
# and journey 25 restarts netatlas, so a single one would leave every journey after it with nothing to reach. Playwright
# starts this script as the leader of a process group of its own and stops it by killing that group, which takes the
# loop and its kubectl with it; nothing here outlives the run.
set -u

port="${1:?usage: port-forward.sh <port> [context] [namespace] [service]}"
context="${2:-kind-atlas-a}"
namespace="${3:-netatlas}"
service="${4:-netatlas}"

while true; do
  kubectl --context "$context" -n "$namespace" port-forward "svc/$service" "${port}:80"
  sleep 1
done
