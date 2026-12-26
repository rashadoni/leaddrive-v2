#!/usr/bin/env bash
#
# nginx-install-station-routes.sh — which process answers behind nginx, and which one when it is down.
#
# The PBX's requests go to the phone line's own process (pm2 leaddrive-v2-line-a/-b) with the web app
# (:3001) as backup. Owner, 2026-10-28: «отдельная программа для линии». app.leaddrivecrm.org only:
# the station calls no other address.
#
# People's pages and API (`location /`) go to the web app with the line's live slot as backup
# (leaddrive-web-upstream.conf): while a deploy restarts the web, nobody listens on :3001 for a few
# seconds. app.leaddrivecrm.org has it since 2026-10-29. The companies' own addresses
# (*.leaddrivecrm.org, sites-enabled/wildcard.leaddrivecrm.org) went straight to :3001 and answered 502
# for those seconds of every deploy, to browsers and to the Route Field and Time apps alike; this script
# covers them since 2026-12-25. On both sites the shell's event stream stays on the web process alone
# (leaddrive-web-routes.conf).
#
# Installs the two upstreams into /etc/nginx/conf.d/ and the two snippets into /etc/nginx/snippets/,
# includes the snippets in each site's TLS server block, sends its `location /` to leaddrive_web, runs
# `nginx -t`, reloads (never restarts) and asks the live addresses whether they answer as before. Any
# failure puts every file back. Nothing else in a site is touched: body limit, static files, the
# Cloudflare guard and the timed log line stay as they are. A running deploy is waited for first.
#
# Run on production as root, after a deploy that started the line process (its SUMMARY line says
# line=ok). The release bundle does not carry ops/, so copy this script and ops/nginx/ from a checkout
# of the same commit, keeping the scripts/ and ops/nginx/ layout:
#   bash <dir>/scripts/nginx-install-station-routes.sh                          # dry run, both sites
#   bash <dir>/scripts/nginx-install-station-routes.sh --apply
#   bash <dir>/scripts/nginx-install-station-routes.sh --apply --tenants-only   # companies' addresses only
#   bash <dir>/scripts/nginx-install-station-routes.sh --remove --tenants-only
# Idempotent. --remove sends the sites straight to :3001 again (the four files stay, unused); without
# --tenants-only it also takes the line's own process away from the station. It is the way back when
# something is wrong, so it waits for nobody and does not ask the site's permission: `nginx -t` only.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_SITE="${NGINX_SITE:-/etc/nginx/sites-enabled/app.leaddrivecrm.org}"
TENANT_SITE="${NGINX_TENANT_SITE:-/etc/nginx/sites-enabled/wildcard.leaddrivecrm.org}"
CONF_D="${NGINX_CONF_D:-/etc/nginx/conf.d}"
SNIPPETS="${NGINX_SNIPPETS:-/etc/nginx/snippets}"
# One copy for both sites, so the deploy has one slot line to move (server-deploy.sh, Step 7c).
SHARED=(leaddrive-station-upstream.conf leaddrive-station-routes.conf leaddrive-web-upstream.conf leaddrive-web-routes.conf)
# The TLS server block is the first one with this include, in either site.
ANCHOR="    include snippets/leaddrive-deny-cron.conf;"
STATION_INCLUDE="    include snippets/leaddrive-station-routes.conf;"
WEB_INCLUDE="    include snippets/leaddrive-web-routes.conf;"
NGINX="${NGINX_BIN:-nginx}"
SYSTEMCTL="${SYSTEMCTL_BIN:-systemctl}"
CURL="${CURL_BIN:-curl}"
DEPLOY_LOCK="${DEPLOY_LOCK_FILE:-/run/lock/leaddrive-deploy.lock}"
# The way people, the apps and the station come. The companies' block answers for any name, so the name
# here belongs to no company. The last two are the routes that must not follow `location /`.
CHECK_URLS="${CHECK_URLS:-https://app.leaddrivecrm.org/login https://app.leaddrivecrm.org/api/v1/ping https://nginx-check.leaddrivecrm.org/login https://nginx-check.leaddrivecrm.org/api/v1/ping https://nginx-check.leaddrivecrm.org/api/v1/shell/events https://app.leaddrivecrm.org/api/internal/voice-agent/line-health}"

log() { echo "[station-routes] $*"; }
usage() { echo "usage: $0 [--apply|--remove] [--tenants-only]" >&2; exit 2; }

