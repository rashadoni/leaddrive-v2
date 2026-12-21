"""A salesperson's call on their own phone, recorded on the station in two tracks.

Owner, 2026-12-21: «мне нужно чтоб все звонки попадали» → «Запись на станции».
The AGI asks the CRM for a grant, the dialplan records only with it, the
uploader posts both tracks once the call is over, and the installer changes the
live dialplan in one place or not at all. Run with a Python that has audioop
(the station's 3.12): python3.12 -m unittest scripts/pbx/tests/test_fanum_phone_tracks.py
"""
from __future__ import annotations

import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import stat
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import warnings
import wave

ROOT = Path(__file__).resolve().parents[1]


def load(name: str, file: str):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        spec = importlib.util.spec_from_file_location(name, ROOT / file)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


agi = load("phone_tracks_agi", "fanum-phone-tracks-agi.py")
recordings = load("phone_tracks_recordings", "fanum-call-recordings.py")

CALL = "17492d7a-9aff-416e-b329-dc405eda13a4"
GRANT = "eyJjIjoiY2FsbCJ9.c2lnbmF0dXJl"
CONFIG = ('VOICE_CRM_HUMAN_LIFECYCLE_URL="https://app.leaddrivecrm.org/api/internal/asterisk/call-lifecycle"\n'
          "VOICE_CRM_RUNTIME_TOKEN=station-token\n")

# [fanum-outbound] as the station runs it since dialplan-route-mode.patch.
LIVE_DIALPLAN = """; Fanum dialplan
[fanum-ai-outbound]
exten => _X.,1,NoOp(Fanum AI outbound: ${EXTEN})
 same => n,Set(FANUM_ROUTE_MODE=ai)
 same => n,Goto(fanum-observed-place-call,${EXTEN},1)
 same => n,Hangup()

[fanum-outbound]
exten => _X.,1,NoOp(Fanum SIP outbound: ${EXTEN})
 same => n,Set(FANUM_DIAL_TARGET=PJSIP/${EXTEN}@fanum-provider)
 same => n,Set(FANUM_ROUTE_MODE=${IF($["${FANUM_CALL_MODE}"="ai"]?ai:human)})
 same => n,Goto(fanum-observed-place-call,${EXTEN},1)
 same => n,Hangup()

[fanum-observed-place-call]
exten => _X.,1,NoOp(place)
"""


def pcm(seconds: float, value: int = 1000, rate: int = 8000) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(rate)
        target.writeframes(struct.pack("<h", value) * int(seconds * rate))
    return out.getvalue()


