#!/usr/bin/env bash
# Films made outside the recording workflow, carried to «Publish recorded help videos» through a public repository.
# The run makes a key pair of its own and shows the public half; the films are sealed to it, so what lies on the branch
# opens on that one machine and nowhere else, and the key goes with the machine. The films stay behind the login.
#
#   sealed-films.sh key  <directory>                      the run: private.pem and public.pem; prints the public one as
#                                                         a single line, short enough for the name of a step
#   sealed-films.sh seal <that line> <films> <out.cms>    whoever made the films
#   sealed-films.sh open <directory> <in.cms> <films>     the run; brought-films.mjs then checks every byte
set -euo pipefail

case "${1:-}" in
  key)
    umask 077
    mkdir -p "$2"
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days 1 -subj /CN=films -keyout "$2/private.pem" -out "$2/public.pem" 2>/dev/null
    openssl x509 -in "$2/public.pem" -outform DER | base64 -w0
    ;;
  seal)
    public="$(mktemp)"
    trap 'rm -f -- "$public"' EXIT
    base64 -d <<< "$2" | openssl x509 -inform DER -out "$public"
    tar -C "$3" -cf - . | openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER -out "$4" "$public"
    ;;
  open)
    mkdir -p "$4"
    openssl cms -decrypt -binary -inform DER -in "$3" -inkey "$2/private.pem" -recip "$2/public.pem" -out "$2/films.tar"
    tar -C "$4" --no-same-owner --no-same-permissions -xf "$2/films.tar"
    rm -f -- "$2/films.tar" "$2/private.pem"
    ;;
  *) echo "usage: sealed-films.sh key|seal|open …" >&2; exit 2 ;;
esac