MODE=""
SITES=("$APP_SITE" "$TENANT_SITE")
for arg in "$@"; do
  case "$arg" in
    --apply|--remove|--dry-run) [ -z "$MODE" ] || usage; MODE="${arg#--}" ;;
    --tenants-only) SITES=("$TENANT_SITE") ;;
    *) usage ;;
  esac
done
MODE="${MODE:-dry-run}"

shared_dst() { case "$1" in *-upstream.conf) echo "$CONF_D/$1" ;; *) echo "$SNIPPETS/$1" ;; esac; }

# What this script owns in a site: its include lines, and the one line that proxies `location /` —
# straight to the web process, as the site was written, or through leaddrive_web.
describe() {
  if [ "$1" = "$APP_SITE" ]; then
    INCLUDES="$STATION_INCLUDE"$'\n'"$WEB_INCLUDE"
    DIRECT="  location / { proxy_pass http://127.0.0.1:3001; proxy_http_version 1.1;"
    THROUGH="  location / { proxy_pass http://leaddrive_web; proxy_http_version 1.1;"
  else
    INCLUDES="$WEB_INCLUDE"
    DIRECT="        proxy_pass http://127.0.0.1:3001;"
    THROUGH="        proxy_pass http://leaddrive_web;"
  fi
}

# The site with the change, whatever part of it is there already. Exit 3: no anchor. Exit 4: not
# exactly one proxy line of the two forms above. Exit 5: that line is in another server block than the
# includes — the event stream would follow `location /` to the backup, and `nginx -t` would not say so.
with_routes() {
  describe "$1"
  INCLUDES="$INCLUDES" awk -v anchor="$ANCHOR" -v direct="$DIRECT" -v through="$THROUGH" '
    BEGIN { n = split(ENVIRON["INCLUDES"], line, "\n"); for (i = 1; i <= n; i++) ours[line[i]] = 1 }
    $0 in ours { next }
    /^server[[:space:]]*\{/ { block++ }
    $0 == direct { $0 = through }
    $0 == through { proxied++; proxied_in = block }
    { print }
    !included_in && $0 == anchor { for (i = 1; i <= n; i++) print line[i]; included_in = block }
    END { if (!included_in) exit 3; if (proxied != 1) exit 4; if (proxied_in != included_in) exit 5 }
  ' "$1"
}

without_routes() {
  describe "$1"
  INCLUDES="$INCLUDES" awk -v direct="$DIRECT" -v through="$THROUGH" '
    BEGIN { n = split(ENVIRON["INCLUDES"], line, "\n"); for (i = 1; i <= n; i++) ours[line[i]] = 1 }
    $0 in ours { next }
    $0 == through { $0 = direct }
    { print }
  ' "$1"
}

# The status each address answers with; three attempts, so one lost packet is not an answer.
answers() {
  local url code try
  for url in $CHECK_URLS; do
    for try in 1 2 3; do
      [ "$try" = 1 ] || sleep 1
      code=000
      code="$("$CURL" -s -o /dev/null -m 15 -w '%{http_code}' "$url")" || code="${code:-000}+curl-exit-$?"
      case "$code" in [1-4][0-9][0-9]) break ;; esac
    done
    printf '%s=%s ' "$url" "$code"
  done
}

for name in "${SHARED[@]}"; do
  [ -f "$ROOT/ops/nginx/$name" ] || { log "FATAL: ops/nginx files missing under $ROOT"; exit 1; }
done
# Refuse before touching anything when a site cannot take the change.
for site in "${SITES[@]}"; do
  [ -f "$site" ] || { log "FATAL: $site not found; nothing changed"; exit 1; }
  if [ "$MODE" != "remove" ]; then
    why=0
    with_routes "$site" >/dev/null || why=$?
    case "$why" in
      0) ;;
      3) log "FATAL: $site has no anchor ($ANCHOR); nothing changed"; exit 1 ;;
      4) log "FATAL: $site has no web proxy line this script knows, or several; nothing changed"; exit 1 ;;
      *) log "FATAL: $site keeps the anchor and location / in different server blocks; nothing changed"; exit 1 ;;
    esac
  fi
done

if [ "$MODE" = "dry-run" ]; then
  for site in "${SITES[@]}"; do
    if with_routes "$site" | cmp -s - "$site"; then
      log "$site: backup for the web process in place: yes"
    else
      log "$site: backup for the web process in place: no; would change"
      with_routes "$site" | diff "$site" - || true
    fi
  done
  log "would install ${SHARED[*]}, nginx -t, reload, check the live addresses"
  exit 0
