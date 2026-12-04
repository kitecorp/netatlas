# shellcheck shell=bash disable=SC2034
# The images the kind clusters of scripts/e2e run, and those run beside them, each pinned by digest so a rerun gets the
# same: up.sh (the battery), node-agent.sh (the node agent's cluster), ambient.sh (the ambient cluster), cilium.sh (the
# Cilium cluster), kubescape-secrets.sh and its workflow source this file, the one place each is written, which the manifests'
# FORTIO_IMAGE and BUSYBOX_IMAGE stand for. No line here reads a variable: the scripts that source the file do, which is
# why shellcheck is told not to call them unused.

# kind v0.33.0's node image.
NODE_IMAGE='kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'
# kind v0.33.0's node image of Kubernetes 1.36, for the Cilium cluster (cilium.sh): Cilium 1.20 is tested on Kubernetes
# 1.33 to 1.36 only, so that cluster does not run NODE_IMAGE.
CILIUM_NODE_IMAGE='kindest/node:v1.36.4@sha256:099e049362a1526b2db71494e1947aae99bd16290d7c895f2b7ea312e3cbfaed'
# fortio, for the servers outside the clusters and the workloads that call them.
FORTIO_IMAGE='fortio/fortio:1.76.0@sha256:3dd31ddeb4f962a1dae8cc2a0bce62c408ac830c8435bbea51b1e0fd4c8f7181'
# busybox, for the node agent's callers that are not HTTP loads: a TCP call by address, and a call an init container makes.
BUSYBOX_IMAGE='busybox:1.37.0@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec'
# Docker's registry, which serves the probe image of the Kubescape measurement beside its cluster, behind a password the
# run makes (docs/kubescape.md, "The probe image").
REGISTRY_IMAGE='registry:3.1.2@sha256:82f6ff4a7f982960c8aa51617fea3aabc485df6e55cce80d22deb1de36f1bc3c'
# Apache's httpd, for its htpasswd alone: it turns that password into the bcrypt line the registry takes.
HTPASSWD_IMAGE='httpd:2.4.71-alpine@sha256:32bd0639bcc4917ef1fd9363a1d9dd2dd9c498565118b062a10d51e43a5c3a24'
# Cilium 1.20.5's agent, operator and Envoy, for the Cilium cluster (cilium.sh), which passes each to its chart as the
# image's override. Each digest is that of the image index, which holds an arm64 image for the runners. The Envoy tag
# is the one Cilium's chart names at 1.20.5. The operator is the generic one, the chart's own choice outside a cloud.
CILIUM_IMAGE='quay.io/cilium/cilium:v1.20.5@sha256:aa72499f075ad729947ea91b026218aceba24f1a8e4534bf36b8368c7c561526'
CILIUM_OPERATOR_IMAGE='quay.io/cilium/operator-generic:v1.20.5@sha256:c6e7de6665aa9701db86c4fe46828a75a0d167afe084a9ffb5bce34b2c4fa8c4'
CILIUM_ENVOY_IMAGE='quay.io/cilium/cilium-envoy:v1.39.6-1794557904-dee711ff0e84b106edd0abcdd71961af1b870359@sha256:bdef13043ebaa7b9dcd8e3a86be41080bb5369e017cd759a12daf89e2b8fafe7'