class GrantQuestionTests(unittest.TestCase):
    """The AGI: one question, one answer, and the call never fails or waits long because of it."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.config = self.tmp / "coordinator.env"
        self.config.write_text(CONFIG)
        self.spool = self.tmp / "spool"
        self.spool.mkdir()
        self.asked: list[tuple[str, str, str]] = []
        self.answer: tuple[int, bytes] | Exception = (200, json.dumps({"record": True, "grant": GRANT}).encode())

    def post(self, url, token, call_id, timeout):
        self.asked.append((url, token, call_id))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    def run_agi(self, *arguments: str) -> dict[str, str]:
        stdin = io.StringIO("agi_channel: Local/0501234567@fanum-outbound-00000001;1\nagi_uniqueid: 1.2\n\n")
        stdout = io.StringIO()
        self.assertEqual(agi.run_agi(list(arguments), stdin, stdout, config_path=self.config, directory=self.spool,
                                     post=self.post), 0)
        variables: dict[str, str] = {}
        for line in stdout.getvalue().splitlines():
            _set, _variable, name, value = line.split(" ", 3)
            variables[name] = value.strip('"')
        return variables

    def test_a_grant_is_kept_beside_the_tracks_and_the_dialplan_records(self):
        self.assertEqual(self.run_agi(CALL), {"FANUM_TRACKS": "1", "FANUM_TRACKS_ID": CALL})
        self.assertEqual(self.asked, [("https://app.leaddrivecrm.org/api/internal/asterisk/call-recording-grant",
                                       "station-token", CALL)])
        kept = self.spool / f"{CALL}.grant"
        self.assertEqual(kept.read_text(), GRANT + "\n")
        self.assertEqual(stat.S_IMODE(kept.stat().st_mode), 0o600)
        self.assertEqual(sorted(path.name for path in self.spool.iterdir()), [f"{CALL}.grant"])

    def test_no_from_the_crm_records_nothing(self):
        for answer in [(200, b'{"record":false}'), (401, b""), (404, b""), (503, b""), (200, b"not json"),
                       (200, b'{"record":true}'), (200, json.dumps({"record": True, "grant": "a.b.c"}).encode()),
                       (200, json.dumps({"record": True, "grant": "x" * 900 + ".y"}).encode()),
                       urllib.error.URLError("refused"), OSError("unreachable")]:
            self.answer = answer
            self.assertEqual(self.run_agi(CALL), {"FANUM_TRACKS": "0"}, answer)
        self.assertEqual(list(self.spool.iterdir()), [])

    def test_a_malformed_call_id_is_never_asked_about(self):
        for call_id in ["", "../../etc/passwd", CALL.upper() + "x", CALL + ",1", "not-a-call"]:
            self.assertEqual(self.run_agi(call_id), {"FANUM_TRACKS": "0"})
        self.assertEqual(self.run_agi(CALL, "extra"), {"FANUM_TRACKS": "0"})
        self.assertEqual(self.asked, [])

    def test_without_config_or_directory_nothing_is_asked(self):
        self.config.write_text("VOICE_CRM_RUNTIME_TOKEN=station-token\n")
        self.assertEqual(self.run_agi(CALL), {"FANUM_TRACKS": "0"})
        self.config.write_text(CONFIG)
        shutil.rmtree(self.spool)
        self.assertEqual(self.run_agi(CALL), {"FANUM_TRACKS": "0"})
        self.assertEqual(self.asked, [])

    def test_a_crm_that_does_not_answer_holds_the_call_for_the_budget_only(self):
        # The CRM answers «yes» — but only when the test lets it, long after the budget.
        release = threading.Event()
        answered = threading.Event()
        self.addCleanup(release.set)

        def slow(url, token, call_id, timeout):
            release.wait(30)
            answered.set()
            return 200, json.dumps({"record": True, "grant": GRANT}).encode()

        started = time.monotonic()
        variables = {}
        stdout = io.StringIO()
        agi.run_agi([CALL], io.StringIO("\n"), stdout, config_path=self.config, directory=self.spool, post=slow)
        took = time.monotonic() - started
        for line in stdout.getvalue().splitlines():
            parts = line.split(" ", 3)
            variables[parts[2]] = parts[3].strip('"')
        # The call went on without waiting for the answer, and nothing was recorded on a late «yes».
        self.assertFalse(answered.is_set())
        self.assertEqual(variables, {"FANUM_TRACKS": "0"})
        self.assertGreaterEqual(took, agi.GRANT_SECONDS - 0.05)
        # Wall clock on a loaded CI runner: a margin for the scheduler, far below the answer that never came.
        self.assertLess(took, agi.GRANT_SECONDS + 5)
        release.set()
        self.assertTrue(answered.wait(5))
        self.assertEqual(list(self.spool.iterdir()), [])

    def test_the_question_is_the_call_id_with_the_station_token(self):
        seen: dict[str, object] = {}

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                seen["path"] = self.path
                seen["auth"] = self.headers.get("Authorization")
                seen["type"] = self.headers.get("Content-Type")
                seen["body"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                body = json.dumps({"record": True, "grant": GRANT}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.handle_request, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_address[1]}/api/internal/asterisk/call-recording-grant"
        status, body = agi.post_grant_question(url, "station-token", CALL, 2.0)
        thread.join(2)
        self.assertEqual((status, json.loads(body)["grant"]), (200, GRANT))
        self.assertEqual(seen, {"path": "/api/internal/asterisk/call-recording-grant", "auth": "Bearer station-token",
                                "type": "application/json", "body": {"callId": CALL}})

    def test_main_never_fails_the_call(self):
        # The real config is not on this machine: the AGI says «no» and exits 0.
        original = agi.CONFIG_PATH
        agi.CONFIG_PATH = self.tmp / "missing.env"
        self.addCleanup(setattr, agi, "CONFIG_PATH", original)
        self.assertEqual(agi.main(["--self-check"]), 1)


class DialplanTests(unittest.TestCase):
    """One line in [fanum-outbound], or nothing."""

    def test_the_gosub_goes_before_the_hand_off_to_the_dial_gate_in_fanum_outbound_only(self):
        changed = agi.install_dialplan(LIVE_DIALPLAN)
        self.assertEqual(changed.count(agi.GOSUB_LINE), 1)
        lines = changed.split("\n")
        at = lines.index(agi.GOSUB_LINE)
        self.assertEqual(lines[at + 1], agi.PLACE_CALL_LINE)
        self.assertEqual(lines[at - 1], ' same => n,Set(FANUM_ROUTE_MODE=${IF($["${FANUM_CALL_MODE}"="ai"]?ai:human)})')
        # The AI context's identical hand-off is left alone.
        self.assertEqual(changed.replace(agi.GOSUB_LINE + "\n", "", 1), LIVE_DIALPLAN)
        self.assertEqual(agi.remove_dialplan(changed), LIVE_DIALPLAN)

    def test_a_dialplan_that_does_not_read_as_expected_is_not_touched(self):
        cases = {
            "outbound_context_not_found": LIVE_DIALPLAN.replace("[fanum-outbound]", "[fanum-outbound-old]"),
            "outbound_context_repeated": LIVE_DIALPLAN + "\n[fanum-outbound]\nexten => s,1,NoOp()\n",
            "place_call_line_not_found": LIVE_DIALPLAN.replace(
                "[fanum-outbound]\nexten => _X.,1,NoOp(Fanum SIP outbound: ${EXTEN})\n"
                " same => n,Set(FANUM_DIAL_TARGET=PJSIP/${EXTEN}@fanum-provider)\n"
                " same => n,Set(FANUM_ROUTE_MODE=${IF($[\"${FANUM_CALL_MODE}\"=\"ai\"]?ai:human)})\n"
                " same => n,Goto(fanum-observed-place-call,${EXTEN},1)",
                "[fanum-outbound]\nexten => _X.,1,NoOp(Fanum SIP outbound: ${EXTEN})\n"
                " same => n,Dial(PJSIP/${EXTEN}@fanum-provider)"),
            "gosub_already_present": agi.install_dialplan(LIVE_DIALPLAN),
        }
        for reason, text in cases.items():
            with self.assertRaises(ValueError) as caught:
                agi.install_dialplan(text)
            self.assertEqual(str(caught.exception), reason)
        with self.assertRaises(ValueError):
            agi.remove_dialplan(LIVE_DIALPLAN)

    def test_the_subroutine_records_only_a_granted_answered_human_call_under_the_checked_id(self):
        conf = (ROOT / "fanum-phone-tracks.conf").read_text()
        steps = [line for line in conf.splitlines() if line.startswith(("exten", " same"))]
        self.assertIn("[fanum-phone-tracks]", conf)
        self.assertIn('GotoIf($["${FANUM_CALL_MODE}" = "human"]?human:done)', steps[1])
        self.assertIn('GotoIf($["${CHANNEL(state)}" = "Up"]?answered:done)', steps[2])
        agi_step = next(line for line in steps if "AGI(" in line)
        self.assertIn("AGI(/usr/local/lib/fanum-voice/fanum-phone-tracks-agi.py,${FANUM_CALL_ID})", agi_step)
        record = next(line for line in steps if "MixMonitor(" in line)
        # The files are named by the id the AGI checked, never by the raw inherited variable.
        self.assertNotIn("FANUM_CALL_ID", record)
        for track in ("customer", "operator", "mix"):
            self.assertIn(f"{recordings.TRACKS_DIRECTORY}/${{FANUM_TRACKS_ID}}.{track}.wav", record)
        self.assertIn("r(/var/spool/asterisk/fanum-phone-tracks/${FANUM_TRACKS_ID}.customer.wav)", record)
        self.assertIn("t(/var/spool/asterisk/fanum-phone-tracks/${FANUM_TRACKS_ID}.operator.wav)", record)
        self.assertLess(steps.index(agi_step), steps.index(record))
        self.assertTrue(steps[-1].endswith("(done),Return()"))
        self.assertEqual(str(agi.DIRECTORY), recordings.TRACKS_DIRECTORY)


class TrackUploadTests(unittest.TestCase):
    """Both tracks go out once the call is over, with its grant, and are deleted."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.now = 2_000_000.0
        self.posts: list[tuple] = []
        self.logs: list[str] = []
        self.answers: list = []

    def keep(self, call=CALL, customer: bytes | None = None, operator: bytes | None = None, age=60, grant=GRANT,
             mix=True):
        files = {"grant": (grant + "\n").encode() if grant is not None else None,
                 "customer.wav": customer, "operator.wav": operator, "mix.wav": pcm(0.1) if mix else None}
        for suffix, data in files.items():
            if data is None:
                continue
            path = self.tmp / f"{call}.{suffix}"
            path.write_bytes(data)
            os.utime(path, (self.now - age, self.now - age))

    def post(self, url, token, grant, part, body, last, truncated):
        self.posts.append((url, token, grant, part, body, last, truncated))
        answer = self.answers.pop(0) if self.answers else 200
        if isinstance(answer, Exception):
            raise answer
        return answer

    def run_once(self):
        return recordings.run_tracks_once("https://crm.test/api/internal/asterisk/call-tracks", "tok", str(self.tmp),
                                          now=self.now, post=self.post, log=self.logs.append)

    def test_a_finished_call_goes_out_with_its_grant_customer_half_first_and_is_deleted(self):
        self.keep(customer=pcm(2.0, 1000), operator=pcm(1.5, -1000))
        self.assertEqual(self.run_once()["sent"], 1)
        self.assertEqual(list(self.tmp.iterdir()), [])
        [(url, token, grant, part, body, last, truncated)] = self.posts
        self.assertEqual((url, token, grant, part, last, truncated),
                         ("https://crm.test/api/internal/asterisk/call-tracks", "tok", GRANT, 0, True, False))
        # Two seconds of each, the operator's shorter track padded with mu-law silence.
        self.assertEqual(len(body), 2 * 16000)
        customer, operator = body[:16000], body[16000:]
        self.assertEqual(set(customer), {recordings.audioop.lin2ulaw(struct.pack("<h", 1000), 2)[0]})
        self.assertEqual(operator[12000:], b"\xff" * 4000)
        self.assertEqual(set(operator[:12000]), {recordings.audioop.lin2ulaw(struct.pack("<h", -1000), 2)[0]})

    def test_parts_are_minutes_and_an_hour_is_kept(self):
        minute = recordings.PART_SAMPLES
        parts = recordings.track_parts(b"\x01" * (minute + 5), b"\x02" * 3)
        self.assertEqual([(p, len(b), last, cut) for p, b, last, cut in parts],
                         [(0, 2 * minute, False, False), (1, 10, True, False)])
        self.assertEqual(parts[1][1], b"\x01" * 5 + b"\xff" * 5)
        self.assertEqual(recordings.track_parts(b"", b""), [(0, b"", True, False)])
        long = recordings.track_parts(b"\x01" * (61 * minute), b"")
        self.assertEqual(len(long), recordings.MAX_PARTS)
        self.assertEqual([last for *_rest, last, _cut in long[:-1]], [False] * (recordings.MAX_PARTS - 1))
        self.assertEqual(long[-1][2:], (True, True))
        # The CRM takes at most 61 s of each track in a part (TRACK_PART_MAX_SECONDS).
        self.assertLessEqual(max(len(body) for _p, body, *_rest in long), 61 * 8000 * 2)

    def test_a_call_still_being_recorded_or_without_audio_yet_waits(self):
        self.keep(customer=pcm(1.0), operator=pcm(1.0), age=5)
        self.keep(call="27492d7a-9aff-416e-b329-dc405eda13a4", customer=None, operator=None, mix=False, age=30)
        self.assertEqual(self.run_once()["waiting"], 2)
        self.assertEqual(self.posts, [])
        self.assertEqual(len(list(self.tmp.iterdir())), 5)

    def test_tracks_without_a_grant_are_never_sent(self):
        self.keep(customer=pcm(1.0), operator=pcm(1.0), grant=None)
        self.assertEqual(self.run_once(), {"sent": 0, "waiting": 0, "dropped": 0, "retry": 0})
        self.assertEqual(self.posts, [])

    def test_a_refusal_drops_the_call_and_a_crm_that_does_not_answer_keeps_it(self):
        for answer in [urllib.error.HTTPError("u", 503, "x", {}, None), urllib.error.HTTPError("u", 401, "x", {}, None),
                       urllib.error.HTTPError("u", 429, "x", {}, None), urllib.error.URLError("timed out")]:
            self.keep(customer=pcm(1.0), operator=pcm(1.0))
            self.answers = [answer]
            self.assertEqual(self.run_once()["retry"], 1, answer)
            self.assertTrue((self.tmp / f"{CALL}.grant").exists())
        for code in (400, 403, 404, 409, 413):
            self.keep(customer=pcm(1.0), operator=pcm(1.0))
            self.answers = [urllib.error.HTTPError("u", code, "x", {}, None)]
            self.assertEqual(self.run_once()["dropped"], 1, code)
            self.assertEqual(list(self.tmp.iterdir()), [])

    def test_a_retry_stops_at_the_part_that_failed_and_starts_over_next_run(self):
        self.keep(customer=pcm(70.0), operator=pcm(70.0))
        self.answers = [200, urllib.error.HTTPError("u", 502, "x", {}, None)]
        self.assertEqual(self.run_once()["retry"], 1)
        self.assertEqual([post[3] for post in self.posts], [0, 1])
        self.posts.clear()
        self.assertEqual(self.run_once()["sent"], 1)
        self.assertEqual([(post[3], post[5]) for post in self.posts], [(0, False), (1, True)])

    def test_old_tracks_and_a_grant_whose_recording_never_started_are_deleted(self):
        self.keep(customer=pcm(1.0), operator=pcm(1.0), age=recordings.TRACKS_KEEP_SECONDS + 1)
        self.assertEqual(self.run_once()["dropped"], 1)
        self.keep(customer=None, operator=None, mix=False, age=recordings.NO_AUDIO_SECONDS + 1)
        self.assertEqual(self.run_once()["dropped"], 1)
        self.keep(customer=b"not a wave", operator=pcm(1.0))
        self.assertEqual(self.run_once()["dropped"], 1)
        self.assertEqual(list(self.tmp.iterdir()), [])
        self.assertEqual(self.posts, [])

    def test_a_station_without_the_directory_says_nothing(self):
        shutil.rmtree(self.tmp)
        self.assertEqual(self.run_once(), {"sent": 0, "waiting": 0, "dropped": 0, "retry": 0})
        self.assertEqual(self.logs, [])

    def test_the_tracks_route_is_beside_the_recording_route(self):
        self.assertEqual(recordings.tracks_url("https://app.leaddrivecrm.org/api/internal/asterisk/call-recording"),
                         "https://app.leaddrivecrm.org/api/internal/asterisk/call-tracks")

    def test_send_part_names_the_part_and_carries_the_grant(self):
        seen: dict[str, object] = {}

        class Opener:
            def open(self, request, timeout):
                seen.update(url=request.full_url, auth=request.get_header("Authorization"),
                            grant=request.get_header("X-recording-grant"), body=request.data)

                class Response:
                    status = 200

                    def __enter__(self):
                        return self

                    def __exit__(self, *args):
                        return False

                return Response()

        recordings.send_part("https://crm.test/api/internal/asterisk/call-tracks", "tok", GRANT, 3, b"ab", True, True,
                             opener=Opener())
        self.assertEqual(seen, {"url": "https://crm.test/api/internal/asterisk/call-tracks?part=3&last=1&truncated=1",
                                "auth": "Bearer tok", "grant": GRANT, "body": b"ab"})


