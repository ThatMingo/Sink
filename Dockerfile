# Sink's images (docs/WORK/M4-PLAN.md), built from one commit on Debian 13 "trixie" and Node 24 LTS (dsh needs
# 24.9 or newer):
# - target `core`: Sink itself, its model gateway and its internet gateway (Squid). Small; no agent runs in it.
# - target `workspace`: the agents' box, with the development tools and sudo.
# - target `https`: optional, Caddy for an https:// address on a private network (docs/INSTALL.md). It has nothing of Sink
#   in it, and Caddy's own base image.
# No coding agent is in either: Settings -> Harnesses installs Pi, Codex, Claude Code and dsh into the /data/harnesses
# volume, where they outlive the box.

FROM node:24-trixie-slim AS sources
WORKDIR /app
# Package install in its own layer: it only runs again when a package.json or the lockfile changes, so a code-only
# change reuses it. `npm ci` installs exactly what package-lock.json says.
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY server/package.json server/tsconfig.json ./server/
COPY web/package.json web/tsconfig.json ./web/
COPY workspace/package.json workspace/tsconfig.json ./workspace/

FROM sources AS builder
RUN npm ci --no-audit --no-fund
COPY shared ./shared
COPY server ./server
COPY web ./web
COPY workspace ./workspace
# Sink's own program files are read-only to everyone but root, here and below: no agent, nor Sink itself, can change
# Sink's code.
RUN npm run build && chmod -R go-w /app

# What each box needs to run, and no more. Anthropic's Claude Agent SDK is a dev package and so in neither: its license
# doesn't let Sink hand it out. Sink downloads it once Claude Code is installed (connectors/claude/sdk-download.ts).
FROM sources AS core-modules
RUN npm ci --no-audit --no-fund --omit=dev --omit=optional --workspace server && chmod -R go-w /app

FROM sources AS workspace-modules
RUN npm ci --no-audit --no-fund --omit=dev --omit=optional --workspace workspace && chmod -R go-w /app

# What both boxes share: the names of the places in the Workspace. Core starts every program there with these, so they
# are set once, for both.
FROM node:24-trixie-slim AS box
ENV NODE_ENV=production \
    HOME=/data/home \
    NPM_CONFIG_CACHE=/data/.npm-cache \
    SINK_PROJECTS_DIR=/projects \
    SINK_HARNESSES_DIR=/data/harnesses \
    SINK_HARNESS_CONFIG_DIR=/data/harness-config \
    SINK_WORKTREES_DIR=/data/worktrees \
    SINK_AGENT_USER=agent \
    CARGO_HOME=/data/tools/cargo \
    RUSTUP_HOME=/data/tools/rustup \
    GOPATH=/data/tools/gopath \
    JAVA_HOME=/data/tools/java \
    ANDROID_HOME=/data/tools/android \
    GRADLE_USER_HOME=/data/tools/gradle \
    PATH="/data/harnesses/node_modules/.bin:/data/tools/bin:/data/tools/cargo/bin:/data/tools/go/bin:/data/tools/gopath/bin:/data/tools/java/bin:/data/tools/android/cmdline-tools/latest/bin:/data/tools/android/platform-tools:${PATH}"
WORKDIR /app
COPY LICENSE NOTICE ./


# The https box: Caddy, with the add-ons that prove a name through DuckDNS (Sink's own, docker/caddy-duckdns) or
# Cloudflare (its own image has none). Built the way its image's page says (https://hub.docker.com/_/caddy, "Adding
# custom Caddy modules"). The licenses of everything built in are collected beside it.
FROM caddy:2-builder AS https-program
COPY docker/caddy-duckdns /caddy-duckdns
RUN xcaddy build \
  --with sink/caddy-duckdns=/caddy-duckdns \
  --with github.com/caddy-dns/cloudflare
RUN mkdir /licenses \
  && cd "$(go env GOMODCACHE)" \
  && find . -type f \( -iname 'license*' -o -iname 'notice*' -o -iname 'copying*' \) ! -name '*.go' \
     -exec cp --parents {} /licenses \;

FROM caddy:2 AS https
COPY --from=https-program /usr/bin/caddy /usr/bin/caddy
COPY --from=https-program /licenses /usr/share/licenses/caddy
COPY LICENSE NOTICE /usr/share/licenses/sink/
COPY docker/https.Caddyfile /etc/caddy/Caddyfile
COPY --chmod=0755 docker/https-start.sh /usr/local/bin/https-start.sh
CMD ["/usr/local/bin/https-start.sh"]


