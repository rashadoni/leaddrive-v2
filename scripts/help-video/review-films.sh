#!/usr/bin/env bash
# What a person needs to judge films without opening them: length, sound, frozen
# stretches, checksums and a sheet of frames, all in the log.
#
#   bash scripts/help-video/review-films.sh <directory> [--silent]
#
# The sheet is a small JPEG in base64, because a cloud session can read a run's
# log but not its files. Put it back together with
#   grep -oP 'SHEET personnel-reports\.az \K\S+' log | base64 -d > sheet.jpg
# Only an invented company may be filmed for it: the repository's logs are public.
set -euo pipefail

dir="$1"; silent="${2:-}"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
bad=0
for film in "$dir"/*.VOICE.mp4; do
  name="$(basename "$film" .VOICE.mp4)"
  poster="$dir/$name.poster.jpg"
  length="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$film")"
  echo "FILM $name ${length}s $(stat -c %s "$film") bytes"
  [ -s "$poster" ] || { echo "::error::$name has no poster"; bad=1; continue; }
  sha256sum "$film" "$poster" | sed -E 's# .*/# #; s#^#SHA #'
  # Anything quiet for 2.5 s is a hole in the lesson; a rehearsal is silent by nature.
  if [ -z "$silent" ]; then
    quiet="$(ffmpeg -hide_banner -i "$film" -af silencedetect=noise=-40dB:d=2.5 -f null - 2>&1 | grep -oE 'silence_(start|duration): [0-9.]+' || true)"
    holes="$(grep -c silence_start <<<"$quiet" || true)"
    echo "QUIET $name: $holes$(sed -E 's/silence_start:/ at/; s/silence_duration:/ for/' <<<"$quiet" | tr -d '\n')"
    [ "$holes" = 0 ] || { echo "::error::$name has $holes silent stretch(es)"; bad=1; }
  fi
  frozen="$(ffmpeg -hide_banner -i "$film" -vf freezedetect=n=-60dB:d=8 -map 0:v -f null - 2>&1 | grep -oE 'freeze_(start|duration): [0-9.]+' | paste -sd' ' || true)"
  [ -z "$frozen" ] || echo "FROZEN $name: $frozen"
  ffmpeg -v error -y -i "$film" -vf 'fps=1/6,scale=640:-1,tile=3x9:padding=4' -frames:v 1 -q:v 7 "$work/sheet.jpg"
  echo "::group::Frames of $name"
  base64 -w 900 "$work/sheet.jpg" | sed "s/^/SHEET $name /"
  echo "::endgroup::"
done
exit "$bad"
