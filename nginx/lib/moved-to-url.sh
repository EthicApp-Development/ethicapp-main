# Validation of NGINX_MOVED_TO_URL (#1333), the address an installation that
# has moved names on its root page. Sourced by
# docker-entrypoint.d/40-select-maintenance-config.sh and by the tests in
# nginx/__tests__/.
#
# The value reaches the NGINX configuration and an HTML page unescaped, so the
# rule is strict: `https://` and a lowercase host name (letters, digits,
# hyphens and dots, at least one dot, no empty label, no label that starts or
# ends with a hyphen), with no port, path, query, fragment or user info. One
# trailing slash is dropped. The allowed characters are spelled out because a
# range such as a-z can match other letters in some locales.

# Prints the origin of a valid value; fails, printing nothing, otherwise.
normalize_moved_to_url() {
  moved_to_url_value=$1

  case "$moved_to_url_value" in
    https://*) ;;
    *) return 1 ;;
  esac
  moved_to_url_host=${moved_to_url_value#https://}
  moved_to_url_host=${moved_to_url_host%/}

  case "$moved_to_url_host" in
    '' | *[!abcdefghijklmnopqrstuvwxyz0123456789.-]*) return 1 ;;
    .* | *. | *..* | -* | *- | *.-* | *-.*) return 1 ;;
    *.*) ;;
    *) return 1 ;;
  esac

  printf 'https://%s\n' "$moved_to_url_host"
}
