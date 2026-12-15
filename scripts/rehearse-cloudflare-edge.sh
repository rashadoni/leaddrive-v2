#!/usr/bin/env bash
#
# Rehearse ops/nginx/leaddrive-cloudflare-edge*.conf on a real nginx with the host's own site files and
# real source addresses, before the installer touches production (2026-08-29: a config that passed
# `nginx -t` denied every visitor).
#
#   printf 'FROM ubuntu:24.04\nRUN apt-get update && apt-get install -y nginx curl openssl python3 iproute2\n' \
#     | docker build -t leaddrive-nginx-rehearsal -
#   ssh <prod> 'tar -C /etc --exclude="*.key" --exclude="*.pem" -chf - nginx' | tar -C <dir> -xf -
#   scripts/rehearse-cloudflare-edge.sh <dir>/nginx
#
# One container without any network: Cloudflare's, the station's and a stranger's addresses are put on
# its loopback and curl is told which one to come from. Nothing leaves the machine.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ETC="$(cd "${1:?a copy of /etc/nginx}" && pwd)"

docker run --rm -i --network none --cap-add NET_ADMIN -v "$ROOT:/repo:ro" -v "$ETC:/host-nginx:ro" "${NGINX_IMAGE:-leaddrive-nginx-rehearsal}" bash -s <<'IN'
set -euo pipefail
rm -rf /etc/nginx; cp -r /host-nginx /etc/nginx; rm -f /etc/nginx/modules-enabled/*
mkdir -p /etc/letsencrypt /var/www/html/.well-known/acme-challenge; echo ok > /var/www/html/.well-known/acme-challenge/token
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=x -keyout /tmp/k -out /tmp/c 2>/dev/null
openssl dhparam -dsaparam -out /etc/letsencrypt/ssl-dhparams.pem 2048 2>/dev/null; : > /etc/letsencrypt/options-ssl-nginx.conf
grep -rhoE 'ssl_certificate(_key)? +[^;]+' /etc/nginx/sites-enabled | while read -r kind file; do
  mkdir -p "$(dirname "$file")"; case $kind in *_key) cp /tmp/k "$file" ;; *) cp /tmp/c "$file" ;; esac; done
cat > /tmp/app.py <<'PY'
import sys, http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(200); self.end_headers(); self.wfile.write(b"app")
    do_POST = do_GET
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
for port in 3001 3004 3005 8095; do python3 /tmp/app.py $port & done
EDGE=104.16.0.10; EDGE2=172.68.247.14; STATION=185.161.225.189; STRANGER=195.178.110.28
ip link set lo up; for a in $EDGE $EDGE2 $STATION $STRANGER; do ip addr add $a/32 dev lo; done
bad=0
ask() { # expected, from, url, extra curl arguments
  local want=$1 from=$2 url=$3; shift 3
  local host=${url#*://}; host=${host%%/*}
  local got; got=$(curl -sk --path-as-is -o /dev/null -m 5 -w '%{http_code}' --interface "$from" --resolve "$host:443:127.0.0.1" --resolve "$host:80:127.0.0.1" "$@" "$url") || got="curl-$?"
  if [ "$got" = "$want" ]; then echo "ok   $got $from $url $*"; else echo "FAIL got $got, want $want: $from $url $*"; bad=1; fi
}
nginx -t 2>/dev/null; nginx; sleep 1
A=https://app.leaddrivecrm.org
echo "== before: the origin answers anybody"
ask 200 $STRANGER $A/login; ask 200 $EDGE $A/login

echo "== the installer, against this nginx"
cat > /tmp/curl <<'C'
#!/bin/bash
case "$*" in
  *ips-v4*) grep -oE '^    [0-9.]+/[0-9]+' /repo/ops/nginx/leaddrive-cloudflare-edge.conf | tr -d ' '; exit;;
  *ips-v6*) grep -oE '^    [0-9a-f:]+::/[0-9]+' /repo/ops/nginx/leaddrive-cloudflare-edge.conf | tr -d ' '; exit;;
  *--resolve*) args=("$@"); for i in "${!args[@]}"; do args[$i]=${args[$i]/:443:13.140.132.245/:443:127.0.0.1}; done; exec curl --interface 185.161.225.189 "${args[@]}";;
esac
exec curl -k --interface 104.16.0.10 --connect-to ::127.0.0.1: "$@"
C
cat > /tmp/systemctl <<'C'
#!/bin/bash
exec nginx -s reload
C
chmod +x /tmp/curl /tmp/systemctl
export CURL_BIN=/tmp/curl SYSTEMCTL_BIN=/tmp/systemctl
cp -r /etc/nginx /tmp/as-it-was
bash /repo/scripts/nginx-install-cloudflare-edge.sh --apply

echo "== people, through Cloudflare"
for from in $EDGE $EDGE2; do ask 200 $from $A/login; ask 200 $from https://zeytun.leaddrivecrm.org/login; ask 200 $from $A/api/v1/ping -X POST -H 'CF-Connecting-IP: 85.132.1.1'; done
ask 200 $EDGE https://leaddrivecrm.org/; ask 301 $EDGE https://www.leaddrivecrm.org/; ask 200 $EDGE https://pages.leaddrivecrm.org/x; ask 301 $EDGE http://app.leaddrivecrm.org/login
ask 404 $EDGE $A/api/cron/x
echo "== the phone line, directly"
for p in asterisk/station-heartbeat asterisk/call-lifecycle asterisk/call-recording voice-agent/pharmacy-inbound voice-agent/runtime-config 'voice-agent/line-health?x=1'; do ask 200 $STATION "$A/api/internal/$p" -X POST; done
echo "== certificate renewal, directly (port 80 of this site redirects to https, as before the change)"
ask 301 $STRANGER http://app.leaddrivecrm.org/.well-known/acme-challenge/token
ask 200 $STRANGER $A/.well-known/acme-challenge/token
ask 200 $STRANGER http://customer.example/.well-known/acme-challenge/token
echo "== a stranger, directly"
for u in $A/ $A/login $A/admin $A/api/v1/admin/tenants https://zeytun.leaddrivecrm.org/login https://pages.leaddrivecrm.org/ https://leaddrivecrm.org/ http://customer.example/login http://13.140.132.245/ https://13.140.132.245/login $A/api/v1/webhooks/whatsapp; do ask 403 $STRANGER "$u"; done
ask 403 $STRANGER $A/login -H 'CF-Connecting-IP: 104.16.0.1' -H 'X-Forwarded-For: 104.16.0.1' -H 'X-Real-IP: 104.16.0.1'
echo "== a path dressed as the station's"
for p in '/admin/..%2fapi/internal/asterisk/x' '/api/internal/asterisk/../../../admin' '/api/internal/asterisk/%2e%2e/%2e%2e/%2e%2e/admin' '/api/internal/asterisk/..%2f..%2f..%2fadmin' '//api/internal/asterisk/x' '/api/internal/asteriskX/y' '/admin?x=/api/internal/asterisk/x'; do ask 403 $STRANGER "$A$p"; done

echo "== --remove puts every site file back"
bash /repo/scripts/nginx-install-cloudflare-edge.sh --remove; sleep 1
diff -r /tmp/as-it-was/sites-enabled /etc/nginx/sites-enabled && ask 200 $STRANGER $A/login

echo "== the mistake of 2026-08-29: the installer must notice and roll back by itself"
cp -r /repo /tmp/broken 2>/dev/null || { mkdir -p /tmp/broken; cp -r /repo/scripts /repo/ops /tmp/broken/; }
sed -i 's/geo \$realip_remote_addr/geo $remote_addr/' /tmp/broken/ops/nginx/leaddrive-cloudflare-edge.conf
printf 'set_real_ip_from 104.16.0.0/13;\nreal_ip_header X-Visitor;\n' > /etc/nginx/conf.d/zz-real-ip.conf; nginx -s reload; sleep 1
sed -i 's/--interface 104.16.0.10/--interface 104.16.0.10 -H "X-Visitor: 85.132.1.1"/' /tmp/curl
if bash /tmp/broken/scripts/nginx-install-cloudflare-edge.sh --apply; then echo "FAIL: a config that denies everybody stayed"; bad=1; else sleep 1; ask 200 $EDGE $A/login -H 'X-Visitor: 85.132.1.1'; fi
[ $bad = 0 ] && echo "REHEARSAL PASSED" || { echo "REHEARSAL FAILED"; exit 1; }
IN
