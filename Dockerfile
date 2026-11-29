# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Every image this file pulls is pinned by digest, so the image the release scans is the image it pushes. COPY --exclude
# below needs the Dockerfile syntax 1.19 or later. Dependabot moves the two node pins (.github/dependabot.yml), because it
# reads FROM lines; it does not read the syntax line above, which moves by hand.

# The build runs once, on the build machine's own platform; Next.js's standalone output is plain
# JavaScript, so the same files serve amd64 and arm64.
FROM --platform=$BUILDPLATFORM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The node image of the platform being built. A stage of its own, and not an image named in COPY --from, so that it is a
# FROM line Dependabot moves; it runs nothing, so no platform is emulated.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS node

# The last stage has no RUN, so buildx assembles each platform's image without emulating it. The server runs node and
# nothing else, so the stage starts empty and takes the node image of the platform being built without npm, npx, the C
# headers for building native modules, node's docs and the image's entrypoint script; npm carried every high
# vulnerability found in the image of 0.2.1. None of those files belongs to an Alpine package, so Alpine's list of
# installed packages stays true for a scanner. The node image's own documentation (docs/BestPractices.md in
# nodejs/docker-node, "Smaller images without npm/yarn") copies node onto alpine and installs its libraries with a RUN;
# the node image holds them.
FROM scratch
COPY --from=node \
     --exclude=usr/local/lib/node_modules \
     --exclude=usr/local/bin/npm \
     --exclude=usr/local/bin/npx \
     --exclude=usr/local/include \
     --exclude=usr/local/share/doc \
     --exclude=usr/local/share/man \
     --exclude=usr/local/bin/docker-entrypoint.sh \
     / /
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
