#!/usr/bin/env bash
#
# nginx-install-cloudflare-edge.sh — serve the site only through Cloudflare (owner, 2026-12-13).
#
# Installs ops/nginx/leaddrive-cloudflare-edge.conf into /etc/nginx/conf.d/ and
# ops/nginx/leaddrive-cloudflare-edge-guard.conf into /etc/nginx/snippets/, includes the guard in
# EVERY server block of EVERY site in sites-enabled, runs `nginx -t`, reloads (never restarts) and then
# asks the live site whether people and the phone line still get through. `nginx -t` proves syntax only:
# on 2026-08-29 a valid config denied every visitor. Any answer that differs from the one before the
# change puts every file back and reloads.
#
# Rehearse first: scripts/rehearse-cloudflare-edge.sh runs the host's own site files in a container.
#
# Run on production as root from a checkout of the same commit:
#   bash <dir>/scripts/nginx-install-cloudflare-edge.sh            # dry run
#   bash <dir>/scripts/nginx-install-cloudflare-edge.sh --apply
#   bash <dir>/scripts/nginx-install-cloudflare-edge.sh --remove   # open the origin again

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITES_DIR="${NGINX_SITES_DIR:-/etc/nginx/sites-enabled}"
FORMAT_SRC="$ROOT/ops/nginx/leaddrive-cloudflare-edge.conf"
SNIPPET_SRC="$ROOT/ops/nginx/leaddrive-cloudflare-edge-guard.conf"
FORMAT_DST="${NGINX_CONF_D:-/etc/nginx/conf.d}/leaddrive-cloudflare-edge.conf"
SNIPPET_DST="${NGINX_SNIPPETS:-/etc/nginx/snippets}/leaddrive-cloudflare-edge-guard.conf"
INCLUDE_LINE="    include snippets/leaddrive-cloudflare-edge-guard.conf;"
# Every server block opens with this include (src/__tests__/nginx-server-tokens.test.ts).
ANCHOR="    include snippets/leaddrive-error-pages.conf;"
NGINX="${NGINX_BIN:-nginx}"
SYSTEMCTL="${SYSTEMCTL_BIN:-systemctl}"

MODE="dry-run"
case "${1:-}" in
  --apply) MODE="apply" ;;
  --remove) MODE="remove" ;;
  ""|--dry-run) ;;
  *) echo "usage: $0 [--apply|--remove]" >&2; exit 2 ;;
esac

CURL="${CURL_BIN:-curl}"
# Through Cloudflare, as a person comes: the answer must be the one from before the change.
EDGE_URLS="${EDGE_URLS:-https://app.leaddrivecrm.org/login https://app.leaddrivecrm.org/api/v1/ping https://zeytun.leaddrivecrm.org/login}"
# Straight to this host, as the PBX station comes.
STATION_URL="${STATION_URL:-https://app.leaddrivecrm.org/api/internal/voice-agent/line-health}"
DIRECT_URL="${DIRECT_URL:-https://app.leaddrivecrm.org/login}"
ORIGIN_ADDRESS="${ORIGIN_ADDRESS:-13.140.132.245}"

log() { echo "[cloudflare-edge] $*"; }

[ -d "$SITES_DIR" ] || { log "FATAL: $SITES_DIR not found"; exit 1; }
for f in "$FORMAT_SRC" "$SNIPPET_SRC"; do
  [ -f "$f" ] || { log "FATAL: ops/nginx files missing under $ROOT"; exit 1; }
done

