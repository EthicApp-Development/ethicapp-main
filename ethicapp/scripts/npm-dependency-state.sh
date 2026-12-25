#!/bin/sh
# Prints the dependency state of an npm package directory: a hash of its
# package.json and package-lock.json, followed by " omit=dev" when the install
# it describes leaves out devDependencies.
#
#   npm-dependency-state.sh <directory> [all|omit-dev]
#
# The image records the backend's state with omit-dev in
# node_modules/.npm_dependency_state after installing its production
# dependencies (#1457). The entrypoint compares that file with this output: a
# development start reinstalls when it differs from the state of a full
# install, and a production start refuses to run when it differs from the
# omit-dev state.
set -eu

directory="$1"
mode="${2:-all}"

cd "$directory"

hash="$(
  {
    sha256sum package.json
    if [ -f package-lock.json ]; then
      sha256sum package-lock.json
    fi
  } | sha256sum | cut -d ' ' -f 1
)"

case "$mode" in
  all)
    echo "$hash"
    ;;
  omit-dev)
    echo "$hash omit=dev"
    ;;
  *)
    echo "Unknown dependency mode: $mode (expected all or omit-dev)" >&2
    exit 2
    ;;
esac
