#!/usr/bin/env bash
# Who may reach the web ports (80, 443) of production: Cloudflare and the phone station, nobody else.
#
# Why. nginx already refuses a request that did not come through Cloudflare (leaddrive-cloudflare-edge-guard.conf),
# but it is nginx that has to answer it, so a flood sent to the server's own address costs the site its strength.
# Owner, 2026-12-31: «закрыть сеть». The rules live in ufw; ssh, the WhatsApp calls (5061 and their audio) and the
# WireGuard link of the backup line watch are not touched.
#
# Runs on production as root, from /usr/local/sbin/leaddrive-web-ports:
#   check             say how things stand, change nothing (exit 0 — closed)
#   close             close, with a timer that puts the previous rules back in ROLLBACK_SECONDS unless `keep` is said
#   keep              it works: cancel the timer
#   rollback [DIR]    put back the rules saved before the last change
#   certbot-open / certbot-shut   port 80 for Let's Encrypt while a certificate is renewed (renewal hooks)
#
# certbot asks for wa-sip.leaddrivecrm.org over plain port 80, and that name does not go through Cloudflare: shut for
# good, port 80 would end the WhatsApp calls the day that certificate runs out. Hence the two hooks.
set -Eeuo pipefail
PATH="${WEB_PORTS_PATH:-/usr/sbin:/usr/bin:/sbin:/bin}"
RANGES_FILE="${RANGES_FILE:-/etc/nginx/conf.d/leaddrive-cloudflare-edge.conf}"
STATION_ADDRESS="${STATION_ADDRESS:-185.161.225.189}"
RULES_DIR="${RULES_DIR:-/etc/ufw}"
STATE_DIR="${STATE_DIR:-/var/lib/leaddrive-web-ports}"
HOOKS_DIR="${HOOKS_DIR:-/etc/letsencrypt/renewal-hooks}"
SELF="${SELF:-/usr/local/sbin/leaddrive-web-ports}"
ROLLBACK_SECONDS="${ROLLBACK_SECONDS:-300}"
TIMER=leaddrive-web-ports-rollback
CERT_TIMER=leaddrive-web-ports-certbot
CF_NOTE='web: cloudflare'
STATION_NOTE='web: phone station'
CERT_NOTE='web: certbot, for a minute'

log() { printf 'web-ports: %s\n' "$*"; }
die() { log "FATAL: $*"; exit 1; }

# Cloudflare's addresses, from the file nginx itself judges by: two lists would drift apart.
ranges() { sed -nE 's/^[[:space:]]+([0-9a-f:.]+\/[0-9]+) 1;$/\1/p' "$RANGES_FILE"; }

# Read whole and only then searched: `ufw … | grep -q` under pipefail fails at random (grep leaves first).
is_active() { local text; text="$(ufw status)"; grep -q '^Status: active' <<<"$text"; }
rules() { ufw show added; }
open_to_all() { local text; text="$(rules)"; grep -qE '^ufw allow (80|443)(/tcp)?( |$)' <<<"$text"; }
timer_running() { systemctl is-active --quiet "$TIMER.timer"; }

check() {
  local missing=0 range text
  text="$(rules)"
  is_active || { log 'the firewall is off'; return 1; }
  open_to_all && { log 'the web ports are open to everybody'; return 1; }
  while read -r range; do
    grep -qF "from $range to any port 80,443" <<<"$text" || { log "Cloudflare's $range is not let in"; missing=1; }
  done < <(ranges)
  grep -qF "from $STATION_ADDRESS to any port 80,443" <<<"$text" || { log 'the phone station is not let in'; missing=1; }
  [ "$missing" = 0 ] || return 1
  log "closed: $(ranges | wc -l) Cloudflare ranges and the phone station$(timer_running && echo '; the rollback timer is running' || true)"
}

save() {
  local dir
  dir="$STATE_DIR/$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$dir"
  cp -p "$RULES_DIR/user.rules" "$RULES_DIR/user6.rules" "$dir/"
  ln -sfn "$dir" "$STATE_DIR/last"
  log "the rules as they were: $dir"
}

rollback() {
  local dir="${1:-$STATE_DIR/last}"
  [ -s "$dir/user.rules" ] && [ -s "$dir/user6.rules" ] || die "no saved rules in $dir"
  cp -p "$dir/user.rules" "$dir/user6.rules" "$RULES_DIR/"
  ufw reload
  log "put back from $dir"
}

hooks() {
  mkdir -p "$HOOKS_DIR/pre" "$HOOKS_DIR/post"
  printf '#!/bin/sh\nexec %s certbot-open\n' "$SELF" >"$HOOKS_DIR/pre/leaddrive-web-ports.sh"
  printf '#!/bin/sh\nexec %s certbot-shut\n' "$SELF" >"$HOOKS_DIR/post/leaddrive-web-ports.sh"
  chmod 0755 "$HOOKS_DIR/pre/leaddrive-web-ports.sh" "$HOOKS_DIR/post/leaddrive-web-ports.sh"
}

close() {
  local range
  is_active || die 'the firewall is off'
  [ -x "$SELF" ] || die "$SELF is not installed: the rollback timer would have nothing to run"
  [ "$(ranges | wc -l)" -ge 15 ] || die "$RANGES_FILE does not hold Cloudflare's addresses"
  [ "$(ranges | grep -c '^173\.245\.48\.0/20$')" = 1 ] || die "$RANGES_FILE does not look like Cloudflare's list"
  timer_running && die 'a change is already waiting for `keep`'
  save
  systemctl reset-failed "$TIMER.service" "$TIMER.timer" 2>/dev/null || true
  systemd-run --quiet --unit="$TIMER" --on-active="$ROLLBACK_SECONDS" --timer-property=AccuracySec=1s "$SELF" rollback "$(readlink -f "$STATE_DIR/last")"
  timer_running || die 'the rollback timer did not start; nothing changed'
  log "without \`keep\` the previous rules come back in $ROLLBACK_SECONDS s"
  # First everybody who may, then the rule for everybody goes: there is no moment without a way in.
  while read -r range; do ufw allow proto tcp from "$range" to any port 80,443 comment "$CF_NOTE" >/dev/null; done < <(ranges)
  ufw allow proto tcp from "$STATION_ADDRESS" to any port 80,443 comment "$STATION_NOTE" >/dev/null
  hooks
  if open_to_all; then
    ufw delete allow 80/tcp >/dev/null
    ufw delete allow 443/tcp >/dev/null
  fi
  check || { log 'not closed as expected'; rollback; systemctl stop "$TIMER.timer"; exit 1; }
}

keep() {
  timer_running || die 'no change is waiting: the rules have been put back already, or `keep` was said'
  check
  systemctl stop "$TIMER.timer"
  log 'kept'
}

case "${1:-}" in
  check) check ;;
  close) close ;;
  keep) keep ;;
  rollback) rollback "${2:-}" ;;
  # The timer is for a renewal that is cut short: then certbot does not run its post hook (seen on 2026-12-31).
  certbot-open)
    if ! open_to_all; then
      systemd-run --quiet --unit="$CERT_TIMER" --on-active=900 "$SELF" certbot-shut || log 'no timer to shut port 80 after an interrupted renewal'
      ufw allow 80/tcp comment "$CERT_NOTE"
    fi ;;
  # Only while the site is closed: a server put back to the old rules keeps its port 80.
  certbot-shut) text="$(rules)"; if grep -qF "comment '$CERT_NOTE'" <<<"$text"; then ufw delete allow 80/tcp; fi ;;
  *) sed -n '9,16p' "$0"; exit 64 ;;
esac
