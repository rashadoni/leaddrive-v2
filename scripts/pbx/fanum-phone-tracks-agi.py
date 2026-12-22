#!/usr/bin/env python3
"""Ask LeadDrive whether to record one salesperson's phone call in two tracks.

Owner, 2026-12-21: «мне нужно чтоб все звонки попадали», and for the call the
CRM places on the employee's own phone — «Запись на станции». The station dials
the customer first; once the customer answers, the same channel dials the
employee's phone through [fanum-outbound]. There the dialplan
(fanum-phone-tracks.conf) runs this AGI, once, on that answered channel. It asks
the CRM a single question within GRANT_SECONDS, the name lookup included:
does this organisation record its operators' calls? The CRM answers with a
grant for this one call, or with no.

With a grant the AGI keeps it in DIRECTORY, next to the two tracks MixMonitor
is about to write, and tells the dialplan to record. Anything else — no answer
in time, a refusal, a broken config, a malformed call id — and nothing is
recorded. The call never waits longer than GRANT_SECONDS for this, and never
fails because of it: every path ends with exit 0.

fanum-call-recordings.py sends the tracks to the CRM once the call is over and
deletes them. Nothing but the call id leaves the station here; the customer's
number is never read.

Modes besides the AGI itself (used by fanum-phone-tracks-install):
  --self-check                         the station config can be read
  --install-dialplan <in> <out>        add the one Gosub line to [fanum-outbound]
  --remove-dialplan <in> <out>         take it out again
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time
from typing import Callable, TextIO
import urllib.error
import urllib.parse
import urllib.request


CONFIG_PATH = Path("/etc/fanum-pbx-coordinator.env")
GRANT_PATH = "/api/internal/asterisk/call-recording-grant"
DIRECTORY = Path("/var/spool/asterisk/fanum-phone-tracks")
# The employee's phone does not start ringing until this question is over.
GRANT_SECONDS = 1.5
POLL_SECONDS = 0.05
GRANT_MAX_CHARS = 800
CALL_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
GRANT = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")

# The dialplan edit: one line, in one context, before one line.
OUTBOUND_HEADER = "[fanum-outbound]"
PLACE_CALL_LINE = " same => n,Goto(fanum-observed-place-call,${EXTEN},1)"
GOSUB_LINE = " same => n,Gosub(fanum-phone-tracks,s,1)"

# Indirection for tests; the station uses the real clock.
_clock = time.monotonic


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _log(token: str) -> None:
    # Fixed words only: never a number, a grant, or a body.
    print(f"fanum_phone_tracks {token}", file=sys.stderr)


def read_config(path: Path = CONFIG_PATH) -> tuple[str, str]:
    """The CRM's grant URL and the station token, read as data; the file is never sourced."""
    values: dict[str, str] = {}
    with open(path, encoding="utf-8") as handle:
        for raw in handle:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key, value = key.strip(), value.strip()
            if key in ("VOICE_CRM_HUMAN_LIFECYCLE_URL", "VOICE_CRM_RUNTIME_TOKEN"):
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                    value = value[1:-1]
                values[key] = value
    lifecycle = urllib.parse.urlsplit(values.get("VOICE_CRM_HUMAN_LIFECYCLE_URL", ""))
    token = values.get("VOICE_CRM_RUNTIME_TOKEN", "")
    if lifecycle.scheme != "https" or not lifecycle.hostname or lifecycle.username or lifecycle.password or not token:
        raise ValueError("station_config_invalid")
    return urllib.parse.urlunsplit(("https", lifecycle.netloc, GRANT_PATH, "", "")), token


def post_grant_question(url: str, token: str, call_id: str, timeout: float) -> tuple[int, bytes]:
    body = json.dumps({"callId": call_id}).encode("utf-8")
    request = urllib.request.Request(url, data=body, method="POST", headers={
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    })
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, response.read(4096)
    except urllib.error.HTTPError as error:
        return error.code, b""


def ask_for_grant(url: str, token: str, call_id: str,
                  post: Callable[[str, str, str, float], tuple[int, bytes]] = post_grant_question) -> str | None:
    """The grant for this call, or None. One attempt, all of it within GRANT_SECONDS."""
    state: dict[str, object] = {"phase": "dns"}

    def ask() -> None:
        try:
            parsed = urllib.parse.urlsplit(url)
            if post is post_grant_question and not urllib.request.getproxies().get(parsed.scheme):
                socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
            state["phase"] = "request"
            state["answer"] = post(url, token, call_id, GRANT_SECONDS)
        except Exception as error:  # classified below; never logged as text
            state["error"] = error

    worker = threading.Thread(target=ask, name="fanum-phone-tracks", daemon=True)
    deadline = _clock() + GRANT_SECONDS
    worker.start()
    while worker.is_alive() and _clock() < deadline:
        worker.join(POLL_SECONDS)
    if worker.is_alive():
        _log("grant_dns" if state["phase"] == "dns" else "grant_timeout")
        return None
    if isinstance(state.get("error"), Exception):
        _log("grant_unreachable")
        return None
    status, body = state["answer"]  # type: ignore[misc]
    if not 200 <= int(status) < 300:
        _log(f"grant_http_{int(status)}")
        return None
    try:
        decoded = json.loads(body.decode("utf-8"))
    except (UnicodeError, ValueError):
        decoded = None
    if not isinstance(decoded, dict):
        _log("grant_bad_answer")
        return None
    if decoded.get("record") is not True:
        _log("grant_no")
        return None
    grant = decoded.get("grant")
    if not isinstance(grant, str) or len(grant) > GRANT_MAX_CHARS or not GRANT.match(grant):
        _log("grant_bad_answer")
        return None
    return grant