fi

if [ "$MODE" = "apply" ]; then
  # A deploy holds this lock while it runs. It moves the slot in these same upstream files (Step 7c) and
  # restarts the web process that the live check below asks.
  if [ -e "$DEPLOY_LOCK" ] && command -v flock >/dev/null && ! flock -n "$DEPLOY_LOCK" true; then
    log "a deploy is running; waiting for it to finish (15 minutes at most)"
    flock -w 900 "$DEPLOY_LOCK" true || { log "FATAL: the deploy is still running; nothing changed"; exit 1; }
  fi
  BEFORE="$(answers)"
  log "before: $BEFORE"
  case "$BEFORE" in *=000*|*=5*|*curl-exit*) log "FATAL: an address does not answer properly even now; nothing changed"; exit 1 ;; esac
else
  SHARED=() # not touched by --remove, so not put back either: a deploy may be moving the slot in them now
fi

BACKUP="$(mktemp -d "${BACKUP_PARENT:-/tmp}/nginx-station-routes.XXXXXX")"
for i in "${!SITES[@]}"; do cp -p "${SITES[$i]}" "$BACKUP/site.$i"; done
for name in "${SHARED[@]}"; do
  if [ -f "$(shared_dst "$name")" ]; then cp -p "$(shared_dst "$name")" "$BACKUP/$name"; fi
done

# Whatever ends this script before its last line puts every file back; when nginx has read the new
# files already, it reads the old ones again. `cat >` and not `cp`/`mv` for a site: it may be a symlink
# into sites-available, and the link must stay a link.
FINISHED=""
RELOADED=""
undo() {
  [ -z "$FINISHED" ] || return 0
  log "restoring the previous configuration from $BACKUP"
  for i in "${!SITES[@]}"; do cat "$BACKUP/site.$i" > "${SITES[$i]}"; done
  for name in "${SHARED[@]}"; do
    if [ -f "$BACKUP/$name" ]; then cp -p "$BACKUP/$name" "$(shared_dst "$name")"; else rm -f "$(shared_dst "$name")"; fi
  done
  if ! "$NGINX" -t >/dev/null 2>&1; then
    log "WARNING: nginx -t fails even on the restored files"
  elif [ -n "$RELOADED" ]; then
    "$SYSTEMCTL" reload nginx || log "WARNING: nginx did not reload the restored files"
  fi
}
trap undo EXIT

if [ "$MODE" = "apply" ]; then
  # The deploy moves the backup and the station between the line's slots and records which one answers;
  # a reinstall must not point nginx back at the other.
  slot="$(head -c 16 "${LINE_ACTIVE_PORT_FILE:-/var/lib/leaddrive-v2/line-active-port}" 2>/dev/null | tr -d '[:space:]' || true)"
  for name in "${SHARED[@]}"; do
    cp "$ROOT/ops/nginx/$name" "$BACKUP/new"
    case "$slot" in
      300[3-9]) sed -i -E "s,^(    server 127\.0\.0\.1:)[0-9]+( max_fails=1 fail_timeout=5s;| backup; # line slot)$,\1${slot}\2," "$BACKUP/new" ;;
    esac
    cmp -s "$BACKUP/new" "$(shared_dst "$name")" || install -m 0644 "$BACKUP/new" "$(shared_dst "$name")"
  done
fi
for site in "${SITES[@]}"; do
  if [ "$MODE" = "apply" ]; then with_routes "$site" > "$BACKUP/new"; else without_routes "$site" > "$BACKUP/new"; fi
  cmp -s "$BACKUP/new" "$site" || cat "$BACKUP/new" > "$site"
done
rm -f "$BACKUP/new"

if ! "$NGINX" -t 2>"$BACKUP/nginx-t.log"; then
  cat "$BACKUP/nginx-t.log" >&2
  log "FATAL: nginx -t refused the change; nothing reloaded"
  exit 1
fi
RELOADED=1
"$SYSTEMCTL" reload nginx

sleep "${SETTLE_SECONDS:-2}" # the old workers finish what they hold
AFTER="$(answers)"
log "after:  $AFTER"
if [ "$MODE" = "apply" ] && [ "$AFTER" != "$BEFORE" ]; then
  log "FATAL: the live addresses do not answer as before the change"
  exit 1
fi
FINISHED=1
log "$MODE done (${#SITES[@]} of 2 sites); backup in $BACKUP"
