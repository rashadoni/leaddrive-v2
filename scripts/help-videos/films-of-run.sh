#!/usr/bin/env bash
# films-of-run.sh <run> <directory> — the films of one finished «Record Personnel video lessons» of main.
#
# A green run gives its whole set. In a red one every machine answers for itself: the films of a machine that passed its
# own check are as good as in a green run, those of the failed one are left out and named, and only they are made again.
# (2026-12-28: one English lesson with a silent hole would have sent thirty-four good films to be filmed a second time.)
# A machine counts only with a voice of its own: a rehearsal is silent and is never published.
set -euo pipefail

run="$1" to="$2" at="repos/$GITHUB_REPOSITORY/actions/runs/$1"
read -r path branch status conclusion < <(gh api "$at" --jq '[.path, .head_branch, .status, (.conclusion // "none")] | join(" ")')
[ "$path $branch $status" = ".github/workflows/record-personnel-lessons.yml main completed" ] || { echo "::error::$run is not a finished recording from main: $path $branch $status"; exit 1; }

if [ "$conclusion" = success ]; then
  gh run download "$run" --name films --dir "$to"
  exit 0
fi
[ "$conclusion" = failure ] || { echo "::error::$run ended as $conclusion"; exit 1; }

jobs="$(gh api --paginate "$at/jobs?filter=latest&per_page=100" --jq '.jobs[] | select(.name | test("^(Voice|Film) [a-z0-9-]+$")) | "\(.name) \(.conclusion)"')"
taken=0
while read -r kind machine ended; do
  [ "$kind" = Film ] || continue
  if [ "$ended" = success ] && grep -qxF "Voice $machine success" <<<"$jobs"; then
    gh run download "$run" --name "part-$machine" --dir "$to"
    taken=$((taken + 1))
  else
    echo "LEFT OUT $run $machine: its films did not pass"
  fi
done <<<"$jobs"
[ "$taken" -gt 0 ] || { echo "::error::no machine of $run finished its films"; exit 1; }
