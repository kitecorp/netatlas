# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Every image this file pulls is pinned by digest, so the image the release scans is the image it pushes. COPY --exclude
# below needs the Dockerfile syntax 1.19 or later. Dependabot moves the two node pins (.github/dependabot.yml), because it
# reads FROM lines; it does not read the syntax line above, which moves by hand.

# The node image of the build machine's own platform, for the two stages that run programs: the build, and the stage
# below that takes Alpine's package manager out of the files of the platform being built. So neither emulates a
# platform, and one pin serves both.
FROM --platform=$BUILDPLATFORM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build-machine

# The build runs once, on the build machine's own platform; Next.js's standalone output is plain
# JavaScript, so the same files serve amd64 and arm64.
FROM build-machine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The node image of the platform being built. A stage of its own, and not an image named in COPY --from, so that it is a
# FROM line Dependabot moves; it runs nothing, so no platform is emulated.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS node

# The files of the last stage: the node image of the platform being built, without what the server never runs. The
# server runs node and nothing else, so the copy leaves out npm, npx, the C headers for building native modules, node's
# docs and the image's entrypoint script; npm carried every high vulnerability found in the image of 0.2.1. It also
# leaves out var/cache/apk, which holds index archives only apk reads, and usr/bin/pinentry, a link the node image keeps
# to a file it does not have. None of those files belongs to a package that stays, so Alpine's list of installed
# packages stays true for a scanner. The node image's own documentation (docs/BestPractices.md in nodejs/docker-node,
# "Smaller images without npm/yarn") copies node onto alpine and installs its libraries with a RUN; the node image holds
# them.
# Alpine's package manager, apk-tools, goes too: it and the libraries only it needs, libssl3, libcrypto3 and zlib, held
# every finding of Artifact Hub's report on the image of 0.5.0, and node loads none of them: it loads musl, libstdc++,
# libgcc and, on amd64, libatomic, and carries its own TLS library. apk removes them itself, so the list of installed
# packages a scanner reads loses each one with its files, and busybox's ssl_client with them, which Alpine installs only
# beside libssl3. The certificate bundle came with apk-tools and stays for a person who runs the image with node's
# --use-system-ca, the one way node reads it; the chart does not. The add marks it wanted, so the del keeps it. With no
# repository and no cache, apk works from its list of installed packages alone and leaves no cache folder behind, and
# the audit fails the build if that list and the files disagree. Its lines for changed extended attributes (x) are left
# out: an attribute seen here was put on the file by the build host's kernel, whose security module labels every file
# CI's host writes, and says nothing about the package's files. That gives up noticing a changed file capability; a
# file whose content changed is still reported, as U.
# The stage runs on the build machine's platform with that platform's apk, which reads and changes the files of the
# platform being built under --root as data. --no-scripts keeps every program of that platform from running, so
# nothing is emulated: none of the removed packages has a script, and the one trigger it skips, busybox's, makes applet
# links the image already has. CI's host registers an emulator for another job, so an emulated apk would pass there
# unseen: the first check fails the build instead. The network is off, so the build fetches nothing and the image the
# release scans is the one it pushes.
# apk writes the build's time on what it changes and in its log. The log goes back as the node image had it, and every
# path apk changed takes the node image's own time (find compares whole seconds, hence the second's wait), so this layer
# is the same bytes on every build and an upgrade on the same node image pulls only the server's layers.
FROM build-machine AS files
ARG BUILDARCH
COPY --from=node \
     --exclude=usr/local/lib/node_modules \
     --exclude=usr/local/bin/npm \
     --exclude=usr/local/bin/npx \
     --exclude=usr/local/include \
     --exclude=usr/local/share/doc \
     --exclude=usr/local/share/man \
     --exclude=usr/local/bin/docker-entrypoint.sh \
     --exclude=var/cache/apk \
     --exclude=usr/bin/pinentry \
     / /files/
RUN --network=none set -eu; \
    case "$BUILDARCH" in amd64) arch=x86_64 ;; arm64) arch=aarch64 ;; *) arch=$BUILDARCH ;; esac; \
    if [ "$(apk --print-arch)" != "$arch" ]; then \
      echo "the files stage runs apk for $(apk --print-arch), not for the build machine's $arch, so it is emulated" >&2; \
      exit 1; \
    fi; \
    files_apk() { apk --root /files --no-network --no-cache --repositories-file /dev/null "$@"; }; \
    cp -p /files/var/log/apk.log /tmp/apk.log; \
    touch /tmp/before; \
    sleep 1; \
    files_apk --no-scripts add ca-certificates-bundle; \
    files_apk --no-scripts del apk-tools; \
    audit=$(files_apk audit --system); \
    audit=$(printf '%s\n' "$audit" | grep -v '^x ' || true); \
    if [ -n "$audit" ]; then \
      printf '%s\n' "$audit" "Alpine's list of installed packages and the files disagree on the lines above" >&2; \
      exit 1; \
    fi; \
    cp -p /tmp/apk.log /files/var/log/apk.log; \
    find /files -newer /tmp/before -exec touch -h -r /files/etc/alpine-release {} +

# The last stage has no RUN, so buildx assembles each platform's image without emulating it. It starts empty and takes
# the files above whole.
FROM scratch
COPY --from=files /files/ /
LABEL org.opencontainers.image.source=https://github.com/kitecorp/netatlas
LABEL org.opencontainers.image.licenses=Apache-2.0
LABEL org.opencontainers.image.description="See the network policies of several Kubernetes clusters from one place."
WORKDIR /app
# An empty stage has no environment, so the PATH is the node image's own.
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# The image's node user, by number, so a kubelet can check runAsNonRoot.
USER 1000:1000
EXPOSE 3000
CMD ["node", "server.js"]
