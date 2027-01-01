#!/usr/bin/env bash
# Installs, on the dev box, the user timer that starts the nightly module checks
# (.github/workflows/nightly-module-checks.yml) at 01:20 UTC: GitHub's own
# schedule fires 8–16 hours late; and the one that tells Telegram at 05:30 UTC
# when that night was red; and the release train, which sends waiting merges to
# production ten times a day (release-train.mjs). Idempotent.
set -Eeuo pipefail
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
gh_bin="$(command -v gh)" || { echo "install-nightly-checks-timer: gh is missing" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "install-nightly-checks-timer: gh is not signed in" >&2; exit 1; }
units="$HOME/.config/systemd/user"; mkdir -p "$units"
node_bin="$(command -v node)" || { echo "install-nightly-checks-timer: node is missing" >&2; exit 1; }
test -x "$HOME/bin/notify-telegram" || { echo "install-nightly-checks-timer: ~/bin/notify-telegram is missing" >&2; exit 1; }
# A copy: the morning report must not depend on a worktree that will be removed.
share="$HOME/.local/share/ld-nightly-checks"; mkdir -p "$share"
install -m 0644 "$repo/scripts/ci/nightly-report.mjs" "$repo/scripts/ci/release-train.mjs" "$share/"
for unit in ld-nightly-checks.service ld-nightly-checks.timer ld-nightly-checks-report.service ld-nightly-checks-report.timer ld-release-train.service ld-release-train.timer; do
  sed -e "s|@GH@|$gh_bin|g" -e "s|@NODE@|$node_bin|g" -e "s|@PATH@|$(dirname "$gh_bin"):/usr/local/bin:/usr/bin:/bin|g" "$repo/ops/ci/$unit" >"$units/$unit"
done
systemctl --user daemon-reload
systemctl --user enable --now ld-nightly-checks.timer ld-nightly-checks-report.timer ld-release-train.timer >/dev/null
systemctl --user list-timers 'ld-nightly-checks*' 'ld-release-train*' --no-pager | sed -n '1,4p'
