#!/usr/bin/env bash
# The kind journeys' web server (playwright.kind.config.ts): kubectl port-forward to netatlas in atlas-a on <port>,
# started again a second after each exit. A port-forward ends when the pod it reached goes, and journey 25 restarts
# netatlas, so a single one would leave every journey after it with nothing to reach. Playwright starts this script as
# the leader of a process group of its own and stops it by killing that group, which takes the loop and its kubectl with
# it; nothing here outlives the run.
set -u

port="${1:?usage: port-forward.sh <port>}"

while true; do
  kubectl --context kind-atlas-a -n netatlas port-forward svc/netatlas "${port}:80"
  sleep 1
done
