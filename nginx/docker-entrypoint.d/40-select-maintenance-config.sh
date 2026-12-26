#!/bin/sh
set -eu

. /usr/local/lib/ethicapp-nginx/moved-to-url.sh
. /usr/local/lib/ethicapp-nginx/takeout-import-body-size.sh

is_enabled() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

# The root path `/` comes from the file that both templates include: the
# sign-in redirect, the notice of an installation that has moved
# (NGINX_MOVED_TO_URL, #1333), or nothing in maintenance mode.
SNIPPETS=/etc/nginx/ethicapp
ROOT_LOCATION="$SNIPPETS/root-location.conf"

# NGINX_MOVED_TO_URL is checked before anything else, so an invalid value stops
# the container in every mode instead of being noticed later.
MOVED_TO_URL=""
if [ -n "${NGINX_MOVED_TO_URL:-}" ]; then
  if ! MOVED_TO_URL="$(normalize_moved_to_url "$NGINX_MOVED_TO_URL")"; then
    echo "NGINX_MOVED_TO_URL is invalid: it must be https:// followed by a lowercase" \
      "host name with at least one dot, and nothing else (no port, path, query," \
      "fragment or user info). NGINX will not start." >&2
    exit 1
  fi
  NGINX_MOVED_TO_URL="$MOVED_TO_URL"
  export NGINX_MOVED_TO_URL

  echo "NGINX moved notice enabled at / for $MOVED_TO_URL."
  mkdir -p /usr/share/nginx/html/moved
  envsubst '${NGINX_MOVED_TO_URL}' \
    < /usr/share/nginx/html/static/moved/index.html.template \
    > /usr/share/nginx/html/moved/index.html
fi

if is_enabled "${NGINX_MAINTENANCE_MODE:-false}"; then
  : "${NGINX_MAINTENANCE_RETRY_AFTER:=3600}"
  export NGINX_MAINTENANCE_RETRY_AFTER

  if [ -n "$MOVED_TO_URL" ]; then
    cp "$SNIPPETS/root-moved-maintenance.conf" "$ROOT_LOCATION"
  else
    : > "$ROOT_LOCATION"
  fi

  echo "NGINX maintenance mode enabled."
  envsubst '${NGINX_MAINTENANCE_RETRY_AFTER}' \
    < /etc/nginx/maintenance.conf.template \
    > /etc/nginx/conf.d/default.conf
  exit 0
fi

rm -f /etc/nginx/conf.d/maintenance.conf

if [ -f /etc/nginx/dev.conf ]; then
  echo "Using development NGINX config."
  if [ -n "$MOVED_TO_URL" ]; then
    echo "The development config does not serve the moved notice; / keeps its sign-in redirect."
  fi
  cp /etc/nginx/dev.conf /etc/nginx/nginx.conf
  exit 0
fi

if [ -n "$MOVED_TO_URL" ]; then
  cp "$SNIPPETS/root-moved.conf" "$ROOT_LOCATION"
else
  cp "$SNIPPETS/root-sign-in.conf" "$ROOT_LOCATION"
fi

: "${ETHICAPP_NODE_PORT:=8501}"
: "${PORT:=8502}"
: "${ETHICAPP_STUDENT_NODE_PORT:=8503}"
: "${MNG_PORT:=8504}"
export ETHICAPP_NODE_PORT PORT ETHICAPP_STUDENT_NODE_PORT MNG_PORT

# The takeout import upload route (#1468) allows the package size limit that
# ethicapp enforces plus a margin for the multipart framing, so operators set
# one value, ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, for both containers. An invalid
# value falls back to the default here as it does in ethicapp.
# TAKEOUT_IMPORT_BODY_SIZE is derived here and is not an operator setting.
if ! ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES="$(resolve_takeout_import_max_bytes "${ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES:-}")"; then
  echo "ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES is not a positive integer; using" \
    "$ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES bytes." >&2
fi
TAKEOUT_IMPORT_BODY_SIZE="$(takeout_import_body_size "$ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES")"
export ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES TAKEOUT_IMPORT_BODY_SIZE
echo "Takeout import uploads: packages up to $ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES bytes," \
  "request bodies up to $TAKEOUT_IMPORT_BODY_SIZE bytes."

echo "Rendering production NGINX config."
envsubst '${ETHICAPP_NODE_PORT} ${PORT} ${ETHICAPP_STUDENT_NODE_PORT} ${MNG_PORT} ${ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES} ${TAKEOUT_IMPORT_BODY_SIZE}' \
  < /etc/nginx/default.conf.template \
  > /etc/nginx/conf.d/default.conf
