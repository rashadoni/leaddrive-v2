#!/usr/bin/env python3
"""Send the line's finished call recordings to the CRM, then delete them.

Owner, 2026-10-31: «нужно чтоб и диалог записывался». The dialplan records
the AI line's calls (MixMonitor, scripts/pbx/fanum-inbound-browser.conf) into
DIRECTORY, one file per call, named by the call's id. Once a file has stopped
growing the call is over: each run (a timer, once a minute) converts it to
8 kHz G.711 mu-law — what the phone line itself carries, half the size, and
inside the 10 MB the CRM's proxy passes — posts it with the token the call
events use, and deletes it when the CRM has it or refuses it for good. A CRM
that does not answer leaves it for the next run, for a day at most.
Nothing but the audio and the call id leaves the station.

Owner, 2026-12-21: «мне нужно чтоб все звонки попадали» → «Запись на станции».
A salesperson's call the CRM places on their own phone is recorded in two
tracks (fanum-phone-tracks.conf) into TRACKS_DIRECTORY — the customer and the
employee apart — but only when the CRM gave a grant for it, which the AGI keeps
beside them. Once the call is over each run posts the two tracks, a minute of
each per part, to the route the browser relay posts to, and deletes them, the
mix file MixMonitor writes too. Nothing is posted without a grant.
"""
import audioop
import io
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

CONFIG_PATH = "/etc/fanum-pbx-coordinator.env"
RECORDING_PATH = "/api/internal/asterisk/call-recording"
DIRECTORY = "/var/spool/asterisk/fanum-recordings"
# MixMonitor writes as long as the call lasts, silence included.
QUIET_SECONDS = 20
KEEP_SECONDS = 24 * 3600
# The CRM takes 9 728 000 bytes (src/lib/calls/station-recordings.ts).
MAX_BYTES = 9_728_000
PER_RUN = 10
TIMEOUT_SECONDS = 60
NAME = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$")
# The CRM's answers that will never change for this file: delete it.
REFUSED = {400, 403, 404, 413, 415}

TRACKS_PATH = "/api/internal/asterisk/call-tracks"
TRACKS_DIRECTORY = "/var/spool/asterisk/fanum-phone-tracks"
GRANT_NAME = re.compile(r"^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.grant$")
TRACK_FILES = ("customer.wav", "operator.wav", "mix.wav")
# A part is a minute of each track (TRACK_PART_MAX_SECONDS is 61 in
# src/lib/calls/track-recordings.ts), and an hour of a call is kept, like the
# relay keeps it: the sixtieth part says the call went on.
PART_SAMPLES = 60 * 8000
MAX_PARTS = 60
# The grant lives three hours (src/lib/calls/track-recordings.ts); after that
# the CRM would refuse the tracks, so they are not kept longer.
TRACKS_KEEP_SECONDS = 3 * 3600
# MixMonitor opens its files the moment the AGI says yes. None after this:
# it never started, and the grant has nothing to go with.
NO_AUDIO_SECONDS = 600
GRANT_MAX_BYTES = 801
# G.711 mu-law silence: what the shorter track is padded with.
MULAW_SILENCE = b"\xff"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_config(path=CONFIG_PATH):
    """The two keys the call events use, read as data; the file is never sourced."""
    values = {}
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
    return urllib.parse.urlunsplit(("https", lifecycle.netloc, RECORDING_PATH, "", "")), token


def mulaw_samples(data):
    """A recording as raw 8 kHz mono mu-law, one byte a sample; ValueError for anything else."""
    with wave.open(io.BytesIO(data), "rb") as source:
        channels, width, rate = source.getnchannels(), source.getsampwidth(), source.getframerate()
        frames = source.readframes(source.getnframes())
    if width != 2 or channels not in (1, 2) or not 8000 <= rate <= 48000:
        raise ValueError("unsupported_recording")
    if channels == 2:
        frames = audioop.tomono(frames, 2, 0.5, 0.5)
    if rate != 8000:
        frames, _ = audioop.ratecv(frames, 2, 1, rate, 8000, None)
    return audioop.lin2ulaw(frames, 2)