def keep_grant(directory: Path, call_id: str, grant: str) -> bool:
    """The grant, next to where the tracks will be: written whole or not at all."""
    target = directory / f"{call_id}.grant"
    temporary = directory / f".{call_id}.grant.tmp"
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, "w", encoding="ascii") as handle:
            handle.write(grant + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, target)
        return True
    except OSError:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        _log("grant_not_kept")
        return False


def read_agi_environment(stream: TextIO) -> dict[str, str]:
    variables: dict[str, str] = {}
    for raw_line in stream:
        line = raw_line.rstrip("\r\n")
        if not line:
            break
        if ":" in line:
            key, value = line.split(":", 1)
            variables[key.strip()] = value.strip()
    return variables


def agi_set(output: TextIO, name: str, value: str) -> None:
    # Names are fixed here; the value is "0", "1" or a validated UUID.
    output.write(f'SET VARIABLE {name} "{value}"\n')
    output.flush()


def run_agi(arguments: list[str], stdin: TextIO, stdout: TextIO, *, config_path: Path = CONFIG_PATH,
            directory: Path = DIRECTORY,
            post: Callable[[str, str, str, float], tuple[int, bytes]] = post_grant_question) -> int:
    read_agi_environment(stdin)
    agi_set(stdout, "FANUM_TRACKS", "0")
    call_id = arguments[0].strip().lower() if len(arguments) == 1 else ""
    if not CALL_ID.match(call_id):
        _log("call_id_invalid")
        return 0
    try:
        url, token = read_config(config_path)
    except (OSError, ValueError, UnicodeError):
        _log("config_invalid")
        return 0
    if not directory.is_dir():
        _log("directory_missing")
        return 0
    grant = ask_for_grant(url, token, call_id, post)
    if grant is None or not keep_grant(directory, call_id, grant):
        return 0
    agi_set(stdout, "FANUM_TRACKS_ID", call_id)
    agi_set(stdout, "FANUM_TRACKS", "1")
    _log("grant_yes")
    return 0


def _sections(lines: list[str]) -> list[tuple[str | None, int, int]]:
    """(header, first line, end) of every context in a dialplan file."""
    marks = [index for index, line in enumerate(lines) if line.strip().startswith("[")]
    sections: list[tuple[str | None, int, int]] = [(None, 0, marks[0] if marks else len(lines))]
    for position, start in enumerate(marks):
        end = marks[position + 1] if position + 1 < len(marks) else len(lines)
        header = lines[start].split(";", 1)[0].strip()
        sections.append((header, start, end))
    return sections


def install_dialplan(text: str) -> str:
    """The live file with the Gosub before [fanum-outbound]'s hand-off to the dial gate. Refuses anything unexpected."""
    lines = text.split("\n")
    if any(line.strip() == GOSUB_LINE.strip() for line in lines):
        raise ValueError("gosub_already_present")
    outbound = [section for section in _sections(lines) if section[0] == OUTBOUND_HEADER]
    if len(outbound) != 1:
        raise ValueError("outbound_context_not_found" if not outbound else "outbound_context_repeated")
    _header, start, end = outbound[0]
    places = [index for index in range(start, end) if lines[index] == PLACE_CALL_LINE]
    if len(places) != 1:
        raise ValueError("place_call_line_not_found" if not places else "place_call_line_repeated")
    return "\n".join(lines[:places[0]] + [GOSUB_LINE] + lines[places[0]:])


def remove_dialplan(text: str) -> str:
    lines = text.split("\n")
    found = [index for index, line in enumerate(lines) if line == GOSUB_LINE]
    if len(found) != 1:
        raise ValueError("gosub_not_found" if not found else "gosub_repeated")
    outbound = [section for section in _sections(lines) if section[0] == OUTBOUND_HEADER]
    if len(outbound) != 1 or not outbound[0][1] < found[0] < outbound[0][2]:
        raise ValueError("gosub_outside_outbound")
    if found[0] + 1 >= len(lines) or lines[found[0] + 1] != PLACE_CALL_LINE:
        raise ValueError("gosub_moved")
    return "\n".join(lines[:found[0]] + lines[found[0] + 1:])


def _edit_file(edit: Callable[[str], str], source: str, target: str) -> int:
    try:
        with open(source, encoding="utf-8") as handle:
            text = handle.read()
        changed = edit(text)
    except (OSError, UnicodeError) as error:
        print(f"fanum_phone_tracks cannot_read {type(error).__name__}", file=sys.stderr)
        return 1
    except ValueError as error:
        print(f"fanum_phone_tracks {error}", file=sys.stderr)
        return 1
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(changed)
    return 0


def main(argv: list[str]) -> int:
    os.umask(0o077)
    if argv == ["--self-check"]:
        try:
            read_config()
            return 0
        except (OSError, ValueError, UnicodeError):
            _log("config_invalid")
            return 1
    if len(argv) == 3 and argv[0] == "--install-dialplan":
        return _edit_file(install_dialplan, argv[1], argv[2])
    if len(argv) == 3 and argv[0] == "--remove-dialplan":
        return _edit_file(remove_dialplan, argv[1], argv[2])
    try:
        return run_agi(argv, sys.stdin, sys.stdout)
    except Exception:  # the call goes on unrecorded, whatever happened here
        _log("failed")
        return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
