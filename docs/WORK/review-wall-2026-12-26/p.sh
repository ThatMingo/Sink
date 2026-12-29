# p.sh <name> <portbase> <extra compose file or -> ; env carries settings. Brings up a stack named wp-<name>.
n=$1; b=$2; x=$3; cd ${SRC:?the folder of the Sink code}
export COMPOSE_PROJECT_NAME=wp$n SINK_IMAGE=sink-check:local SINK_WORKSPACE_IMAGE=${WI:-sink-workspace-check:local} SINK_PORT=$b SINK_DSH_PORT=$((b+1)) SINK_PREVIEW_PORT=$((b+2)) SINK_USER=ci SINK_PASS=${PW:-made-up-password-123456}
F="-f ${CF:-compose.playground.yaml} -f /tmp/wall/run/over.yaml"; [ "$x" = - ] || F="$F -f $x"
timeout 75 docker compose $F up -d --pull never --wait --wait-timeout 60 >/tmp/wall/run/$n.up 2>&1; echo "== $n up exit $?"
docker ps -a --filter label=com.docker.compose.project=wp$n --format '{{.Names}} {{.Status}}'
W=$(docker ps -q --filter name=wp$n-workspace)
if [ -n "$W" ]; then
 for who in agent root; do for u in http://203.0.113.7/ http://core:3001/ http://169.254.169.254/ http://192.168.1.1/ http://203.0.113.7:80/ ; do
  echo "$who gw $u -> $(docker exec -u $who $W curl -s -m 6 -x http://core:3128 -o /dev/null -w '%{http_code}' $u 2>&1)"; done
  echo "$who straight 203.0.113.7 -> $(docker exec -u $who $W curl -s -m 3 --noproxy '*' -o /dev/null -w '%{http_code}' http://203.0.113.7/)"; done
 echo "sudo: $(docker exec -u agent $W sudo -n id 2>&1 | head -1)"
fi
docker logs wp$n-sink-1 2>&1 | grep -v "^\[sink:workspace\] Workspace not" | tail -${L:-4}; docker logs wp$n-workspace-1 2>&1 | tail -2