ASTERISK_STUB = """#!/usr/bin/env bash
command="$2"
printf '%s\\n' "$command" >> "$STUB_LOG"
case "$command" in
  # The real Asterisk goes on writing after the line the installer looks for; the
  # pause makes a reader that stops at its match certain to have closed the pipe.
  "core show channels count")
    printf '0 active channels\\n%s active calls\\n' "${STUB_CALLS:-0}"; sleep 0.2; printf '7 calls processed\\n' ;;
  "dialplan reload") [ "${STUB_RELOAD_FAILS:-}" = 1 ] && exit 1; echo "Dialplan reloaded." ;;
  "dialplan show fanum-phone-tracks")
    grep -Fqx '#include "fanum-phone-tracks.conf"' "$STUB_ROOT_CONF" && [ -f "$STUB_TRACKS_CONF" ] && cat "$STUB_TRACKS_CONF"
    sleep 0.2; printf -- '-= 1 extension (5 priorities) in 1 context. =-\\n' ;;
  "dialplan show fanum-outbound")
    [ "${STUB_HIDE_GOSUB:-}" = 1 ] || cat "$STUB_FANUM_CONF"
    sleep 0.2; printf -- '-= 1 extension (9 priorities) in 1 context. =-\\n' ;;
esac
exit 0
"""


