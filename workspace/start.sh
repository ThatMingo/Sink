#!/bin/sh
# Starts the workspace service in the Workspace box (SINK-ARCHITECTURE.md, section 5.2). Runs as root, once, as the
# box's start command; the service itself then runs as `agent`, with no special powers. (In the image,
# docker/workspace-start.sh prepares the folders first and then runs this.)
#
# The workspace token comes from the read-only settings folder that Core writes (the "config volume"). The file is
# readable only by root in this box. It is handed to the service on its input, so it never sits in the service's
# surroundings (where every program of the same user could read it) or on its command line.
#
# Settings (all have defaults for the image):
#   SINK_WORKSPACE_CONFIG  the settings folder (default /etc/sink)
#   SINK_WORKSPACE_USER    the user the service runs as (default agent)
#   SINK_WORKSPACE_ENTRY   the service's program (default /app/workspace/dist/main.js)
#   SINK_WORKSPACE_CONTAINMENT  `required`: refuse to start without a control group for the programs
#   SINK_WORKSPACE_SUDO    `off`: nothing in the box can become root (no sudo). Default: agents may use sudo
#   SINK_WORKSPACE_ROOTS, SINK_WORKSPACE_LISTEN, SINK_BUILD: passed on (workspace/src/config.ts)
set -eu

config="${SINK_WORKSPACE_CONFIG:-/etc/sink}"
user="${SINK_WORKSPACE_USER:-agent}"
entry="${SINK_WORKSPACE_ENTRY:-/app/workspace/dist/main.js}"
token_file="$config/workspace-token"

if [ "$(id -u)" != "0" ]; then
  echo "Workspace start: must start as root, to read the token and then become $user" >&2
  exit 2
fi
if [ ! -s "$token_file" ]; then
  echo "Workspace start: no workspace token at $token_file. Core writes it on its first start; check that the settings folder is shared with this box." >&2
  exit 2
fi

# Each program the service starts gets its own control group, inside one for the whole Workspace, so Stop ends
# everything a program started (docs/WORK/STOPPING-PROGRAMS.md). The box's own control group is writable
# (`writable-cgroups`); the Workspace's group is given to the service's user, and this script steps into it first, so
# the service and all it starts are in it. A box starts empty, so nothing is left in it from before.
cgroups=/sys/fs/cgroup
group="$cgroups/sink-workspace"
if [ "$(stat -f -c %T "$cgroups" 2>/dev/null)" = cgroup2fs ] \
  && mkdir -p "$group/service" 2>/dev/null \
  && [ -e "$group/cgroup.kill" ] \
  && echo 0 > "$group/service/cgroup.procs" 2>/dev/null; then
  chown "$user" "$group" "$group/cgroup.procs" "$group/cgroup.threads"
  export SINK_WORKSPACE_CGROUP="$group"
elif [ "${SINK_WORKSPACE_CONTAINMENT:-}" = required ]; then
  echo "Workspace start: no control group for the programs here (Linux 5.14 or newer with control groups version 2, and Docker's writable-cgroups, are needed)" >&2
  exit 2
fi

# `setpriv` (util-linux) switches to the user and its groups and drops every special power, then becomes the
# service, keeping the same process id (so Docker's stop signal reaches it). Without sudo there is no way back either:
# no program can gain a power, whoever owns it, and the ceiling of what root may do is empty.
case "${SINK_WORKSPACE_SUDO:-on}" in
  off) no_way_back="--no-new-privs --bounding-set=-all" ;;
  on) no_way_back="" ;;
  *)
    echo "Workspace start: SINK_WORKSPACE_SUDO must be on or off, not ${SINK_WORKSPACE_SUDO}" >&2
    exit 2
    ;;
esac
# shellcheck disable=SC2086 # two settings, or none
exec setpriv --reuid="$user" --regid="$user" --init-groups --inh-caps=-all --ambient-caps=-all $no_way_back -- \
  node "$entry" --token-stdin < "$token_file"
