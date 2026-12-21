#!/usr/bin/env bash
# Ask the runner's kernel to send with BBR instead of CUBIC — best effort.
#
# The deploy pushes the release artifact (~195 MB) from a GitHub-hosted runner
# in North America to production in Europe, and it does so over ONE ssh
# connection on purpose: sshd's pre-auth limit is global, so every extra
# connection is one more that a brute-force flood can refuse (deploy.yml,
# «Setup SSH»). One connection is one TCP flow, and CUBIC — the kernel default —
# halves that flow's rate at every lost packet.
#
# 2026-11-30, from about 18:30 UTC: the long-haul path into the hosting
# provider started dropping packets. Forty deploys in a row had staged the
# artifact in 11–56 seconds; the next two took 61 and 39 minutes
# (40–160 KB/s), holding the single production-deploy lock all that time.
# Production itself was fine: it downloaded from European hosts at 34 MB/s
# with an idle disk and CPU. Measured on the same path that evening: one
# stream 164 KB/s, eight streams 3.1 MB/s together — the signature of a rate
# set by loss, not by capacity.
#
# BBR paces by measured delivery rate and does not treat a lost packet as
# congestion, so the same single flow keeps its speed. The congestion control
# is the SENDER's choice and applies to sockets opened after the switch, which
# is why this runs before the ssh master is opened.
#
# It must never fail a deploy: no module, no sudo, a refused sysctl — each
# leaves the runner exactly as it was, says so, and exits 0.
set -u

current="$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || true)"
current="${current:-unknown}"

if [ "$current" = "bbr" ]; then
  echo "tcp congestion control: bbr (already)"
  exit 0
fi

# The module is not loaded on a stock runner; loading it is what makes the
# value acceptable to the sysctl below.
sudo -n modprobe tcp_bbr >/dev/null 2>&1 || true

if sudo -n sysctl -qw net.ipv4.tcp_congestion_control=bbr >/dev/null 2>&1 \
  && [ "$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || true)" = "bbr" ]; then
  echo "tcp congestion control: $current -> bbr"
else
  echo "::notice::BBR is not available on this runner; uploads stay on $current"
fi
exit 0