def mulaw_wave(data):
    """A recording as 8 kHz mono mu-law WAVE, cut to MAX_BYTES; ValueError for anything else."""
    body = mulaw_samples(data)
    header_bytes = 58
    body = body[:MAX_BYTES - header_bytes]
    # WAVE_FORMAT_MULAW (7): an 18-byte fmt with cbSize 0, and the fact chunk a
    # non-PCM file carries.
    fmt = struct.pack("<HHIIHHH", 7, 1, 8000, 8000, 1, 8, 0)
    head = (b"RIFF" + struct.pack("<I", 4 + 8 + len(fmt) + 12 + 8 + len(body)) + b"WAVE"
            + b"fmt " + struct.pack("<I", len(fmt)) + fmt
            + b"fact" + struct.pack("<II", 4, len(body))
            + b"data" + struct.pack("<I", len(body)))
    assert len(head) == header_bytes
    return head + body


def send(url, token, call_id, body, opener=None):
    request = urllib.request.Request(url + "?callId=" + call_id, data=body, method="POST",
        headers={"Authorization": "Bearer " + token, "Content-Type": "audio/wav"})
    with (opener or urllib.request.build_opener(NoRedirect())).open(request, timeout=TIMEOUT_SECONDS) as response:
        return response.status


def run_once(url, token, directory=DIRECTORY, now=None, post=send, log=print):
    now = time.time() if now is None else now
    counts = {"sent": 0, "waiting": 0, "dropped": 0, "retry": 0}
    try:
        names = sorted(name for name in os.listdir(directory) if NAME.match(name))
    except OSError:
        log("call_recordings directory_unavailable")
        return counts
    for name in names[:PER_RUN]:
        path = os.path.join(directory, name)
        try:
            info = os.stat(path)
        except OSError:
            continue
        age = now - info.st_mtime
        if age < QUIET_SECONDS:
            counts["waiting"] += 1
            continue
        if age > KEEP_SECONDS:
            os.unlink(path)
            counts["dropped"] += 1
            log("call_recordings expired")
            continue
        try:
            with open(path, "rb") as handle:
                body = mulaw_wave(handle.read())
        except (OSError, ValueError, EOFError, wave.Error, audioop.error):
            os.unlink(path)
            counts["dropped"] += 1
            log("call_recordings unreadable")
            continue
        try:
            post(url, token, name[:-4], body)
        except urllib.error.HTTPError as error:
            if error.code in REFUSED:
                os.unlink(path)
                counts["dropped"] += 1
                log("call_recordings refused http_%d" % error.code)
            else:
                counts["retry"] += 1
                log("call_recordings retry http_%d" % error.code)
            continue
        except (OSError, urllib.error.URLError) as error:
            counts["retry"] += 1
            log("call_recordings retry %s" % type(error).__name__)
            continue
        os.unlink(path)
        counts["sent"] += 1
    return counts


def tracks_url(recording_url):
    """The two-track route on the same CRM as the recording route."""
    parts = urllib.parse.urlsplit(recording_url)
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, TRACKS_PATH, "", ""))


