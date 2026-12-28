#!/bin/sh
set -e

WATCH_PIDS=""
APP_PID=""

cleanup() {
  echo "Stopping EthicApp development processes..."
  kill $WATCH_PIDS $APP_PID 2>/dev/null || true
}

DEPENDENCY_STATE_FILE="node_modules/.npm_dependency_state"

read_installed_dependency_state() {
  if [ -f "$DEPENDENCY_STATE_FILE" ]; then
    cat "$DEPENDENCY_STATE_FILE"
  fi
}

# Development only. The Compose stack mounts the source over /app and keeps
# node_modules in named volumes, so the entrypoint installs every dependency,
# dev ones included (nodemon, esbuild), when a volume is empty or its recorded
# state does not match package.json and package-lock.json. A volume that
# Docker filled from the image's production install records the omit-dev
# state, which never matches here, so it is reinstalled in full.
install_dependencies() {
  directory="$1"
  dependency_path="$2"

  cd "$directory"

  current_dependency_state="$(/app/scripts/npm-dependency-state.sh "$directory")"
  installed_dependency_state="$(read_installed_dependency_state)"

  if [ ! -d "$dependency_path" ] || [ "$installed_dependency_state" != "$current_dependency_state" ]; then
    echo "Installing dependencies in $directory..."
    if [ -f package-lock.json ]; then
      npm ci
    else
      npm install
    fi
    mkdir -p node_modules
    echo "$current_dependency_state" > "$DEPENDENCY_STATE_FILE"
  fi
}

# Production containers run the dependencies the image installed and tested
# at build time, and never install at start (#1457): a start does not need
# the npm registry. If they are missing or do not match the lockfile, the
# container stops instead of starting with something else.
check_production_dependencies() {
  directory="$1"
  dependency_path="$2"

  cd "$directory"

  expected_dependency_state="$(/app/scripts/npm-dependency-state.sh "$directory" omit-dev)"
  installed_dependency_state="$(read_installed_dependency_state)"

  if [ ! -d "$dependency_path" ] || [ "$installed_dependency_state" != "$expected_dependency_state" ]; then
    echo "Dependencies in $directory/node_modules are missing or do not match package-lock.json." >&2
    echo "The image installs them when it is built; production containers do not install them at start. Rebuild the image." >&2
    exit 1
  fi

  echo "Using the image's dependencies in $directory."
}

start_asset_watcher() {
  echo "Starting EthicApp frontend asset watcher..."
  /app/scripts/watch-frontend-assets.sh &
  WATCH_PIDS="$WATCH_PIDS $!"
}

# The React teacher app's Vite dev server (#1507), on the port, base and host
# of teacher-app/vite.config.js (5176, /teacher/). NGINX proxies /teacher/ to
# it in development (nginx/conf.d/dev.conf), HMR included.
start_teacher_app_dev_server() {
  echo "Starting EthicApp teacher app dev server..."
  (cd /app/teacher-app && exec ./node_modules/.bin/vite) &
  WATCH_PIDS="$WATCH_PIDS $!"
}

# Runs the canonical activity seed when ETHICAPP_SEED_CANONICAL_ACTIVITIES is
# exactly "true". The first argument is the value an unset or empty variable
# takes: a development start seeds unless the variable turns it off, and a
# production start seeds only when the variable turns it on.
seed_canonical_activities() {
  if [ "${ETHICAPP_SEED_CANONICAL_ACTIVITIES:-$1}" != "true" ]; then
    echo "Canonical activity seed disabled."
    return 0
  fi

  if [ ! -f /database/seeds/canonical-activities/manifest.json ]; then
    echo "Canonical activity seed manifest not found. Skipping seed."
    return 0
  fi

  echo "Seeding canonical activities..."

  attempts=1
  max_attempts="${ETHICAPP_SEED_CANONICAL_ACTIVITIES_ATTEMPTS:-12}"

  while [ "$attempts" -le "$max_attempts" ]; do
    if npm run seed:canonical-activities; then
      echo "Canonical activity seed completed."
      return 0
    fi

    echo "Canonical activity seed attempt $attempts/$max_attempts failed."
    attempts=$((attempts + 1))
    sleep 5
  done

  echo "Canonical activity seed could not be completed after $max_attempts attempts. Continuing startup."
}

seed_tag_taxonomies() {
  if [ "${ETHICAPP_SEED_TAG_TAXONOMIES:-true}" != "true" ]; then
    echo "Tag taxonomy seed disabled."
    return 0
  fi

  seed_dir="${ETHICAPP_TAG_TAXONOMY_SEED_DIR:-/database/seeds/tag-taxonomies}"

  if [ ! -d "$seed_dir" ]; then
    echo "Tag taxonomy seed directory not found at $seed_dir. Skipping seed."
    return 0
  fi

  if ! find "$seed_dir" -maxdepth 1 -name '*.json' -type f | grep -q .; then
    echo "No tag taxonomy seed files found in $seed_dir. Skipping seed."
    return 0
  fi

  echo "Seeding tag taxonomies..."

  attempts=1
  max_attempts="${ETHICAPP_SEED_TAG_TAXONOMIES_ATTEMPTS:-12}"

  while [ "$attempts" -le "$max_attempts" ]; do
    if npm run seed:tag-taxonomies -- --seedDir="$seed_dir"; then
      echo "Tag taxonomy seed completed."
      return 0
    fi

    echo "Tag taxonomy seed attempt $attempts/$max_attempts failed."
    attempts=$((attempts + 1))
    sleep 5
  done

  echo "Tag taxonomy seed could not be completed after $max_attempts attempts. Continuing startup."
}

if [ "$NODE_ENV" = "development" ]; then
  install_dependencies /app/backend node_modules/dotenv
else
  check_production_dependencies /app/backend node_modules/dotenv
fi

if [ "${ETHICAPP_PROCESS_ROLE:-web}" = "pdf-render-worker" ]; then
  cd /app/backend
  echo "Starting EthicApp PDF render worker..."
  echo "NODE_ENV=${NODE_ENV}"
  exec npm run worker:pdf-render
fi

if [ "$NODE_ENV" = "development" ]; then
  install_dependencies /app/frontend node_modules/esbuild

  if [ "${ETHICAPP_WATCH_FRONTEND:-true}" = "true" ]; then
    WATCH_PIDS=""
    start_asset_watcher
  else
    echo "EthicApp frontend asset watcher disabled."
  fi

  install_dependencies /app/teacher-app node_modules/vite
  start_teacher_app_dev_server
fi

cd /app/backend

echo "Starting EthicApp on port ${PORT:-8501}..."
echo "NODE_ENV=${NODE_ENV}"

seed_tag_taxonomies

# Decide how to run the app
if [ "$NODE_ENV" = "development" ]; then
  seed_canonical_activities true

  echo "Running in development mode with nodemon..."
  trap cleanup EXIT INT TERM
  npx nodemon --inspect=0.0.0.0:9229 --nolazy ./ethicapp &
  APP_PID="$!"
  wait "$APP_PID"
else
  seed_canonical_activities false

  echo "Running in production mode..."
  exec npm start
fi