SITES=()
for f in "$SITES_DIR"/*; do [ -f "$f" ] && SITES+=("$f"); done
[ "${#SITES[@]}" -gt 0 ] || { log "FATAL: no site under $SITES_DIR"; exit 1; }

# One include per server block, each right after that block's anchor. Exit 3:
# a site with no server block, or a block without the anchor — an include
# placed elsewhere would leave that block open unnoticed.
with_include() {
  awk -v anchor="$ANCHOR" -v line="$INCLUDE_LINE" '
    $0 == line { next }
    /^server[[:space:]]*\{/ { blocks++ }
    { print }
    $0 == anchor { print line; anchored++ }
    END { if (blocks == 0 || anchored != blocks) exit 3 }
  ' "$1"
}

without_include() { grep -vxF -e "$INCLUDE_LINE" "$1" || true; }

included() {
  local wanted
  wanted="$(with_include "$1" 2>/dev/null)" || return 1
  [ "$wanted" = "$(cat "$1")" ]
}

# The status the site answers with; three attempts, so one lost packet is not an answer.
status_of() {
  local code=000 try
  for try in 1 2 3; do
    code="$("$CURL" -s -o /dev/null -m 15 -w '%{http_code}' "$@")" || code="${code:-000}+curl-exit-$?"
    case "$code" in [1-4][0-9][0-9]) break ;; esac
    sleep 1
  done
  printf '%s' "$code"
}
edge_answers() { local url; for url in $EDGE_URLS; do printf '%s=%s ' "$url" "$(status_of "$url")"; done; }
direct() { status_of -k --resolve "app.leaddrivecrm.org:443:$ORIGIN_ADDRESS" "$1"; }

# A range Cloudflare uses and this file does not know would lock a slice of real visitors out.
check_published_ranges() {
  local published range
  published="$("$CURL" -fsS -m 15 https://www.cloudflare.com/ips-v4 && echo && "$CURL" -fsS -m 15 https://www.cloudflare.com/ips-v6)" \
    || { log "FATAL: Cloudflare's list of addresses could not be read; nothing changed"; exit 1; }
  [ "$(grep -c / <<<"$published")" -ge 15 ] || { log "FATAL: Cloudflare's list looks cut short; nothing changed"; exit 1; }
  while read -r range; do
    [ -z "$range" ] || grep -qF "    $range 1;" "$FORMAT_SRC" || { log "FATAL: Cloudflare also uses $range, which ops/nginx does not list; nothing changed"; exit 1; }
  done <<<"$published"
}

# Refuse before touching anything when any site cannot take the include.
if [ "$MODE" != "remove" ]; then
  for site in "${SITES[@]}"; do
    with_include "$site" >/dev/null || { log "FATAL: a server block in $site has no anchor ($ANCHOR); nothing changed"; exit 1; }
  done
fi

if [ "$MODE" = "dry-run" ]; then
  for site in "${SITES[@]}"; do
    log "$site: include in every server block: $(included "$site" && echo yes || echo no)"
    included "$site" || with_include "$site" | diff "$site" - || true
  done
  log "would install $FORMAT_DST and $SNIPPET_DST, include the snippet, nginx -t, reload"
  exit 0
fi

if [ "$MODE" = "apply" ]; then
  check_published_ranges
  EDGE_BEFORE="$(edge_answers)"
  STATION_BEFORE="$(direct "$STATION_URL")"
  log "before: $EDGE_BEFORE station=$STATION_BEFORE direct=$(direct "$DIRECT_URL")"
  case "$EDGE_BEFORE$STATION_BEFORE" in *000*|*=5*|*=403*|*curl-exit*|5*) log "FATAL: the site does not answer properly even now; nothing changed"; exit 1 ;; esac
fi

BACKUP="$(mktemp -d "${BACKUP_PARENT:-/tmp}/nginx-cloudflare-edge.XXXXXX")"
for i in "${!SITES[@]}"; do cp -p "${SITES[$i]}" "$BACKUP/site.$i"; done
[ -f "$FORMAT_DST" ] && cp -p "$FORMAT_DST" "$BACKUP/format"
[ -f "$SNIPPET_DST" ] && cp -p "$SNIPPET_DST" "$BACKUP/snippet"

# `cat >` and not `cp`/`mv`: a site may be a symlink into sites-available, and
# the link must stay a link.
restore() {
  log "restoring the previous configuration from $BACKUP"
  for i in "${!SITES[@]}"; do cat "$BACKUP/site.$i" > "${SITES[$i]}"; done
  if [ -f "$BACKUP/format" ]; then cp -p "$BACKUP/format" "$FORMAT_DST"; else rm -f "$FORMAT_DST"; fi
  if [ -f "$BACKUP/snippet" ]; then cp -p "$BACKUP/snippet" "$SNIPPET_DST"; else rm -f "$SNIPPET_DST"; fi
}

if [ "$MODE" = "remove" ]; then
  for site in "${SITES[@]}"; do
    without_include "$site" > "$BACKUP/new"
    cat "$BACKUP/new" > "$site"
  done
else
  install -m 0644 "$FORMAT_SRC" "$FORMAT_DST"
  install -m 0644 "$SNIPPET_SRC" "$SNIPPET_DST"
  for site in "${SITES[@]}"; do
    if ! with_include "$site" > "$BACKUP/new"; then
      restore
      log "FATAL: a server block in $site has no anchor ($ANCHOR)"
      exit 1
    fi
    cat "$BACKUP/new" > "$site"
  done
fi
rm -f "$BACKUP/new"

if ! "$NGINX" -t 2>"$BACKUP/nginx-t.log"; then
  cat "$BACKUP/nginx-t.log" >&2
  restore
  "$NGINX" -t >/dev/null 2>&1 || log "WARNING: nginx -t fails even on the restored files"
  log "FATAL: nginx -t refused the change; nothing reloaded"
  exit 1
fi
"$SYSTEMCTL" reload nginx

if [ "$MODE" = "apply" ]; then
  sleep 2 # the old workers finish what they hold
  EDGE_AFTER="$(edge_answers)"
  STATION_AFTER="$(direct "$STATION_URL")"
  DIRECT_AFTER="$(direct "$DIRECT_URL")"
  log "after:  $EDGE_AFTER station=$STATION_AFTER direct=$DIRECT_AFTER"
  if [ "$EDGE_AFTER" != "$EDGE_BEFORE" ] || [ "$STATION_AFTER" != "$STATION_BEFORE" ] || [ "$DIRECT_AFTER" != 403 ]; then
    restore
    "$NGINX" -t >/dev/null 2>&1 && "$SYSTEMCTL" reload nginx
    sleep 2
    log "FATAL: the live site did not answer as expected; the previous configuration is back (now: $(edge_answers))"
    exit 1
  fi
fi
log "$MODE done (${#SITES[@]} sites); backup in $BACKUP"
