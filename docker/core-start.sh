#!/bin/sh
# The start command of the Core box (docs/WORK/M4-PLAN.md). Runs as root, once: it gives Sink's own folders to Sink's
# user, then becomes Sink as that user (`sink`), with only the three powers it needs for its internet gateway: to
# start Squid as Squid's own user (SETUID, SETGID) and to end it (KILL).
#
# No agent program runs in this box, and nothing in it comes from a folder agents can write.
set -eu
# The agents' own PATH (their folders first), which Sink hands to every program it starts in the Workspace. Nothing here
# is looked up in it.
AGENT_PATH="$PATH"
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

data="${SINK_DATA_DIR:-/data/sink}"
config="${SINK_WORKSPACE_CONFIG_DIR:-/workspace-config}"
run="${SINK_RUN_DIR:-/run/sink}"

if [ "$(id -u)" != 0 ]; then
  echo "Sink start: this box must start as root (it then becomes Sink's own user). Remove the user setting." >&2
  exit 2
fi

for dir in "$data" "$config" "$run"; do
  mkdir -p "$dir"
  # Only where it is wrong (a new volume, a copied folder): a big folder isn't gone through at every start.
  if [ "$(stat -c %U:%G "$dir")" != sink:sink ]; then chown -R sink:sink "$dir"; fi
done
# Sink's own lists (settings, projects, chats) in the folder itself: one that was put back or edited by hand can belong
# to somebody else, and Sink could not start. Only plain files, so a link is never followed.
find "$data" -maxdepth 1 -type f \( ! -user sink -o ! -perm -600 \) \
  -exec chown sink:sink {} + -exec chmod u+rw {} + || echo "Sink start: not every file in $data could be given to Sink." >&2
chmod 700 "$data"
chmod 755 "$config" "$run"
mkdir -p "$data/tmp"
chown sink:sink "$data/tmp"
export TMPDIR="$data/tmp"

# The ceiling (bounding set) is cut to the same three, so not even a way back to root could give Sink another power.
powers=+setuid,+setgid,+kill
export PATH="$AGENT_PATH"
exec /usr/bin/setpriv --reuid=sink --regid=sink --init-groups \
  --bounding-set="-all,$powers" --inh-caps="$powers" --ambient-caps="$powers" -- "$@"
