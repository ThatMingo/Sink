#!/bin/sh
# GitHub's Checks run the unit tests through this, as root in a container started the way Sink's own is
# (--cgroupns=private --security-opt writable-cgroups=true, compose.playground.yaml). It gives the runner's own user a
# control group that user may change, then runs the command as that user. On the runner itself the tests can't have
# one (the runner is a system service, its group isn't its own to change), so Sink would fall back to process groups
# there and the tests of what only control groups promise (docs/WORK/STOPPING-PROGRAMS.md) could not run.
#
# Usage: in-cgroup-box.sh <user id> <group id> <command> [arguments...]
set -eu
uid=$1
gid=$2
shift 2

if [ "$(stat -fc %T /sys/fs/cgroup)" != cgroup2fs ]; then
  echo "in-cgroup-box: no control groups version 2 here" >&2
  exit 2
fi
box=/sys/fs/cgroup/tests
mkdir "$box"
echo $$ >"$box/cgroup.procs"
# Delegated to the user: it makes groups inside and moves its own processes between them.
chown "$uid:$gid" "$box" "$box/cgroup.procs" "$box/cgroup.threads" "$box/cgroup.subtree_control"

export HOME=/tmp/home
mkdir -p "$HOME"
chown "$uid:$gid" "$HOME"
exec setpriv --reuid="$uid" --regid="$gid" --clear-groups -- "$@"