@unittest.skipUnless(shutil.which("bash"), "bash is required")
class InstallerTests(unittest.TestCase):
    """The installer against a sandbox copy of its fixed paths and a stand-in Asterisk."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.etc = self.tmp / "etc" / "asterisk"
        self.etc.mkdir(parents=True)
        self.fanum = self.etc / "extensions_fanum.conf"
        self.fanum.write_text(LIVE_DIALPLAN)
        self.fanum.chmod(0o640)
        self.root_conf = self.etc / "extensions.conf"
        self.root_conf.write_text('[general]\n#include "extensions_fanum.conf"\n')
        self.lib = self.tmp / "lib"
        self.lib.mkdir()
        self.uploader = self.lib / "fanum-call-recordings.py"
        self.uploader.write_text("#!/usr/bin/env python3\nprint('old uploader')\n")
        self.uploader.chmod(0o755)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        (self.bin / "asterisk").write_text(ASTERISK_STUB)
        (self.bin / "systemctl").write_text('#!/usr/bin/env bash\nprintf "systemctl %s\\n" "$*" >> "$STUB_LOG"\n')
        for stub in self.bin.iterdir():
            stub.chmod(0o755)
        self.package = self.tmp / "package"
        self.package.mkdir()
        for name in ("fanum-phone-tracks-agi.py", "fanum-phone-tracks.conf", "fanum-call-recordings.py"):
            shutil.copy2(ROOT / name, self.package / name)
        self.log = self.tmp / "stub.log"
        self.user = subprocess.run(["id", "-un"], capture_output=True, text=True, check=True).stdout.strip()

    def script(self) -> Path:
        text = (ROOT / "fanum-phone-tracks-install").read_text()
        for old, new in (
                ("export PATH=/usr/sbin:/usr/bin:/sbin:/bin", f"export PATH={self.bin}:/usr/sbin:/usr/bin:/sbin:/bin"),
                ("readonly ROOT_ONLY=yes", "readonly ROOT_ONLY=no"),
                ("readonly AGI_LIVE=/usr/local/lib/fanum-voice/fanum-phone-tracks-agi.py",
                 f"readonly AGI_LIVE={self.lib}/fanum-phone-tracks-agi.py"),
                ("readonly UPLOADER_LIVE=/usr/local/lib/fanum-voice/fanum-call-recordings.py",
                 f"readonly UPLOADER_LIVE={self.uploader}"),
                ("readonly CONF_LIVE=/etc/asterisk/fanum-phone-tracks.conf",
                 f"readonly CONF_LIVE={self.etc}/fanum-phone-tracks.conf"),
                ("readonly EXTENSIONS_FANUM=/etc/asterisk/extensions_fanum.conf", f"readonly EXTENSIONS_FANUM={self.fanum}"),
                ("readonly EXTENSIONS_ROOT=/etc/asterisk/extensions.conf", f"readonly EXTENSIONS_ROOT={self.root_conf}"),
                ("readonly SPOOL=/var/spool/asterisk/fanum-phone-tracks", f"readonly SPOOL={self.tmp}/spool"),
                ("readonly DROPIN_DIR=/etc/systemd/system/fanum-call-recordings.service.d",
                 f"readonly DROPIN_DIR={self.tmp}/dropin"),
                ("readonly BACKUPS=/var/backups/fanum-phone-tracks", f"readonly BACKUPS={self.tmp}/backups"),
                ("readonly ASTERISK_USER=asterisk", f"readonly ASTERISK_USER={self.user}"),
                # The helper's own check reads the station's config; here it passes.
                ('python3 -I "$helper" --self-check', "true"),
                ('python3 -I "$AGI_LIVE" --self-check >/dev/null 2>&1', "true"),
                # Not root here: files keep this user.
                ("-o root -g root ", ""),
                ('-o "$ASTERISK_USER" -g "$ASTERISK_USER" ', "")):
            self.assertGreaterEqual(text.count(old), 1, old)
            text = text.replace(old, new)
        path = self.package / "fanum-phone-tracks-install"
        path.write_text(text)
        return path

    def run_installer(self, *arguments: str, **stub: str) -> subprocess.CompletedProcess:
        environment = {**os.environ, "STUB_LOG": str(self.log), "STUB_ROOT_CONF": str(self.root_conf),
                       "STUB_TRACKS_CONF": str(self.etc / "fanum-phone-tracks.conf"),
                       "STUB_FANUM_CONF": str(self.fanum), **stub}
        return subprocess.run(["bash", str(self.script()), *arguments], capture_output=True, text=True, timeout=60,
                              env=environment)

    def stub_log(self) -> list[str]:
        return self.log.read_text().splitlines() if self.log.exists() else []

    def test_installs_the_line_the_subroutine_the_helpers_and_the_uploaders_permission(self):
        result = self.run_installer()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("phone_tracks=installed", result.stdout)
        self.assertEqual(self.fanum.read_text(), agi.install_dialplan(LIVE_DIALPLAN))
        self.assertEqual(stat.S_IMODE(self.fanum.stat().st_mode), 0o640)
        self.assertEqual(self.root_conf.read_text().splitlines().count('#include "fanum-phone-tracks.conf"'), 1)
        self.assertEqual((self.etc / "fanum-phone-tracks.conf").read_text(), (ROOT / "fanum-phone-tracks.conf").read_text())
        self.assertEqual((self.lib / "fanum-phone-tracks-agi.py").read_bytes(), (ROOT / "fanum-phone-tracks-agi.py").read_bytes())
        self.assertEqual(self.uploader.read_bytes(), (ROOT / "fanum-call-recordings.py").read_bytes())
        self.assertEqual(stat.S_IMODE((self.tmp / "spool").stat().st_mode), 0o700)
        self.assertIn("ReadWritePaths=-" + str(self.tmp / "spool"), (self.tmp / "dropin" / "phone-tracks.conf").read_text())
        log = self.stub_log()
        self.assertIn("systemctl daemon-reload", log)
        self.assertLess(log.index("core show channels count"), log.index("dialplan reload"))
        backups = list((self.tmp / "backups").iterdir())
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / "extensions_fanum.conf").read_text(), LIVE_DIALPLAN)
        # A second run changes nothing.
        again = self.run_installer()
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertIn("already installed", again.stderr)
        self.assertEqual(self.fanum.read_text().count(agi.GOSUB_LINE), 1)

    def test_a_call_on_the_station_stops_it_before_anything_changes(self):
        result = self.run_installer(STUB_CALLS="2")
        self.assertEqual(result.returncode, 4)
        self.assertIn("2 call(s)", result.stderr)
        self.assertEqual(self.fanum.read_text(), LIVE_DIALPLAN)
        self.assertNotIn("dialplan reload", self.stub_log())
        self.assertFalse((self.tmp / "backups").exists())

    def test_a_dialplan_that_does_not_read_as_expected_is_left_as_it_is(self):
        self.fanum.write_text(LIVE_DIALPLAN.replace("[fanum-outbound]", "[fanum-outbound-v2]"))
        result = self.run_installer()
        self.assertEqual(result.returncode, 4)
        self.assertIn("does not read as expected", result.stderr)
        self.assertNotIn("dialplan reload", self.stub_log())

    def test_check_changes_nothing(self):
        result = self.run_installer("--check")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("phone_tracks=ready", result.stdout)
        self.assertEqual(self.fanum.read_text(), LIVE_DIALPLAN)
        self.assertFalse((self.etc / "fanum-phone-tracks.conf").exists())
        self.assertNotIn("dialplan reload", self.stub_log())

    def test_a_reloaded_dialplan_that_does_not_show_the_line_puts_everything_back(self):
        root_before, uploader_before = self.root_conf.read_text(), self.uploader.read_bytes()
        result = self.run_installer(STUB_HIDE_GOSUB="1")
        self.assertEqual(result.returncode, 5)
        self.assertIn("previous files are back", result.stderr)
        self.assertEqual(self.fanum.read_text(), LIVE_DIALPLAN)
        self.assertEqual(self.root_conf.read_text(), root_before)
        self.assertEqual(self.uploader.read_bytes(), uploader_before)
        self.assertFalse((self.etc / "fanum-phone-tracks.conf").exists())
        self.assertFalse((self.lib / "fanum-phone-tracks-agi.py").exists())
        self.assertFalse((self.tmp / "dropin" / "phone-tracks.conf").exists())
        self.assertEqual(self.stub_log().count("dialplan reload"), 2)

    def test_a_step_that_fails_midway_puts_everything_back_too(self):
        result = self.run_installer(STUB_RELOAD_FAILS="1")
        self.assertEqual(result.returncode, 5)
        self.assertEqual(self.fanum.read_text(), LIVE_DIALPLAN)
        self.assertFalse((self.etc / "fanum-phone-tracks.conf").exists())

    def test_remove_takes_the_line_out_and_keeps_what_still_has_to_go_out(self):
        self.assertEqual(self.run_installer().returncode, 0)
        (self.tmp / "spool" / f"{CALL}.grant").write_text(GRANT + "\n")
        result = self.run_installer("--remove")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("phone_tracks=removed", result.stdout)
        self.assertEqual(self.fanum.read_text(), LIVE_DIALPLAN)
        self.assertNotIn('#include "fanum-phone-tracks.conf"', self.root_conf.read_text())
        self.assertFalse((self.etc / "fanum-phone-tracks.conf").exists())
        self.assertFalse((self.lib / "fanum-phone-tracks-agi.py").exists())
        self.assertTrue((self.tmp / "spool" / f"{CALL}.grant").exists())
        self.assertTrue((self.tmp / "dropin" / "phone-tracks.conf").exists())


if __name__ == "__main__":
    unittest.main()