def track_parts(customer, operator):
    """(part, body, last, truncated) for both tracks: the customer's half, then the operator's, mu-law.

    The shorter track is padded with silence so that the halves line up to the
    sample; a call longer than MAX_PARTS minutes is cut there and its last part
    says so. A call with no audio at all is one empty last part.
    """
    length = max(len(customer), len(operator))
    customer = customer + MULAW_SILENCE * (length - len(customer))
    operator = operator + MULAW_SILENCE * (length - len(operator))
    truncated = length > MAX_PARTS * PART_SAMPLES
    count = MAX_PARTS if truncated else max(1, -(-length // PART_SAMPLES))
    parts = []
    for part in range(count):
        start, end = part * PART_SAMPLES, (part + 1) * PART_SAMPLES
        last = part == count - 1
        parts.append((part, customer[start:end] + operator[start:end], last, truncated and last))
    return parts


def send_part(url, token, grant, part, body, last, truncated, opener=None):
    query = "?part=%d&last=%d&truncated=%d" % (part, 1 if last else 0, 1 if truncated else 0)
    request = urllib.request.Request(url + query, data=body, method="POST", headers={
        "Authorization": "Bearer " + token,
        "Content-Type": "application/octet-stream",
        "x-recording-grant": grant,
    })
    with (opener or urllib.request.build_opener(NoRedirect())).open(request, timeout=TIMEOUT_SECONDS) as response:
        return response.status


def _remove_call(directory, call_id):
    for suffix in ("grant",) + TRACK_FILES:
        try:
            os.unlink(os.path.join(directory, "%s.%s" % (call_id, suffix)))
        except FileNotFoundError:
            pass


def _track(directory, call_id, name):
    path = os.path.join(directory, "%s.%s" % (call_id, name))
    if not os.path.exists(path):
        return b""
    with open(path, "rb") as handle:
        return mulaw_samples(handle.read())


def run_tracks_once(url, token, directory=TRACKS_DIRECTORY, now=None, post=send_part, log=print):
    """Post every finished two-track call that has a grant; delete what was sent or refused for good."""
    now = time.time() if now is None else now
    counts = {"sent": 0, "waiting": 0, "dropped": 0, "retry": 0}
    if not os.path.isdir(directory):
        # Not installed on this station: nothing to say.
        return counts
    try:
        grants = sorted(match.group(1) for match in map(GRANT_NAME.match, os.listdir(directory)) if match)
    except OSError:
        log("call_tracks directory_unavailable")
        return counts
    for call_id in grants[:PER_RUN]:
        grant_path = os.path.join(directory, call_id + ".grant")
        try:
            grant_age = now - os.stat(grant_path).st_mtime
        except OSError:
            continue
        if grant_age > TRACKS_KEEP_SECONDS:
            _remove_call(directory, call_id)
            counts["dropped"] += 1
            log("call_tracks expired")
            continue
        ages = []
        for name in TRACK_FILES:
            try:
                ages.append(now - os.stat(os.path.join(directory, "%s.%s" % (call_id, name))).st_mtime)
            except FileNotFoundError:
                pass
        if not ages:
            if grant_age > NO_AUDIO_SECONDS:
                _remove_call(directory, call_id)
                counts["dropped"] += 1
                log("call_tracks no_audio")
            else:
                counts["waiting"] += 1
            continue
        if min(ages) < QUIET_SECONDS:
            counts["waiting"] += 1
            continue
        try:
            with open(grant_path, "rb") as handle:
                grant = handle.read(GRANT_MAX_BYTES).decode("ascii").strip()
            customer = _track(directory, call_id, "customer.wav")
            operator = _track(directory, call_id, "operator.wav")
        except (OSError, ValueError, EOFError, UnicodeError, wave.Error, audioop.error):
            _remove_call(directory, call_id)
            counts["dropped"] += 1
            log("call_tracks unreadable")
            continue
        outcome = "sent"
        for part, body, last, truncated in track_parts(customer, operator):
            try:
                post(url, token, grant, part, body, last, truncated)
            except urllib.error.HTTPError as error:
                # 401 is the station's token, not this call: it may be fixed.
                if 400 <= error.code < 500 and error.code not in (401, 408, 429):
                    outcome = "dropped"
                    log("call_tracks refused http_%d" % error.code)
                else:
                    outcome = "retry"
                    log("call_tracks retry http_%d" % error.code)
                break
            except (OSError, urllib.error.URLError) as error:
                outcome = "retry"
                log("call_tracks retry %s" % type(error).__name__)
                break
        if outcome != "retry":
            _remove_call(directory, call_id)
        counts[outcome] += 1
    return counts


def main():
    try:
        url, token = read_config()
    except (OSError, ValueError):
        print("call_recordings config_invalid", file=sys.stderr)
        return 1
    counts = run_once(url, token)
    print("call_recordings sent=%(sent)d waiting=%(waiting)d retry=%(retry)d dropped=%(dropped)d" % counts)
    if os.path.isdir(TRACKS_DIRECTORY):
        tracks = run_tracks_once(tracks_url(url), token)
        print("call_tracks sent=%(sent)d waiting=%(waiting)d retry=%(retry)d dropped=%(dropped)d" % tracks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
