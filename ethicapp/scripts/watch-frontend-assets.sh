#!/bin/sh
set -eu

WATCH_PIDS=""

cleanup() {
  echo "Stopping EthicApp frontend asset watcher..."
  kill $WATCH_PIDS 2>/dev/null || true
}

# Shared frontend code (#1550): the rich text editor's ProseMirror helpers
# live in frontend-shared/, which the image and the development container
# place at /frontend-shared. Their imports resolve as in the React apps
# (frontend-shared/README.md): `@ethicapp/shared/...` and `@ethicapp/common/...`
# by alias, and bare imports (prosemirror-*, markdown-it), which find no
# node_modules above /frontend-shared, from this app's (NODE_PATH).
SHARED_ALIASES="--alias:@ethicapp/shared=/frontend-shared --alias:@ethicapp/common=/app/common/modules"
SHARED_NODE_PATH=/app/frontend/node_modules

watch_esbuild() {
  entry="$1"
  outdir="$2"

  echo "Watching $entry..."
  NODE_PATH="$SHARED_NODE_PATH" npx esbuild "$entry" --bundle $SHARED_ALIASES --sourcemap --outdir="$outdir" --watch=forever &
  WATCH_PIDS="$WATCH_PIDS $!"
}

trap cleanup EXIT INT TERM

cd /app/frontend/assets/js/modules/teacher
watch_esbuild teacher-admin.mjs ../../dist

cd /app/frontend/assets/css
echo "Watching styles.scss..."
npx sass --watch styles.scss:dist/assets-bundle.css &
WATCH_PIDS="$WATCH_PIDS $!"

cd /app/frontend/assets/js
watch_esbuild common-ethicapp-deps.js dist

echo "EthicApp frontend asset watcher started."
wait
