# The images the kind clusters of scripts/e2e run, each pinned by digest so a rerun gets the same: up.sh (the battery)
# and node-agent.sh (the node agent's cluster) source this file, the one place each is written, which the manifests'
# FORTIO_IMAGE and BUSYBOX_IMAGE stand for.

# kind v0.33.0's node image.
NODE_IMAGE='kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'
# fortio, for the servers outside the clusters and the workloads that call them.
FORTIO_IMAGE='fortio/fortio:1.76.0@sha256:3dd31ddeb4f962a1dae8cc2a0bce62c408ac830c8435bbea51b1e0fd4c8f7181'
# busybox, for the node agent's callers that are not HTTP loads: a TCP call by address, and a call an init container makes.
BUSYBOX_IMAGE='busybox:1.37.0@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec'
