#!/bin/sh
# The start command of the Workspace box (docs/WORK/M4-PLAN.md): the agents' box. Runs as root, once: it prepares the
# agents' folders, then hands over to workspace/start.sh, which starts the workspace service as `agent`.
set -eu
# Root takes no program from a folder agents can write (their own folders come first on the image's PATH).
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH

home=/data/home
tools=/data/tools
projects="${SINK_PROJECTS_DIR:-/projects}"

# Sink's own data (passwords, keys, chats) belongs in the Core box only. Before the two boxes it was in this volume, so
# an old backup put back here would bring it along (`.sink-moved` is what the move to two boxes called it last).
if [ -e /data/sink ] || [ -L /data/sink ] || [ -e /data/.sink-moved ] || [ -L /data/.sink-moved ]; then
  echo "Workspace start: Sink's own data is in the agents' volume (/data/sink or /data/.sink-moved), where agents could read it. What to do: docs/KEEP-RUNNING.md, \"When Sink does not start or hangs\"." >&2
  exit 2
fi

# Made here and not in the image, because a mounted volume hides what the image has in its place. Root touches only the
# folders right in /data, which agents can't replace: inside their own folders an agent could have put a link to
# somewhere else, and root would then change that. Owners are fixed only where they are wrong (normally once), so big
# folders aren't gone through at every start.
uid="$(id -u agent)"
for dir in /data/harnesses /data/harness-config /data/worktrees "$home" /data/.npm-cache "$tools"; do
  mkdir -p "$dir"
  if [ "$(stat -c %u "$dir")" != "$uid" ]; then chown -R agent:agent "$dir"; fi
done
mkdir -p "$projects"
if [ "$(stat -c %u "$projects")" != "$uid" ]; then chown agent:agent "$projects"; fi

# Everything inside those folders is made by the agents' user. `go` and `java` are left out: Go unpacks into
# /data/tools/go, and /data/tools/java may be a link to a versioned folder. dsh's folder picker always opens in the home
# folder, so the home gets a shortcut to the projects. And the home gets Debian's normal shell setup the first time; the
# owner's own edits are never written over. None of it may keep the box from starting.
# shellcheck disable=SC2016 # the inner shell fills these in
setpriv --reuid=agent --regid=agent --init-groups --inh-caps=-all --ambient-caps=-all --no-new-privs -- /bin/sh -c '
  home="$1" tools="$2" projects="$3"
  for sub in bin godot rustup cargo/bin gopath/bin android gradle; do mkdir -p "$tools/$sub"; done
  if [ ! -e "$home/projects" ] && [ ! -L "$home/projects" ]; then ln -s "$projects" "$home/projects"; fi
  for f in .bashrc .profile .bash_logout; do
    if [ ! -e "$home/$f" ] && [ ! -L "$home/$f" ] && [ -f "/etc/skel/$f" ]; then cp "/etc/skel/$f" "$home/$f"; fi
  done
' sh "$home" "$tools" "$projects" || echo "Workspace start: some of the agents' folders could not be made" >&2

# The list of installable programs isn't in the image (it would be old). Fetched in the background at each start, so
# `sudo apt install <program>` works right away.
if [ "${SINK_WORKSPACE_SUDO:-on}" = on ]; then
  (HOME=/root apt-get update >/dev/null 2>&1 || echo "Workspace start: the list of installable programs could not be fetched; sudo apt update tries again" >&2) &
fi

# The system packages of Settings -> Workspace (docs/WORK/M5-PLAN.md): first what is missing, so no agent works without
# its programs, then beside the service whatever changes in the list. With sudo off too: only Core writes that list.
# Nothing here keeps the box from starting. The second one also restarts the box when Sink asks (Restart Workspace): it
# ends the workspace service, which takes over this script's process number ($$) below. It is started again when it ends
# itself, for example because the box ran out of memory.
/usr/local/bin/node /app/workspace/dist/helper.js start || echo "Workspace start: the system packages could not be checked" >&2
(
  while :; do
    /usr/local/bin/node /app/workspace/dist/helper.js watch $$ || true
    sleep 5
  done
) &

exec /bin/sh /app/workspace/start.sh