FROM box AS workspace
# Development tools for agents. Large or fast-moving toolchains (Godot, Rust, Go, JDK, Android SDK, Gradle, Swift) are
# not here: they are installed on demand into the /data/tools volume. Big programs only some need (ffmpeg, ImageMagick,
# Swift's build libraries) are the owner's choice: Settings -> Workspace -> System packages (docs/WORK/M5-PLAN.md, B).
# The compilers and Python's headers (libpython3-dev) stay, because npm and Python packages build parts of themselves
# while they install; gnupg, because adding another program source to apt needs it.
# procps (`ps`) and lsof are what Sink itself asks for the Run Panel's memory and ports and for Preview's ports, and
# python3 for the Terminal: the slim base image has none of them.
RUN export DEBIAN_FRONTEND=noninteractive \
  && apt-get update \
  && apt-get install -y --no-install-recommends \
       bash \
       build-essential \
       ca-certificates \
       cmake \
       curl \
       fd-find \
       git \
       gnupg \
       jq \
       libpython3-dev \
       lsof \
       ninja-build \
       pkg-config \
       procps \
       python3 \
       python3-pip \
       python3-venv \
       ripgrep \
       sqlite3 \
       sudo \
       tree \
       unzip \
       wget \
       xz-utils \
       zip \
  && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
  && echo 'debconf debconf/frontend select Noninteractive' | debconf-set-selections \
  && rm -rf /var/lib/apt/lists/*

# What comes with the box, so Settings can tell it from what was installed later (docs/WORK/M5-PLAN.md).
RUN mkdir -p /usr/local/share/sink \
  && dpkg-query -W -f='${Package}\n' | sort -u > /usr/local/share/sink/box-packages

# `agent` (id 1000, the base image's `node` renamed) runs every harness, the Terminal, Run, Test, Git and installs. Its
# home is on the volume, so harness settings and sign-ins outlive the box.
RUN groupmod -n agent node \
  && usermod -l agent -d /data/home node \
  && mkdir -p /projects /data \
  && chown agent:agent /projects

COPY docker/workspace-path.sh /etc/profile.d/sink-path.sh
COPY docker/workspace-apt.conf /etc/apt/apt.conf.d/90sink
COPY docker/workspace-ssh.conf /etc/ssh/ssh_config.d/sink.conf
COPY --chmod=0440 docker/workspace-sudoers /etc/sudoers.d/sink
COPY --chmod=0755 docker/sink-connect /usr/local/bin/sink-connect
COPY --chmod=0755 docker/sink-install /usr/local/bin/sink-install
COPY --chmod=0755 docker/sink-settings /usr/local/bin/sink-settings
COPY --chmod=0755 docker/workspace-start.sh /usr/local/bin/workspace-start.sh
# The help pages about using Sink, for agents (server/src/help-pages.ts, HELP_IN_BOX).
COPY docs/help /usr/local/share/sink/help

COPY --from=workspace-modules /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/workspace/package.json ./workspace/package.json
COPY --from=builder /app/workspace/dist ./workspace/dist
COPY --from=builder /app/workspace/start.sh ./workspace/start.sh
# Sink's own Pi add-ons: Pi, which runs here, loads them by the path Core knows them by.
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist/connectors/pi-extensions ./server/dist/connectors/pi-extensions
# And its small program that gives an added agent the tools to ask other agents.
COPY --from=builder /app/server/dist/connectors/agent-side ./server/dist/connectors/agent-side

ENV SINK_WORKSPACE_ROOTS=/projects:/data \
    SINK_WORKSPACE_STATE=/var/lib/sink \
    SINK_WORKSPACE_BOX_PACKAGES=/usr/local/share/sink/box-packages \
    SINK_WORKSPACE_CONTAINMENT=required
# Which commit this image was built from. Last, so a new commit changes only this small layer.
ARG SINK_BUILD=
ENV SINK_BUILD=${SINK_BUILD}
EXPOSE 7070
# Whether the service answers on its port; Core is what asks it more, with the token.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD /usr/bin/curl -sS -o /dev/null http://127.0.0.1:7070/ || exit 1
ENTRYPOINT ["/usr/local/bin/workspace-start.sh"]


FROM box AS core
RUN export DEBIAN_FRONTEND=noninteractive \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl squid \
  && rm -rf /var/lib/apt/lists/*

# `sink` (id 1001, as before the two boxes, so its data keeps its owner) runs Sink. Only it can open its data folder:
# the password, keys, sign-ins and chats. Squid runs as Debian's own user for it (`proxy`).
RUN groupadd -g 1001 sink \
  && useradd -u 1001 -g sink -M -d /nonexistent -s /usr/sbin/nologin sink \
  && mkdir -p /data/sink /workspace-config \
  && chown sink:sink /data/sink /workspace-config \
  && chmod 700 /data/sink

COPY --chmod=0755 docker/core-start.sh /usr/local/bin/core-start.sh
COPY --from=core-modules /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
# What changed in each version, for "What's new" (server/src/whats-new.ts).
COPY CHANGELOG.md ./

# SINK_FILES_ROOT: the Files Panel's Storage is the Workspace's /data.
ENV SINK_HOST=0.0.0.0 \
    SINK_PORT=3001 \
    SINK_DATA_DIR=/data/sink \
    SINK_FILES_ROOT=/data \
    SINK_WORKSPACE_URL=http://workspace:7070
# Sink copies its own files before a new version first saves them (server/src/backups.ts).
ARG SINK_BUILD=
ENV SINK_BUILD=${SINK_BUILD}
EXPOSE 3001 3089 3090
# Healthy while Sink and its internet gateway work: Docker starts the Workspace only then. The Workspace has its own
# check. (compose.playground.yaml sets only the timing.)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD /usr/bin/curl -fsS http://127.0.0.1:3001/api/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/core-start.sh"]
CMD ["/usr/local/bin/node", "server/dist/index.js"]
