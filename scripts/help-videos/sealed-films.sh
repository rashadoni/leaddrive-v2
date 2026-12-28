#!/usr/bin/env bash
# Films made outside the recording workflow, carried to «Publish recorded help videos» through a public repository.
# The run makes a key pair of its own and shows the public half; the films are sealed to it, so what lies on the branch
# opens on that one machine and nowhere else, and the key goes with the machine. The films stay behind the login.
#
#   sealed-films.sh key  <directory>                      the run: private.pem and public.pem
#   sealed-films.sh seal <public.pem> <films> <out.cms>   whoever made the films
#   sealed-films.sh open <directory> <in.cms> <films>     the run; brought-films.mjs then checks every byte
set -euo pipefail

case "${1:-}" in
  key)
    umask 077
    mkdir -p "$2"
    openssl req -x509 -newkey rsa:4096 -nodes -sha256 -days 1 -subj /CN=films -keyout "$2/private.pem" -out "$2/public.pem" 2>/dev/null
    ;;
  seal)
    tar -C "$3" -cf - . | openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER -out "$4" "$2"
    ;;
  open)
    mkdir -p "$4"
    openssl cms -decrypt -binary -inform DER -in "$3" -inkey "$2/private.pem" -recip "$2/public.pem" -out "$2/films.tar"
    tar -C "$4" --no-same-owner --no-same-permissions -xf "$2/films.tar"
    rm -f -- "$2/films.tar" "$2/private.pem"
    ;;
  *) echo "usage: sealed-films.sh key|seal|open …" >&2; exit 2 ;;
esac
