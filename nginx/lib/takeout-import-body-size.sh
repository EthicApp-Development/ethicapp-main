# The request body size of the takeout import upload route
# (POST /takeout/imports, #1468, epic #1460), derived from
# ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, the package size limit that ethicapp
# enforces (ethicapp/backend/services/takeout-import/import-package-size.js).
# Sourced by docker-entrypoint.d/40-select-maintenance-config.sh and by the
# tests in nginx/__tests__/.
#
# NGINX allows the limit plus TAKEOUT_IMPORT_BODY_MARGIN_BYTES. The margin
# covers the multipart framing around the file (the boundaries, the part
# headers and the few short fields multer accepts, a few kilobytes at most)
# with room to spare. A file just over the limit therefore still reaches
# ethicapp, which refuses it with PACKAGE_TOO_LARGE and its `maxBytes`; only a
# body larger than the limit plus the margin is refused by NGINX itself.
#
# The value is read as ethicapp reads it, so that both agree on the limit:
# surrounding whitespace is ignored; unset, empty or blank gives the default;
# a positive integer of decimal digits up to 2^53 - 1 (JavaScript's largest
# safe integer) is the limit, leading zeros ignored; anything else gives the
# default. The allowed characters are spelled out because a range such as 0-9
# can match other characters in some locales.

TAKEOUT_IMPORT_DEFAULT_MAX_BYTES=104857600
TAKEOUT_IMPORT_BODY_MARGIN_BYTES=1048576

# Prints the package size limit for a value of
# ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES. For a value that is not a positive
# integer it prints the default and fails, so that the caller can warn.
resolve_takeout_import_max_bytes() {
  takeout_import_value=$1

  while :; do
    case "$takeout_import_value" in
      [[:space:]]*) takeout_import_value=${takeout_import_value#?} ;;
      *[[:space:]]) takeout_import_value=${takeout_import_value%?} ;;
      *) break ;;
    esac
  done

  case "$takeout_import_value" in
    '')
      printf '%s\n' "$TAKEOUT_IMPORT_DEFAULT_MAX_BYTES"
      return 0
      ;;
    *[!0123456789]*)
      printf '%s\n' "$TAKEOUT_IMPORT_DEFAULT_MAX_BYTES"
      return 1
      ;;
  esac

  # Leading zeros would make shell arithmetic read the value as octal.
  takeout_import_digits=${takeout_import_value#"${takeout_import_value%%[!0]*}"}

  # Zero, or larger than 9007199254740991 (16 digits); the length is checked
  # first so that the comparison never overflows.
  if [ -z "$takeout_import_digits" ] || [ "${#takeout_import_digits}" -gt 16 ] \
    || [ "$takeout_import_digits" -gt 9007199254740991 ]; then
    printf '%s\n' "$TAKEOUT_IMPORT_DEFAULT_MAX_BYTES"
    return 1
  fi

  printf '%s\n' "$takeout_import_digits"
}

# Prints the NGINX body size, in bytes, for a package size limit that
# resolve_takeout_import_max_bytes printed.
takeout_import_body_size() {
  printf '%s\n' "$(($1 + TAKEOUT_IMPORT_BODY_MARGIN_BYTES))"
}
