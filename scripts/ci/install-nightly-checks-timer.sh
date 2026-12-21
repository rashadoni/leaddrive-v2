#!/usr/bin/env bash
# Installs, on the dev box, the user timer that starts the nightly module checks
# (.github/workflows/nightly-module-checks.yml) at 01:20 UTC: GitHub's own
# schedule fires 8–16 hours late. Idempotent.
set -Eeuo pipefail
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
gh_bin="$(command -v gh)" || { echo "install-nightly-checks-timer: gh is missing" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "install-nightly-checks-timer: gh is not signed in" >&2; exit 1; }
units="$HOME/.config/systemd/user"; mkdir -p "$units"
for unit in ld-nightly-checks.service ld-nightly-checks.timer; do
  sed "s|@GH@|$gh_bin|g" "$repo/ops/ci/$unit" >"$units/$unit"
done
systemctl --user daemon-reload
systemctl --user enable --now ld-nightly-checks.timer >/dev/null
systemctl --user list-timers ld-nightly-checks.timer --no-pager | sed -n '1,2p'
