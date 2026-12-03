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
# libgcc and, on amd64, libatomic, and carries its own TLS library. The shell, busybox, goes as well. It held the
# finding of the image's scan on 3 December 2026, whose fix was in no published node or Alpine image; taking the fixed
# package from Alpine's repository would need the network here, and the server starts no program but node. With it go
# busybox-binsh, its /bin/sh; alpine-baselayout, which needs /bin/sh; and musl-utils with scanelf, which only
# musl-utils needs: its ldd is a shell script, and node runs none of its programs. apk removes them itself, so the list
# of installed packages a scanner reads loses each one with its files, and busybox's ssl_client with them, which Alpine
# installs only beside libssl3. apk keeps a package that another one still needs and exits 0 all the same, so the build
# fails if that list still names busybox. The add marks two packages wanted, so the del keeps them: the certificate
# bundle, which came with apk-tools and stays for a person who runs the image with node's --use-system-ca, the one way
# node reads it (the chart does not), and alpine-baselayout-data, which came with alpine-baselayout and holds
# /etc/passwd and /etc/group, where the node user is named. With no repository and no cache, apk works from its list
# of installed packages alone and leaves no cache folder behind, and the audit fails the build if that list and the
# files disagree. Its lines for changed extended attributes (x) are left out: an attribute seen here was put on the
# file by the build host's kernel, whose security module labels every file CI's host writes, and says nothing about
# the package's files. That gives up noticing a changed file capability; a file whose content changed is still
# reported, as U.
# busybox's trigger made a link to it for each of its programs in /bin, /sbin, /usr/bin and /usr/sbin. No package owns
# those links, so apk leaves them naming a file that is gone, and gone-links.js below removes them. Then the build fails
# unless those four folders are empty: a check by the folders needs no list of package names, so a shell from another
# package, or one that no package owns, stops the build too.
# apk also removes each folder only alpine-baselayout owned once it is empty, /tmp, /var/tmp, /run, /proc, /sys and /dev
# among them. /tmp comes back with the node image's mode and owner, since node and Next.js write their temporary files
# there and a container run with plain docker run has no volume on it; the chart mounts one. The others stay out: the
# runtime makes each folder it mounts, /proc, /sys and /dev among them, as it makes /etc/netatlas for the chart, and the
# server reads no other one.
# The stage runs on the build machine's platform with that platform's apk and node, which read and change the files of
# the platform being built under --root as data. --no-scripts keeps every program of that platform from running, so
# nothing is emulated: none of the removed packages has a script that runs on removal, and busybox's trigger goes with
# busybox. CI's host registers an emulator for another job, so an emulated apk would pass there unseen: the first check
# fails the build instead. The network is off, so the build fetches nothing and the image the release scans is the one
# it pushes.
# apk writes the build's time on what it changes and in its log. The log goes back as the node image had it, and every
# path this stage changed takes the node image's own time (find compares whole seconds, hence the second's wait), so
# this layer is the same bytes on every build and an upgrade on the same node image pulls only the server's layers.
FROM build-machine AS files
ARG BUILDARCH
# A link that no package owns and whose target is gone was made by busybox's trigger, so it goes. A link a package owns
# stays in Alpine's list of installed packages, so one whose target is gone fails the build instead of leaving that list
# untrue. Each link is followed inside the files, as the running image will follow it, and not in this stage's own
# root, where an absolute target would name the build machine's file.
COPY <<'JS' /gone-links.js
const fs = require('node:fs');
const path = require('node:path').posix;

const root = process.argv[2];
// The runtime mounts these when the container starts, so etc/mtab, alpine-baselayout-data's link to ../proc/mounts,
// names a file then.
const mountedAtStart = new Set(['proc', 'sys', 'dev']);

// apk's database names each package's files: an F line names a folder, and each R line after it one file in it.
const owned = new Set();
let folder = '';
for (const line of fs.readFileSync(`${root}/lib/apk/db/installed`, 'utf8').split('\n')) {
  if (line.startsWith('F:')) folder = line.slice(2);
  else if (line.startsWith('R:')) owned.add(path.join(folder, line.slice(2)));
}

function exists(file) {
  const parts = file.split('/').filter(Boolean);
  let at = '/';
  // 40 links followed is where Linux gives up on a path too.
  for (let links = 0; parts.length > 0; ) {
    const part = parts.shift();
    if (at === '/' && mountedAtStart.has(part)) return true;
    const next = path.join(at, part);
    let stat;
    try {
      stat = fs.lstatSync(root + next);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      if (++links > 40) return false;
      const target = fs.readlinkSync(root + next);
      parts.unshift(...target.split('/').filter(Boolean));
      if (target.startsWith('/')) at = '/';
    } else {
      at = next;
    }
  }
  return true;
}

const broken = [];
for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isSymbolicLink()) continue;
  const file = path.relative(root, path.join(entry.parentPath, entry.name));
  if (exists(file)) continue;
  if (owned.has(file)) broken.push(file);
  else fs.unlinkSync(path.join(root, file));
}
if (broken.length > 0) {
  console.error(`${broken.join(', ')}: a package owns each of these links, and its target is gone`);
  process.exit(1);
}
JS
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
    files_apk --no-scripts add ca-certificates-bundle alpine-baselayout-data; \
    files_apk --no-scripts del apk-tools busybox busybox-binsh alpine-baselayout musl-utils scanelf; \
    shell=$(files_apk info -e busybox busybox-binsh || true); \
    if [ -n "$shell" ]; then \
      echo "the del left" $shell "in Alpine's list of installed packages: a package that stays needs it" >&2; \
      exit 1; \
    fi; \
    node /gone-links.js /files; \
    programs=$(for dir in bin sbin usr/bin usr/sbin; do \
      if [ -d "/files/$dir" ]; then ls -A "/files/$dir" | sed "s|^|/$dir/|"; fi; \
    done); \
    if [ -n "$programs" ]; then \
      echo "/bin, /sbin, /usr/bin and /usr/sbin in the image must be empty, and they hold" $programs >&2; \
      exit 1; \
    fi; \
    mkdir -p /files/tmp; \
    chmod 1777 /files/tmp; \
    audit=$(files_apk audit --system); \
    audit=$(printf '%s\n' "$audit" | grep -v '^x ' || true); \
    if [ -n "$audit" ]; then \
      printf '%s\n' "$audit" "Alpine's list of installed packages and the files disagree on the lines above" >&2; \
      exit 1; \
    fi; \
    cp -p /tmp/apk.log /files/var/log/apk.log; \
    find /files -newer /tmp/before -exec touch -h -r /files/etc/alpine-release {} +; \
    if [ "$(stat -c '%F %a %u:%g' /files/tmp)" != 'directory 1777 0:0' ]; then \
      echo "/tmp in the image must be root's folder with mode 1777: node and Next.js write temporary files there" >&2; \
      exit 1; \
    fi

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
