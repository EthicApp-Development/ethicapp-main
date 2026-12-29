#!/bin/sh
set -eu

# Shared frontend code (#1550): the rich text editor's ProseMirror helpers
# live in frontend-shared/, which the image and the development container
# place at /frontend-shared. Their imports resolve as in the React apps
# (frontend-shared/README.md): `@ethicapp/shared/...` and `@ethicapp/common/...`
# by alias, and bare imports (prosemirror-*, markdown-it), which find no
# node_modules above /frontend-shared, from this app's (NODE_PATH).
SHARED_ALIASES="--alias:@ethicapp/shared=/frontend-shared --alias:@ethicapp/common=/app/common/modules"
SHARED_NODE_PATH=/app/frontend/node_modules

# Production assets carry no source maps (#187); the development watcher
# (watch-frontend-assets.sh) keeps them. Identifiers are not minified:
# some AngularJS registrations still rely on implicit injection by
# parameter name.
build_esbuild() {
  entry="$1"
  outfile="$2"

  echo "Building $entry..."
  NODE_PATH="$SHARED_NODE_PATH" npx esbuild "$entry" --bundle $SHARED_ALIASES --minify-whitespace --minify-syntax --outfile="$outfile"
}

cd /app/frontend/assets/js/modules/teacher
build_esbuild teacher-admin.mjs ../../dist/teacher-admin.min.js

cd /app/frontend/assets/css
echo "Building styles.scss..."
npx sass --style=compressed --no-source-map styles.scss:dist/assets-bundle.css
if grep -q "node_modules" dist/assets-bundle.css; then
  echo "ERROR: assets-bundle.css must not reference node_modules paths." >&2
  exit 1
fi

cd /app/frontend/assets/js
build_esbuild common-ethicapp-deps.js dist/common-ethicapp-deps.min.js

echo "EthicApp production frontend assets built."
