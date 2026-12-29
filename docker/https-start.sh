#!/bin/sh
# The start command of the https box: says in plain words which setting is missing or wrong, then becomes Caddy.
set -eu

stop() {
  echo "Sink https: $1 See \"On a private network, with HTTPS\" in docs/INSTALL.md." >&2
  exit 2
}

# Only a plain name: an address, a port or "https://" in front would end up inside Caddy's settings.
case "${SINK_HTTPS_NAME:-}" in
  '') stop "SINK_HTTPS_NAME is missing. It is the name you open Sink at, such as my-sink.duckdns.org." ;;
  *[!A-Za-z0-9.-]* | .* | *. | *..*) stop "SINK_HTTPS_NAME must be only a name, such as my-sink.duckdns.org." ;;
  *.*) ;;
  *) stop "SINK_HTTPS_NAME must be a whole name, such as my-sink.duckdns.org." ;;
esac

case "${SINK_HTTPS_DNS:-}" in
  duckdns)
    case "$SINK_HTTPS_NAME" in
      *.duckdns.org) ;;
      *) stop "SINK_HTTPS_NAME doesn't end in .duckdns.org. For a name at Cloudflare, set SINK_HTTPS_DNS to cloudflare." ;;
    esac
    ;;
  cloudflare | test) ;;
  *) stop "SINK_HTTPS_DNS must be duckdns or cloudflare." ;;
esac

if [ "$SINK_HTTPS_DNS" != test ] && [ -z "${SINK_HTTPS_TOKEN:-}" ]; then
  stop "SINK_HTTPS_TOKEN is missing. It is the token from $SINK_HTTPS_DNS."
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
