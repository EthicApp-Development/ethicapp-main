#!/usr/bin/env bash
# Checks how the NGINX edge answers missing sessions and outages (#664), for
# both the production template and dev.conf, and the notice of an installation
# that has moved (#1333), with and without maintenance mode. It builds the
# nginx image, runs it on a private Docker network next to stub upstreams, and
# compares status, Content-Type and a body or header fragment for each case,
# and that every response carries the common headers once. It also checks that
# NGINX refuses to start with an invalid NGINX_MOVED_TO_URL.
#
# Stubs: auth-backend answers the session check from the auth.sid cookie
# (valid: 200, broken: 502, anything else: 401); ethicapp-student returns its
# own 503 for /student/api/; ethicapp has no container, so it is down.
#
# Requires Docker and curl. Usage: npm run test:nginx-edge
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="ethicapp-edge-test-$$"
NETWORK="$PREFIX-net"
IMAGE="$PREFIX-nginx"
WORK="$(mktemp -d)"
FAILURES=0

cleanup() {
  docker rm -f "$PREFIX-stub" "$PREFIX-edge" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

cat > "$WORK/stub.conf" <<'STUB'
server {
    listen 8502;
    location = /auth/session/check {
        if ($http_cookie ~ "auth\.sid=valid") {
            add_header X-User-Id 44;
            add_header X-User-Role A;
            return 200;
        }
        if ($http_cookie ~ "auth\.sid=broken") {
            return 502;
        }
        return 401;
    }
    # Any other auth API call that reaches auth-backend.
    location /api/auth/ {
        default_type application/json;
        return 200 '{"stub":"auth-backend"}';
    }
}

server {
    listen 8503;
    location /student/api/ {
        default_type application/json;
        return 503 '{"status":"application-error"}';
    }
}
STUB

docker build --quiet --tag "$IMAGE" "$ROOT/nginx" >/dev/null
docker network create "$NETWORK" >/dev/null
docker run --detach --name "$PREFIX-stub" --network "$NETWORK" \
  --network-alias auth-backend --network-alias ethicapp-student \
  --volume "$WORK/stub.conf:/etc/nginx/conf.d/default.conf:ro" \
  nginx:1.30-alpine >/dev/null

# check <description> <status> <content-type prefix> <fragment> <curl args...>
check() {
  local description="$1" status="$2" content_type="$3" fragment="$4"
  shift 4
  local actual_status actual_type
  actual_status="$(curl --silent --output "$WORK/body" --dump-header "$WORK/headers" \
    --write-out '%{http_code}' "$@")"
  actual_type="$(grep -i '^content-type:' "$WORK/headers" | head -n 1 | cut -d' ' -f2 | tr -d '\r;')"

  if [ "$actual_status" = "$status" ] \
    && [ "${actual_type#"$content_type"}" != "$actual_type" ] \
    && grep -qF -- "$fragment" "$WORK/headers" "$WORK/body"; then
    echo "  PASS  $description"
  else
    echo "  FAIL  $description: expected $status $content_type '$fragment'," \
      "got $actual_status $actual_type"
    FAILURES=$((FAILURES + 1))
  fi
}

# check_headers <description> <curl args...>: the response carries each of the
# headers every response has, once.
check_headers() {
  local description="$1"
  shift
  curl --silent --output /dev/null --dump-header "$WORK/headers" "$@"
  local header missing=""
  for header in 'X-Request-Id: ' 'X-Content-Type-Options: nosniff' \
    'X-Frame-Options: SAMEORIGIN' 'Referrer-Policy: strict-origin-when-cross-origin' \
    "Content-Security-Policy-Report-Only: default-src 'self'; script-src 'self' "; do
    if [ "$(grep -ciF -- "$header" "$WORK/headers")" != 1 ]; then
      missing="$missing '$header'"
    fi
  done
  if [ -z "$missing" ]; then
    echo "  PASS  $description"
  else
    echo "  FAIL  $description: not exactly once:$missing"
    FAILURES=$((FAILURES + 1))
  fi
}

run_cases() {
  local base="$1"
  local api=(--header 'Sec-Fetch-Mode: cors' --header 'Sec-Fetch-Dest: empty')
  local nav=(--header 'Sec-Fetch-Mode: navigate' --header 'Sec-Fetch-Dest: document')
  local valid=(--cookie 'auth.sid=valid')
  local broken=(--cookie 'auth.sid=broken')
  local page='EthicApp is temporarily unavailable.'

  check "bare /login goes to the sign-in page" 302 text/html 'Location: /auth/login' \
    "${nav[@]}" "$base/login"
  check "expired session, API call" 401 application/json '{"status":"expired"}' \
    "${api[@]}" "$base/home"
  check "expired session, navigation" 302 text/html 'Location: /auth/login' \
    "${nav[@]}" "$base/home"
  check "expired session, POST navigation" 302 text/html 'Location: /auth/login' \
    "${nav[@]}" --request POST "$base/sessions/join/abc123"
  check "expired session, API call to an image URI keeps JSON" 401 application/json \
    '{"status":"expired"}' "${api[@]}" "$base/uploads/x.png"
  check "expired session, no Sec-Fetch and Accept text/html" 302 text/html \
    'Location: /auth/login' --header 'Accept: text/html' "$base/home"
  check "expired session, no Sec-Fetch and Accept JSON" 401 application/json \
    '{"status":"expired"}' --header 'Accept: application/json, text/plain, */*' "$base/home"

  check "backend outage, API GET" 502 application/json '{"status":"unavailable"}' \
    "${api[@]}" "${valid[@]}" "$base/home"
  check "backend outage, API POST" 502 application/json '{"status":"unavailable"}' \
    "${api[@]}" "${valid[@]}" --request POST "$base/sessions/join/abc123"
  check "backend outage, navigation" 502 text/html "$page" \
    "${nav[@]}" "${valid[@]}" "$base/home"
  check "backend outage, POST navigation" 502 text/html "$page" \
    "${nav[@]}" "${valid[@]}" --request POST "$base/sessions/join/abc123"

  # The teacher app (#1507): behind the session check in both configurations
  # (the general location in production, its own in dev.conf), then proxied
  # (to ethicapp or its Vite dev server, both down here), HMR socket included.
  local hmr=(--header 'Connection: Upgrade' --header 'Upgrade: websocket'
    --header 'Sec-Fetch-Mode: websocket')
  check "teacher app, expired session, navigation" 302 text/html 'Location: /auth/login' \
    "${nav[@]}" "$base/teacher/"
  check "teacher app client route, expired session, API call" 401 application/json \
    '{"status":"expired"}' "${api[@]}" "$base/teacher/activities/42"
  check "teacher app HMR socket, expired session" 401 application/json '{"status":"expired"}' \
    "${hmr[@]}" "$base/teacher/?token=abc"
  check "teacher app, backend outage, navigation" 502 text/html "$page" \
    "${nav[@]}" "${valid[@]}" "$base/teacher/activities/42"
  check "teacher app HMR socket, backend outage" 502 application/json '{"status":"unavailable"}' \
    "${hmr[@]}" "${valid[@]}" "$base/teacher/?token=abc"

  check "auth check outage, API call" 500 application/json '{"status":"unavailable"}' \
    "${api[@]}" "${broken[@]}" "$base/student/api/session"
  check "auth check outage, navigation" 500 text/html "$page" \
    "${nav[@]}" "${broken[@]}" "$base/student/"
  check "auth check outage, POST navigation" 500 text/html "$page" \
    "${nav[@]}" "${broken[@]}" --request POST "$base/sessions/join/abc123"

  check "application error passes through" 503 application/json \
    '{"status":"application-error"}' "${api[@]}" "${valid[@]}" "$base/student/api/session"
  check "well-formed inbound request id is kept" 401 application/json \
    'X-Request-Id: edge-test-0001' "${api[@]}" --header 'X-Request-Id: edge-test-0001' "$base/home"
  check "outage page shows the request id" 502 text/html 'edge-test-0002' \
    "${nav[@]}" "${valid[@]}" --header 'X-Request-Id: edge-test-0002' "$base/home"

  # Internal-only ethicapp routes (#816): 404 at the edge even with a session,
  # never proxied (ethicapp is down here, so a proxied request would be 502).
  check "internal AI services catalog is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" "$base/api/admin/ai-services/catalog?locale=es_CL"
  check "internal AI connection test is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST --header 'Content-Type: application/json' \
    --data '{"baseUrl":"http://ai.example.org"}' "$base/api/admin/ai-services/connection-test"
  check "internal AI services catalog, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" "$base/API/admin/ai-services/catalog?locale=es_CL"
  check "internal AI connection test, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST --header 'Content-Type: application/json' \
    --data '{"baseUrl":"http://ai.example.org"}' "$base/api/Admin/ai-services/connection-test"
  check "impersonation start is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/admin/impersonation/professor/12"
  check "impersonation start, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/Api/Admin/Impersonation/professor/12"
  check "internal user erasure status is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" "$base/api/admin/user-erasure/users/12"
  check "internal user erasure retry is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/admin/user-erasure/users/12/retry"
  check "internal user erasure retry, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/Admin/User-Erasure/users/12/retry"
  check "teacher open activities count is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" "$base/api/admin/users/12/open-activities"
  check "finishing a teacher's activities is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/admin/users/12/finish-activities"
  check "finishing a teacher's activities, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/API/Admin/Users/12/finish-activities"
  # auth-backend's internal route to set a user's password (#889): 404 at the
  # edge in any letter case, while the rest of the auth API reaches the stub.
  check "setting a user's password is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST --header 'X-Internal-Service-Token: guess' \
    "$base/api/auth/admin/users/12/password"
  check "setting a user's password, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/auth/Admin/Users/12/password"
  check "setting a user's password, upper case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/API/AUTH/ADMIN/USERS/12/PASSWORD"
  # And the route to create an account (#1170), with or without a trailing
  # slash.
  check "creating an account is not served" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST --header 'X-Internal-Service-Token: guess' \
    "$base/api/auth/admin/users"
  check "creating an account, trailing slash" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/auth/admin/users/"
  check "creating an account, other letter case" 404 text/html 'X-Request-Id:' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/auth/Admin/Users"
  check "the password policy is still proxied" 200 application/json '"stub":"auth-backend"' \
    "${api[@]}" "$base/api/auth/password-policy"
  # Impersonation stop stays proxied: ethicapp is down here, hence 502.
  check "impersonation stop is still proxied" 502 application/json '{"status":"unavailable"}' \
    "${api[@]}" "${valid[@]}" --request POST "$base/api/admin/impersonation/stop"
  # Shared assets from nginx/static (#999), without a session, at the root and
  # under each SPA prefix. The `^~` locations of /auth/ and /mng/ used to send
  # their logo URLs to the SPA, which answered with its index.html. Vite's
  # dev server requests them under /teacher/ for the teacher app (#1507),
  # whose dev.conf location would otherwise answer with its index.html.
  local prefix
  for prefix in "" /auth /student /mng /teacher; do
    check "logo at ${prefix}/images/logos/" 200 image/svg+xml 'svg' \
      "$base$prefix/images/logos/ethicapp-logo.svg"
    check "logo at ${prefix}/assets/images/logos/" 200 image/png 'Content-Length' \
      "$base$prefix/assets/images/logos/ethicapp-logo.png"
    check "favicon at ${prefix}/favicon.svg" 200 image/svg+xml 'svg' "$base$prefix/favicon.svg"
    check "favicon at ${prefix}/favicon/" 200 image/png 'Content-Length' \
      "$base$prefix/favicon/favicon-96x96.png"
    check "font at ${prefix}/static/fonts/" 200 text/css '@font-face' \
      "$base$prefix/static/fonts/nunito/nunito.css"
  done

  # The headers of every response, in locations with and without headers of
  # their own, and on the edge's own answers.
  check_headers "response headers, shared asset" "$base/static/fonts/nunito/nunito.css"
  check_headers "response headers, public auth API" "${api[@]}" "$base/api/auth/password-policy"
  check_headers "response headers, expired session" "${api[@]}" "$base/home"
  check_headers "response headers, sign-in redirect" "${nav[@]}" "$base/home"
  check_headers "response headers, backend outage" "${nav[@]}" "${valid[@]}" "$base/home"
  check_headers "response headers, upstream error passed through" \
    "${api[@]}" "${valid[@]}" "$base/student/api/session"
  check_headers "response headers, internal route" "${api[@]}" "${valid[@]}" "$base/ai-services"
}

start_edge() {
  docker rm -f "$PREFIX-edge" >/dev/null 2>&1 || true
  docker run --detach --name "$PREFIX-edge" --network "$NETWORK" --publish 127.0.0.1::80 \
    --env ETHICAPP_NODE_PORT=8501 --env PORT=8502 \
    --env ETHICAPP_STUDENT_NODE_PORT=8503 --env MNG_PORT=8504 \
    "$@" "$IMAGE" >/dev/null
  local port
  port="$(docker port "$PREFIX-edge" 80/tcp | head -n 1 | sed 's/.*://')"
  for _ in $(seq 1 50); do
    if curl --silent --output /dev/null "http://127.0.0.1:$port/favicon.ico"; then
      echo "http://127.0.0.1:$port"
      return
    fi
    sleep 0.2
  done
  docker logs "$PREFIX-edge" >&2
  echo "NGINX did not start" >&2
  exit 1
}

# The notice of an installation that has moved (#1333), at / only.
MOVED_TO='https://platform.ethicapp.info'

check_root_sign_in() {
  check "root opens the sign-in page" 302 text/html 'Location: /auth/' \
    --header 'Sec-Fetch-Mode: navigate' "$1/"
}

check_moved_notice() {
  local base="$1"
  check "moved notice at /, in Spanish" 200 text/html 'EthicApp se trasladó a' "$base/"
  check "moved notice at /, in English" 200 text/html 'EthicApp has moved to' "$base/"
  check "moved notice links the full address" 200 text/html \
    "<a href=\"$MOVED_TO\">$MOVED_TO</a>" "$base/"
  check "moved notice is not stored" 200 text/html 'Cache-Control: no-store' "$base/"
  check "moved notice's logo" 200 image/svg+xml 'svg' "$base/images/logos/ethicapp-logo.svg"
  check_headers "response headers, moved notice" "$base/"
}

# check_refused <description> <value> [docker run args...]: NGINX does not
# start with this NGINX_MOVED_TO_URL, and says why.
check_refused() {
  local description="$1" value="$2" state=""
  shift 2
  docker rm -f "$PREFIX-edge" >/dev/null 2>&1 || true
  docker run --detach --name "$PREFIX-edge" --network "$NETWORK" \
    --env NGINX_MOVED_TO_URL="$value" "$@" "$IMAGE" >/dev/null
  for _ in $(seq 1 50); do
    state="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "$PREFIX-edge")"
    [ "${state%% *}" = exited ] && break
    sleep 0.2
  done
  if [ "${state%% *}" = exited ] && [ "${state#* }" != 0 ] \
    && docker logs "$PREFIX-edge" 2>&1 | grep -q 'NGINX_MOVED_TO_URL is invalid'; then
    echo "  PASS  refuses $description"
  else
    echo "  FAIL  refuses $description: container state '$state'"
    FAILURES=$((FAILURES + 1))
  fi
  docker rm -f "$PREFIX-edge" >/dev/null 2>&1 || true
}

echo "Production template (nginx/conf.d/default.conf.template):"
BASE="$(start_edge)"
check_root_sign_in "$BASE"
run_cases "$BASE"

echo "Development config (nginx/conf.d/dev.conf):"
BASE="$(start_edge --volume "$ROOT/nginx/conf.d/dev.conf:/etc/nginx/dev.conf:ro")"
check_root_sign_in "$BASE"
run_cases "$BASE"

echo "Production template with NGINX_MOVED_TO_URL (trailing slash dropped):"
BASE="$(start_edge --env NGINX_MOVED_TO_URL="$MOVED_TO/")"
check_moved_notice "$BASE"
run_cases "$BASE"

echo "Maintenance mode:"
BASE="$(start_edge --env NGINX_MAINTENANCE_MODE=true)"
check "maintenance at /" 503 text/html 'Scheduled maintenance' "$BASE/"
check "maintenance at /auth/login" 503 text/html 'Scheduled maintenance' "$BASE/auth/login"

echo "Maintenance mode with NGINX_MOVED_TO_URL:"
BASE="$(start_edge --env NGINX_MAINTENANCE_MODE=true --env NGINX_MOVED_TO_URL="$MOVED_TO")"
check_moved_notice "$BASE"
check "maintenance at /auth/login" 503 text/html 'Scheduled maintenance' "$BASE/auth/login"
check "maintenance at /login" 503 text/html 'Scheduled maintenance' "$BASE/login"
check "maintenance at /student/" 503 text/html 'Scheduled maintenance' "$BASE/student/"
check "maintenance health check" 200 text/plain 'maintenance' "$BASE/healthz"

echo "Invalid NGINX_MOVED_TO_URL:"
check_refused "http" 'http://platform.ethicapp.info'
check_refused "a port" 'https://platform.ethicapp.info:443'
check_refused "a path" 'https://platform.ethicapp.info/login'
check_refused "a query" 'https://platform.ethicapp.info?from=alpha'
check_refused "a fragment" 'https://platform.ethicapp.info#top'
check_refused "user info" 'https://user@platform.ethicapp.info'
check_refused "an upper-case host" 'https://Platform.ethicapp.info'
check_refused "a host without a dot" 'https://localhost'
check_refused "a space" 'https://platform.ethicapp.info evil'
check_refused "a semicolon" 'https://platform.ethicapp.info;return 302 https://evil.example'
check_refused "a double quote" 'https://platform.ethicapp.info"'
check_refused "a single quote" "https://platform.ethicapp.info'"
check_refused "a dollar sign" 'https://$host.ethicapp.info'
check_refused "a less-than sign" 'https://platform.ethicapp.info<script>'
check_refused "a greater-than sign" 'https://platform.ethicapp.info>'
check_refused "http in maintenance mode" 'http://platform.ethicapp.info' \
  --env NGINX_MAINTENANCE_MODE=true
check_refused "http with the development config" 'http://platform.ethicapp.info' \
  --volume "$ROOT/nginx/conf.d/dev.conf:/etc/nginx/dev.conf:ro"

if [ "$FAILURES" -gt 0 ]; then
  echo "$FAILURES check(s) failed."
  exit 1
fi
echo "All checks passed."
