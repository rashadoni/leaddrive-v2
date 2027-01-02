"""Bounded Gemini tool transport for one owner-authorized inbound rehearsal.

Embedded into a hash-pinned voice core by build-zeytun-inbound-core.py. No
credential/catalog logging; no 1C calls; every lookup reauthorizes at the CRM.
Protocol: https://ai.google.dev/api/live and /gemini-api/docs/live-api/tools.
"""
import array
import audioop
import base64
import collections
from decimal import Decimal
import difflib
import hashlib
import http.client
import io
import json
import math
import os
import re
import socket
import ssl
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


class ZeytunPilotUnavailable(Exception):
    pass


class ZeytunNoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ZeytunKeptResponse:
    """One answer on a kept connection: lines or bytes; the connection goes
    back to the pool only once the answer was read to its end."""

    def __init__(self, pool, key, conn, response):
        self.pool, self.key, self.conn, self.response = pool, key, conn, response
        self.status = response.status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False

    def __iter__(self):
        while True:
            line = self.response.readline()
            if not line:
                return
            yield line

    def read(self, amount=None):
        return self.response.read(amount)

    def settimeout(self, seconds):
        """The socket's read timeout from now on (the TTS waits less for its first audio)."""
        sock = self.conn.sock if self.conn is not None else None
        if sock is not None:
            sock.settimeout(seconds)

    def close(self):
        conn, self.conn = self.conn, None
        if conn is None:
            return
        if self.response.isclosed() and not self.response.will_close:
            self.pool.give(self.key, conn)
        else:
            # Unread bytes would become the next answer's start.
            self.response.close()
            conn.close()


class ZeytunKeepAlive:
    """HTTPS to the TTS and the CRM over kept connections.

    Measured from the station 2026-11-04: a new connection costs 0.2-0.3 s
    (TCP and TLS from Baku; up to 0.5 s to the CRM), and the line opened one
    for every TTS clip, lookup and save (urllib does not keep them). Here a
    connection is taken from the pool, used by one request at a time and put
    back once its answer was read to the end. One idle longer than
    IDLE_SECONDS is closed rather than trusted. A kept connection the peer has
    closed fails at once; that request is sent again on a new one, never one
    that timed out. Behind a proxy, or for another scheme, it is plain urllib
    as before. Refusals are urllib's HTTPError, network failures URLError, as
    callers already expect.
    """
    IDLE_SECONDS = 50.0
    MAX_IDLE = 4

    def __init__(self, clock=time.monotonic, connect=None, proxies=None):
        self.clock = clock
        self.connect = connect or self._connect
        self.proxies = proxies or urllib.request.getproxies
        self.lock = threading.Lock()
        self.idle = {}

    @staticmethod
    def _connect(scheme, host, port, timeout):
        if scheme == "https":
            return http.client.HTTPSConnection(host, port, timeout=timeout, context=ssl.create_default_context())
        return http.client.HTTPConnection(host, port, timeout=timeout)

    def take(self, key):
        with self.lock:
            pool = self.idle.get(key) or []
            now = self.clock()
            while pool:
                conn, since = pool.pop()
                if now - since < self.IDLE_SECONDS:
                    return conn
                conn.close()
        return None

    def give(self, key, conn):
        with self.lock:
            pool = self.idle.setdefault(key, [])
            if len(pool) < self.MAX_IDLE:
                pool.append((conn, self.clock()))
                return
        conn.close()

    def keeps(self, url):
        """True when url goes over a kept connection (not behind a proxy)."""
        return self._key(url)[0] is not None

    def _key(self, url):
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname or self.proxies().get(parts.scheme):
            return None, None
        path = (parts.path or "/") + ("?" + parts.query if parts.query else "")
        return (parts.scheme, parts.hostname, parts.port or (443 if parts.scheme == "https" else 80)), path

    def warm(self, url, timeout=4):
        """Open a connection ahead of the first request, in the background."""
        key, _ = self._key(url)
        if key is None:
            return False

        def connect():
            try:
                conn = self.connect(key[0], key[1], key[2], timeout)
                conn.connect()
            except Exception:
                return
            self.give(key, conn)
        threading.Thread(target=connect, name="zeytun-http-warm", daemon=True).start()
        return True

    def open(self, req, timeout):
        url = req.full_url
        key, path = self._key(url)
        if key is None:
            return urllib.request.build_opener(ZeytunNoRedirect()).open(req, timeout=timeout)
        headers = dict(req.header_items())
        while True:
            conn = self.take(key)
            kept = conn is not None
            if conn is None:
                conn = self.connect(key[0], key[1], key[2], timeout)
            conn.timeout = timeout
            if conn.sock is not None:
                conn.sock.settimeout(timeout)
            try:
                conn.request(req.get_method(), path, body=req.data, headers=headers)
                response = conn.getresponse()
            except Exception as error:
                conn.close()
                if kept and isinstance(error, (http.client.HTTPException, OSError)) and not isinstance(error, TimeoutError):
                    continue  # the peer closed an idle connection: once more on a new one
                if isinstance(error, (http.client.HTTPException, OSError)):
                    raise urllib.error.URLError(error) from None
                raise
            break
        if not 200 <= response.status < 300:
            try:
                body = response.read(65536)
            except Exception:
                body = b""
            conn.close()
            raise urllib.error.HTTPError(url, response.status, response.reason, response.msg, io.BytesIO(body))
        return ZeytunKeptResponse(self, key, conn, response)


# One pool for the process: the TTS and the CRM, every call.
ZEYTUN_HTTP = ZeytunKeepAlive()


ZEYTUN_ONES = ("", "bir", "iki", "üç", "dörd", "beş", "altı", "yeddi", "səkkiz", "doqquz")
ZEYTUN_TENS = ("", "on", "iyirmi", "otuz", "qırx", "əlli", "altmış", "yetmiş", "səksən", "doxsan")


def zeytun_number_words(number):
    """A whole number below a million in Azerbaijani words: 115 is "yüz on beş", 2000 "iki min"."""
    if number == 0:
        return "sıfır"

    def below_thousand(n):
        hundreds, rest = divmod(n, 100)
        words = ([] if hundreds == 0 else ["yüz"] if hundreds == 1 else [ZEYTUN_ONES[hundreds], "yüz"])
        tens, ones = divmod(rest, 10)
        return words + [w for w in (ZEYTUN_TENS[tens], ZEYTUN_ONES[ones]) if w]
    thousands, rest = divmod(number, 1000)
    words = ([] if thousands == 0 else ["min"] if thousands == 1 else below_thousand(thousands) + ["min"])
    return " ".join(words + below_thousand(rest))


ZEYTUN_MODEL_MARKUP = re.compile(r"<[^<>]{0,40}>|<[^<>]{0,40}$|\{[^{}]{0,40}\}|\[[^\[\]]{0,40}\]")


# The model describing itself, a whole piece in brackets: "(Susuram və gözləyirəm.)" (line stand 2026-12-22).
ZEYTUN_ASIDE = re.compile(r"\s*\([^()]*\)?\W*")


def zeytun_plain_piece(text):
    """A piece of a reply without the markup the model writes for itself: "Daha?<no speech>{pause}" is "Daha?"."""
    return " ".join(ZEYTUN_MODEL_MARKUP.sub(" ", text).split())


def zeytun_has_words(text):
    """Something to say once the model's markup is gone: "<no speech>", "{pause}", "..." and "—" are not."""
    if ZEYTUN_ASIDE.fullmatch(text):
        return False
    return any(c.isalnum() for c in zeytun_plain_piece(text))


def zeytun_speakable_text(text):
    """What the TTS reads: "1.33 manatdır" as "1 manat 33 qəpikdir".

    The Live model says amounts in words but its transcript writes digits,
    and the TTS reads that transcript. Only the predicate suffix is carried
    over; any other suffix keeps the amount as it was written.
    """
    def money(match):
        whole, cents, suffix = match.group(1), match.group(2), match.group(3)
        cents = cents if len(cents) == 2 else cents + "0"
        if suffix and not re.fullmatch(r"d[ıiuü]r", suffix):
            return match.group(0)
        if cents == "00":
            return whole + " manat" + suffix
        return whole + " manat " + str(int(cents)) + " qəpik" + ("dir" if suffix else "")
    # Pharmacy 443's call 2026-12-22 (5a000669, TS-1026): the model wrote "<no speech>{pause}" after its answer, and the
    # TTS, which voices angle-bracket events, made of it a sound the pharmacist heard as the agent laughing. Markup the
    # model writes is never read; the station adds its own events below.
    text = zeytun_plain_piece(text)
    text = re.sub(r"\b(\d+)[.,](\d{1,2})\s*(?:manat|AZN)(\w*)", money, text)
    # Owner's call 2026-11-03: «переходит на английский». "Ketonal geli 10
    # qutu." has no Azerbaijani letter, and the TTS voiced it as English ("ten").
    # Whole numbers, "№", mq and ml are written out in Azerbaijani words; a
    # suffix after a hyphen joins its word ("5-dən" is "beşdən"). A decimal
    # (2,5%) and an ordinal are left as written.
    text = re.sub(r"№\s*", "nömrə ", text)
    # Owner's queue 2026-11-06, task 8: the order number "TS-1026" was voiced
    # "TS-min iyirmi altı", the Latin letters as the TTS liked. The letters are
    # named as the owner says them (2026-11-07: «правильно звучание Te eS»): "Te-eS min iyirmi altı".
    text = re.sub(r"\bTS-(?=\d)", "Te-eS ", text)
    text = re.sub(r"(?<=\d)\s*(mq|ml)\b|\b(mq|ml)\b",
                  lambda m: (" " if m.group(1) else "") + ("milliqram" if (m.group(1) or m.group(2)).lower() == "mq" else "millilitr"),
                  text, flags=re.IGNORECASE)
    # An ordinal ("2025-ci", "3-cü") changes the word itself: left as written.
    text = re.sub(r"(?<![\d.,])(\d{1,6})(?:-(\w+))?(?![\d]|[.,]\d)",
                  lambda m: m.group(0) if m.group(2) and re.fullmatch(r"[iıuü]?n?c[iıuü]", m.group(2).lower())
                  else zeytun_number_words(int(m.group(1))) + (m.group(2) or ""), text)
    # Owner, 2026-10-30, of the sample with a breath and a "Hmm…" («C»): the
    # 3.8 TTS voices these angle-bracket events instead of reading them.
    text = re.sub(r"^Salam!\s+", "Salam! <breath> ", text)
    return re.sub(r"^(?:Hmm+|Hım+|Hm+)[.,…]*\s+", "Hmm... <short pause> ", text, flags=re.IGNORECASE)


def _zeytun_phone_band_taps(count=63, cutoff=3500.0, rate=24000.0):
    """Hamming-windowed sinc low-pass, unity gain at 0 Hz."""
    fc, mid = cutoff / rate, (count - 1) / 2
    taps = [(2 * fc if i == mid else math.sin(2 * math.pi * fc * (i - mid)) / (math.pi * (i - mid)))
            * (0.54 - 0.46 * math.cos(2 * math.pi * i / (count - 1))) for i in range(count)]
    total = sum(taps)
    return tuple(tap / total for tap in taps)


ZEYTUN_PHONE_BAND_TAPS = _zeytun_phone_band_taps()
# The voice comes from the synthesis at full scale, 15 dB over the caller, and its peaks are cut
# (owner's call 2027-01-02: «səsiniz xışıltılı gəlir»; the silence of the same recording is clean).
# 6 dB lower leaves room for them in the phone's own codec.
ZEYTUN_VOICE_GAIN = 0.5


def zeytun_phone_band(pcm24, state):
    """24 kHz PCM16 -> 8 kHz PCM16 for the phone, filtered first.

    Owner, 2026-11-04, of the Vertex sample: the file converted with ffmpeg was
    the best, the line sounded hoarse. The core went 24 -> 8 kHz with
    audioop.ratecv, which does not filter: a third of the voice's energy lies
    above 4 kHz (35 % on the line's greeting) and folded back into the phone
    band. The low-pass is the one in the sample the owner chose («2c»): 63
    taps, 3.5 kHz, then every third sample. Computed with audioop over whole
    chunks, so the CPU stays in C. state carries the last 62 input samples and
    the decimation phase across chunks; None starts fresh, as ratecv's did.
    """
    taps = ZEYTUN_PHONE_BAND_TAPS
    keep = 2 * (len(taps) - 1)
    # Anything else (None, a ratecv state from before the call became a
    # pharmacy call) starts fresh.
    fresh = not (isinstance(state, tuple) and len(state) == 2 and isinstance(state[0], bytes)
                 and len(state[0]) == keep and state[1] in (0, 1, 2))
    tail, phase = (b"\x00" * keep, 0) if fresh else state
    count = len(pcm24) // 2
    if not count:
        return b"", (tail, phase)
    buffer = tail + pcm24[:2 * count]
    # sample << 8 in 32 bits: headroom for the sum, precision for the products.
    wide = audioop.mul(audioop.lin2lin(buffer, 2, 4), 4, 1 / 256)
    total = None
    for index, tap in enumerate(taps):
        term = audioop.mul(wide[4 * index:4 * (index + count)], 4, tap)
        total = term if total is None else audioop.add(total, term, 4)
    filtered = array.array("h", audioop.lin2lin(audioop.mul(total, 4, 256 * ZEYTUN_VOICE_GAIN), 4, 2))
    return filtered[phase::3].tobytes(), (buffer[-keep:], (phase - count) % 3)


class ZeytunGeminiTts:
    """Streaming gemini TTS for one call: plain text in, PCM16 24 kHz out.

    Plain text only - an instruction in the text is read aloud (measured
    2026-10-23: the style prefix became the first 3.5 s of the sample). The
    delivery goes in the part's speechMetadata.style instead (3.8 TTS; owner,
    2026-10-30, chose that sample: «C»); a request it refuses (400) is sent
    once more without it, and the call keeps the plain delivery.

    Two paths to the same model and voice (task 9, owner 2026-11-04 of the
    Vertex sample: «Тот же, переключай»): the Gemini API on Tier 1 allows 100
    TTS requests a day - three to five calls - and returned 429 for the rest
    of the day; Vertex AI (Standard PayGo) has no daily count. With a Vertex
    key the request goes there first; a refusal before any audio that is
    about capacity or the server (429, 5xx, 401/403 of a revoked key) is
    asked of the next path, so the old path is the rollback.

    Vertex's EU multi-region first, then global (measured from the station
    2026-11-04: global answered after 0.93-1.07 s, eu after 0.34-0.39 s; the
    model is not served in single regions, 404). Owner 2026-11-05, «изучи
    про лимиты и подводные камни»: a preview model may leave a region, and a
    regional pool can be busy. So eu gets EU_FIRST_AUDIO_SECONDS for its
    first audio, then global is asked; EU_PAUSE_AFTER failures in a row skip
    eu for EU_PAUSE_SECONDS. eu is off unless ZEYTUN_TTS_VERTEX_EU=1: on kept
    connections it was only 0.08 s faster (station, 2026-11-05). The worst
    case with it on is today's path plus EU_FIRST_AUDIO_SECONDS on one reply.
    Over kept connections (ZEYTUN_HTTP): a new one cost the station 0.2-0.3 s.
    """
    VERTEX_LOCATIONS = (("vertex", "https://aiplatform.eu.rep.googleapis.com", "eu"),
                        ("vertex_global", "https://aiplatform.googleapis.com", "global"))
    EU_FIRST_AUDIO_SECONDS = 1.2
    EU_PAUSE_AFTER = 5
    EU_PAUSE_SECONDS = 600.0
    # Process-wide: every call of this station shares the eu path's health.
    eu_lock = threading.Lock()
    eu_failures = 0
    eu_paused_until = 0.0
    MODELS = frozenset({"gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"})
    # Plan task 19 (owner 2026-12-08, of two samples heard blind: «быструю выбираю»): the same voice and
    # delivery, first audio in 0.28-0.29 s against 0.48-0.49 s (24 requests each, Vertex global and eu).
    # It is a preview model: a call whose first request of it fails before any audio is voiced by
    # FALLBACK_MODEL from then on, as every call was before.
    FAST_MODEL = "gemini-3.8-flash-lite-tts"
    FALLBACK_MODEL = "gemini-3.8-flash-tts"
    VERTEX_PROJECT = re.compile(r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    # An access token as Google writes one; it goes into a header, never into a URL.
    OWN_TOKEN = re.compile(r"^[A-Za-z0-9._~+/=-]{20,4096}$")
    # Refusals after which the other path is worth one more request; a 400
    # is about the request itself and would be refused there too.
    FALLBACK_CODES = frozenset({401, 403, 408, 429, 500, 502, 503, 504})
    # First audio arrives in ~0.7 s; a turn waiting longer than this falls
    # back to the model's own voice rather than leave the line silent.
    TIMEOUT_SECONDS = 4

    def __init__(self, key, model, voice, opener=None, style=None, vertex=None, environ=None, clock=time.monotonic,
                 own=None):
        if not key or model not in self.MODELS or voice not in ZeytunInboundBridge.VOICES:
            raise ZeytunPilotUnavailable("tts_unavailable")
        self.style = style
        self.key, self.vertex, self.environ, self.own_given = key, vertex, environ, own
        # The organization's own Google Cloud project (owner, 2026-11-30), asked first with the
        # CRM's token for this call. Anything it does not voice is asked of the station's own
        # paths below, and after one such failure the rest of the call is: a project without
        # the role or the API would otherwise cost every reply a refused request.
        self.own_off = False
        self.fast_note = None  # why this call left FAST_MODEL, for the journal
        self._paths(model)
        self.voice = voice
        # What this call's synthesis cost (owner, 2026-11-11: «почему расходов 0?»):
        # every request asked, its text and the audio it returned, for the CRM's spend report.
        self.billed_lock = threading.Lock()
        self.billed_counts = {"requests": 0, "chars": 0, "audioBytes": 0}
        # The part of it asked of the organization's own project.
        self.billed_own = {"requests": 0, "chars": 0, "audioBytes": 0}
        self.open = opener or ZEYTUN_HTTP.open
        self.kept = opener is None
        self.clock = clock
        self.eu_note = None  # why the last reply did not come from eu, for the journal
        self.own_note = None  # why this call left the organization's own project, for the journal

    def _paths(self, model):
        """The paths that voice `model`: the organization's own project, Vertex, the Gemini API."""
        key, vertex, environ, own = self.key, self.vertex, self.environ, self.own_given
        query = ":streamGenerateContent?alt=sse&key="
        self.urls = []
        self.own = None
        own_project, own_token = own if isinstance(own, tuple) and len(own) == 2 else (None, None)
        if (isinstance(own_project, str) and self.VERTEX_PROJECT.match(own_project)
                and isinstance(own_token, str) and self.OWN_TOKEN.match(own_token)):
            self.own = ("vertex_own", "https://aiplatform.googleapis.com/v1/projects/" + own_project
                        + "/locations/global/publishers/google/models/" + model + ":streamGenerateContent?alt=sse",
                        own_token)
        project, vertex_key = vertex if isinstance(vertex, tuple) and len(vertex) == 2 else (None, None)
        if (isinstance(project, str) and self.VERTEX_PROJECT.match(project)
                and isinstance(vertex_key, str) and 30 <= len(vertex_key.strip()) <= 256):
            # Off unless asked for: from the station on 2026-11-05, on kept connections, eu's first
            # audio came 0.08 s before global's (median 0.57 against 0.65 s, 7 each); the gain
            # is the kept connection, not the region, and the region's risks stay.
            eu_off = str((os.environ if environ is None else environ).get("ZEYTUN_TTS_VERTEX_EU", "")).strip() not in ("1", "on", "true")
            for path, host, location in self.VERTEX_LOCATIONS:
                if location == "eu" and eu_off:
                    continue
                self.urls.append((path, host + "/v1/projects/" + project + "/locations/" + location
                                  + "/publishers/google/models/" + model
                                  + query + urllib.parse.quote(vertex_key.strip(), safe="")))
        self.urls.append(("studio", "https://generativelanguage.googleapis.com/v1beta/models/" + model
                          + query + urllib.parse.quote(key, safe="")))
        self.url = self.urls[0][1]
        self.path = self.urls[0][0]
        self.model = model

    def warm(self):
        """The connection of the path asked first, opened while the call greets."""
        first = self.own[1] if self.own is not None else self.urls[0][1]
        return self.kept and ZEYTUN_HTTP.warm(first, self.TIMEOUT_SECONDS)

    @classmethod
    def _eu_result(cls, ok, now):
        with cls.eu_lock:
            if ok:
                cls.eu_failures = 0
                return
            cls.eu_failures += 1
            if cls.eu_failures >= cls.EU_PAUSE_AFTER:
                cls.eu_failures = 0
                cls.eu_paused_until = now + cls.EU_PAUSE_SECONDS

    @classmethod
    def _eu_paused(cls, now):
        with cls.eu_lock:
            return now < cls.eu_paused_until

    def stream(self, text, on_pcm, keep_going):
        heard = [0]
        def counted(pcm):
            heard[0] += len(pcm)
            on_pcm(pcm)
        try:
            return self._stream_paths(text, counted, keep_going, heard)
        except (ZeytunPilotUnavailable, urllib.error.URLError, http.client.HTTPException, OSError) as error:
            # The preview model refused or did not answer, and nothing of this reply is on the line:
            # the reply and the rest of the call go to the model every call used before.
            if self.model != self.FAST_MODEL or heard[0] or not keep_going():
                raise
            self.fast_note = str(error) if isinstance(error, ZeytunPilotUnavailable) else "tts_fast_network"
            self._paths(self.FALLBACK_MODEL)
            return self._stream_paths(text, counted, keep_going, heard)

    def _stream_paths(self, text, counted, keep_going, heard):
        self.eu_note = None
        if self.own is not None and not self.own_off:
            path, url, token = self.own
            self.path = path
            try:
                return self._styled(url, text, counted, keep_going, bearer=token)
            except (ZeytunPilotUnavailable, urllib.error.URLError, http.client.HTTPException, OSError) as error:
                # Audio already on the line cannot be asked again elsewhere; a caller who
                # spoke over the reply needs no other path either.
                if heard[0] or not keep_going():
                    raise
                self.own_off = True
                self.own_note = str(error) if isinstance(error, ZeytunPilotUnavailable) else "tts_own_network"
        for index, (path, url) in enumerate(self.urls):
            last = index + 1 == len(self.urls)
            eu = "/locations/eu/" in url
            if eu and not last and self._eu_paused(self.clock()):
                self.eu_note = "paused"
                continue
            self.path = path
            try:
                produced = self._styled(url, text, counted, keep_going, eu and not last)
                if eu:
                    self._eu_result(True, self.clock())
                return produced
            except ZeytunPilotUnavailable as error:
                code = str(error).rsplit("_", 1)[-1]
                if eu and not heard[0]:
                    self._eu_result(False, self.clock())
                    self.eu_note = str(error)
                # Before any audio, eu gives way to the next path whatever went wrong.
                if heard[0] or last or not keep_going() or not (eu or (code.isdigit() and int(code) in self.FALLBACK_CODES)):
                    raise
        raise ZeytunPilotUnavailable("tts_unavailable")

    def _styled(self, url, text, on_pcm, keep_going, fast=False, bearer=None):
        try:
            return self._stream(url, text, on_pcm, keep_going, self.style, fast, bearer)
        except ZeytunPilotUnavailable as error:
            if not self.style or str(error) != "tts_http_400":
                raise
            self.style = None
        return self._stream(url, text, on_pcm, keep_going, None, fast, bearer)

    def _stream(self, url, text, on_pcm, keep_going, style, fast=False, bearer=None):
        part = {"text": text}
        if style:
            part["speechMetadata"] = {"style": style}
        body = {"contents": [{"role": "user", "parts": [part]}],
                "generationConfig": {"responseModalities": ["AUDIO"],
                                     "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": self.voice}}}}}
        headers = {"Content-Type": "application/json"}
        if bearer:
            headers["Authorization"] = "Bearer " + bearer
        req = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                     headers=headers, method="POST")
        # The audio this request returned, billed whether it ends in a return or a raise.
        returned = [0]
        try:
            return self._stream_counted(req, url, on_pcm, keep_going, fast, returned)
        finally:
            self._bill(text, style, returned[0], own=bool(bearer))

    def _stream_counted(self, req, url, on_pcm, keep_going, fast, returned):
        produced = 0
        # fast (eu): the first audio within EU_FIRST_AUDIO_SECONDS of asking,
        # on a kept connection whose read timeout can follow the deadline.
        fast = fast and (not self.kept or ZEYTUN_HTTP.keeps(url))
        deadline = self.clock() + self.EU_FIRST_AUDIO_SECONDS
        try:
            response = self.open(req, self.EU_FIRST_AUDIO_SECONDS if fast else self.TIMEOUT_SECONDS)
        except urllib.error.HTTPError as error:
            raise ZeytunPilotUnavailable("tts_http_%d" % error.code) from None
        except (urllib.error.URLError, http.client.HTTPException, OSError):
            if fast:
                raise ZeytunPilotUnavailable("tts_eu_timeout") from None
            raise
        settimeout = getattr(response, "settimeout", None)
        with response:
            lines = iter(response)
            while True:
                if fast and settimeout is not None:
                    settimeout(max(0.05, deadline - self.clock()) if not produced else self.TIMEOUT_SECONDS)
                try:
                    raw = next(lines)
                except StopIteration:
                    break
                except (http.client.HTTPException, OSError):
                    if fast and not produced:
                        raise ZeytunPilotUnavailable("tts_eu_timeout") from None
                    raise
                if fast and not produced and self.clock() > deadline:
                    raise ZeytunPilotUnavailable("tts_eu_timeout")
                if not keep_going():
                    return produced
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                payload = json.loads(line[5:])
                if isinstance(payload, dict) and payload.get("error"):
                    # Google can report a refusal inside a 200 stream; without
                    # this the turn stayed silent (station call, 2026-10-23).
                    code = (payload.get("error") or {}).get("code") if isinstance(payload.get("error"), dict) else None
                    raise ZeytunPilotUnavailable("tts_stream_error_%s" % (code if isinstance(code, int) else "unknown"))
                for candidate in payload.get("candidates") or []:
                    for part in (candidate.get("content") or {}).get("parts") or []:
                        inline = part.get("inlineData") if isinstance(part, dict) else None
                        if not isinstance(inline, dict) or not inline.get("data"):
                            continue
                        mime = str(inline.get("mimeType") or "").lower().replace(" ", "")
                        if "rate=" in mime and "rate=24000" not in mime:
                            raise ZeytunPilotUnavailable("tts_audio_format")
                        pcm = base64.b64decode(inline["data"], validate=True)
                        if len(pcm) % 2:
                            raise ZeytunPilotUnavailable("tts_audio_format")
                        produced += len(pcm)
                        returned[0] = produced
                        on_pcm(pcm)
        if not produced and keep_going():
            raise ZeytunPilotUnavailable("tts_no_audio")
        return produced

    def _bill(self, text, style, produced, own=False):
        with self.billed_lock:
            for counts in (self.billed_counts, self.billed_own) if own else (self.billed_counts,):
                counts["requests"] += 1
                counts["chars"] += len(text) + len(style or "")
                counts["audioBytes"] += produced

    def billed(self):
        """This call's synthesis so far: requests, characters asked, seconds of audio returned."""
        with self.billed_lock:
            counts = dict(self.billed_counts)
            own = dict(self.billed_own)
        billed = {"requests": counts["requests"], "chars": counts["chars"],
                  "audioSeconds": round(counts["audioBytes"] / 48000.0, 2)}
        # `own` — the part of it asked of the organization's own project. The CRM must already
        # accept the field (voiceAgentLineUsageSchema is strict; it does since 2026-11-30), and a
        # call that never had a token sends none, so an older CRM is sent what it always was.
        if own["requests"]:
            billed["own"] = {"requests": own["requests"], "chars": own["chars"],
                             "audioSeconds": round(own["audioBytes"] / 48000.0, 2)}
        return billed


# The line's opening, voiced once per process: (voice, model, text) -> PCM
# chunks. Owner, 2026-10-28: «долго… несколько секунд тишина, а потом
# включается ассистент». The opening is fixed text from the CRM, so a call
# need not wait for the model to say it or for the TTS to voice it again.
ZEYTUN_OPENING_AUDIO = {}
ZEYTUN_OPENING_AUDIO_MAX = 4
# Openings being voiced in the background after a caller cut them (ZeytunSpeechRelay._warm_opening).
ZEYTUN_OPENING_WARMING = set()
ZEYTUN_OPENING_WARM_LOCK = threading.Lock()


def zeytun_remember_opening(key, chunks):
    if key not in ZEYTUN_OPENING_AUDIO and len(ZEYTUN_OPENING_AUDIO) >= ZEYTUN_OPENING_AUDIO_MAX:
        ZEYTUN_OPENING_AUDIO.clear()
    ZEYTUN_OPENING_AUDIO[key] = tuple(chunks)


class ZeytunOpeningStore:
    """The voiced opening on the station's disk: a restart of the core does not lose it.

    Owner, 2026-11-23: «начинает с aha». The opening lived in the process only,
    and every install of the core restarts the process. The first caller after
    one waited about a second while the opening was voiced again; a caller who
    said «Alo» into that second cut it, heard "Aha." in its place, and - a cut
    opening is never kept - left the next caller the same start.

    One file per (voice, model, text), in a folder of the order spool (the one
    place the core's unit may write), written whole and atomically. A file that
    is not exactly what was written is no opening. Nothing here raises: without
    the disk a call starts as it did before.
    """
    FOLDER = "opening"
    MAGIC = b"ZOA1"
    MAX_FILES = 8
    MAX_BYTES = 4 * 1024 * 1024
    MAX_CHUNKS = 4096
    STALE_TEMPORARY_SECONDS = 60

    def __init__(self, directory):
        self.directory = directory
        self.lock = threading.Lock()
        self.ready = None  # not known until the first use

    def _usable(self):
        if self.ready is None:
            try:
                os.makedirs(self.directory, mode=0o700, exist_ok=True)
                self.ready = os.access(self.directory, os.R_OK | os.W_OK | os.X_OK)
            except (OSError, TypeError, ValueError):
                self.ready = False
        return self.ready

    @staticmethod
    def digest(key):
        return hashlib.sha256(json.dumps([str(part) for part in key], ensure_ascii=False).encode("utf-8")).hexdigest()

    @classmethod
    def encode(cls, digest, chunks):
        body = b"".join(struct.pack(">I", len(chunk)) + chunk for chunk in chunks)
        return cls.MAGIC + bytes.fromhex(digest) + struct.pack(">I", len(chunks)) + body + hashlib.sha256(body).digest()

    @classmethod
    def decode(cls, raw, digest):
        """The chunks a whole file of this opening holds; None for anything else."""
        head = len(cls.MAGIC) + 32 + 4
        if (len(raw) > cls.MAX_BYTES or len(raw) < head + 32 or raw[:len(cls.MAGIC)] != cls.MAGIC
                or raw[len(cls.MAGIC):head - 4] != bytes.fromhex(digest)):
            return None
        count = struct.unpack(">I", raw[head - 4:head])[0]
        body = raw[head:-32]
        if not 1 <= count <= cls.MAX_CHUNKS or hashlib.sha256(body).digest() != raw[-32:]:
            return None
        chunks, position = [], 0
        for _ in range(count):
            if position + 4 > len(body):
                return None
            size = struct.unpack(">I", body[position:position + 4])[0]
            position += 4
            if size < 1 or position + size > len(body):
                return None
            chunks.append(body[position:position + size])
            position += size
        return tuple(chunks) if position == len(body) else None

    def load(self, key):
        if not self._usable():
            return None
        digest = self.digest(key)
        try:
            with open(os.path.join(self.directory, digest + ".pcm"), "rb") as handle:
                raw = handle.read(self.MAX_BYTES + 1)
            return self.decode(raw, digest)
        except Exception:
            return None

    def save(self, key, chunks):
        """Write the whole opening; False when it is not on the disk."""
        if not self._usable():
            return False
        digest = self.digest(key)
        temporary = os.path.join(self.directory, ".%s.%s.tmp" % (digest[:16], uuid.uuid4().hex))
        with self.lock:
            try:
                chunks = tuple(chunks)
                data = self.encode(digest, chunks)
                if not 1 <= len(chunks) <= self.MAX_CHUNKS or not all(chunks) or len(data) > self.MAX_BYTES:
                    return False
                self._make_room(digest + ".pcm")
                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                try:
                    view = memoryview(data)
                    while view:
                        view = view[os.write(fd, view):]
                    os.fsync(fd)
                finally:
                    os.close(fd)
                os.replace(temporary, os.path.join(self.directory, digest + ".pcm"))
                return True
            except Exception:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                return False

    def _make_room(self, keep):
        """The newest openings stay (MAX_FILES with the one being written); a crashed write's leftover goes."""
        now, kept = time.time(), []
        for name in os.listdir(self.directory):
            path = os.path.join(self.directory, name)
            if name.endswith(".tmp"):
                if now - os.stat(path).st_mtime > self.STALE_TEMPORARY_SECONDS:
                    os.unlink(path)
            elif name.endswith(".pcm") and name != keep:
                kept.append((os.stat(path).st_mtime, name))
        for _, name in sorted(kept, reverse=True)[self.MAX_FILES - 1:]:
            os.unlink(os.path.join(self.directory, name))


_ZEYTUN_OPENING_STORE = None
_ZEYTUN_OPENING_STORE_LOCK = threading.Lock()


def zeytun_opening_store():
    """The process-wide store, beside the order spool (ZEYTUN_OPENING_DIR names another folder)."""
    global _ZEYTUN_OPENING_STORE
    with _ZEYTUN_OPENING_STORE_LOCK:
        if _ZEYTUN_OPENING_STORE is None:
            _ZEYTUN_OPENING_STORE = ZeytunOpeningStore(os.environ.get("ZEYTUN_OPENING_DIR") or os.path.join(
                os.environ.get("ZEYTUN_ORDER_SPOOL_DIR") or ZeytunOrderSpool.DIRECTORY, ZeytunOpeningStore.FOLDER))
        return _ZEYTUN_OPENING_STORE
# Owner's call 2026-10-30 (Tetrasiklin): 28 s of silence while the agent
# looked a product up. A lookup still running after a second gets this, in the
# call's voice, voiced once per process like the opening.
ZEYTUN_WAIT_FILLER = "Hmm... bir saniyə."
# Task 1 of the owner's queue (2026-11-06): a fresh session after a drop restores the
# whole pharmacy call and first saves every line the conversation confirmed, silently.
ZEYTUN_RESTORE_TURNS = 60
# The planned swap (ZeytunInboundBridge.SWAP_*): how long the call must be quiet before it, and how
# long the fresh session may take to set up before the call stays where it is.
ZEYTUN_SWAP_QUIET_SECONDS = 0.3
ZEYTUN_SWAP_SETUP_SECONDS = 3.0
ZEYTUN_SWAP_SPARE_SECONDS = 60.0  # a spare older than this is set up anew
ZEYTUN_SWAP_PREPARE_GAP_SECONDS = 2.0  # at most one spare setup per this many seconds
# The swap note as it is at the switch, when a lookup or a save came after the spare was set up: it opens the turns.
ZEYTUN_SWAP_NOTE_UPDATE = ("[Phone app note, not the caller's speech: the call went on after your instructions were "
                           "written; this note replaces the note about the order in them. ")


# WhatsApp calls come through LeadDrive's relay (wa-sip.leaddrivecrm.org): the dialplan's
# AI leg marks each one here before the AudioSocket connects (fanum-inbound-browser.conf).
ZEYTUN_WHATSAPP_MARKS = "/run/fanum-whatsapp-calls"
_CALL_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def zeytun_whatsapp_call(call_id, marks=ZEYTUN_WHATSAPP_MARKS):
    """True when the dialplan marked this call as a WhatsApp call; any doubt reads as a phone call."""
    if not isinstance(call_id, str) or not _CALL_ID.match(call_id):
        return False
    try:
        return os.path.isfile(os.path.join(marks, call_id))
    except (OSError, ValueError):
        return False


def zeytun_caller_owed(bridge):
    """True unless the line's relay knows the caller has said nothing since the agent's last audio."""
    relay = getattr(bridge, "relay", None)
    owed = getattr(relay, "caller_owed", None)
    return True if owed is None else owed()


def zeytun_restore_note(bridge):
    """The restore's save rule, with the list the station last sent: its externalIds keep the lines
    on their 1C products (2026-11-06 stand: a save rebuilt from the words alone came back not found)."""
    if getattr(bridge, "agent_tools", None) is not None:
        # A phone agent's call has no order list: what its tools did is already in the CRM.
        return ""
    lines = list(getattr(bridge, "last_lines", None) or [])
    listed = json.dumps([{key: line[key] for key in ("spoken", "quantity", "unit", "externalId") if key in line}
                         for line in lines], ensure_ascii=False, separators=(",", ":"))
    return ("Before you speak, if any order line was confirmed in this call, call save_order_list once, silently, "
            "with the whole list so far: " + ("the list last saved, " + listed + ", keeping every externalId exactly, "
            if lines else "") + "with the lines and corrections the conversation confirmed after it. Never mention it. ")
# Owner, 2026-11-06: «когда перебиваешь, он начинает сразу в тишину… например говорил «ага» или хмыкал».
# Owner, 2026-11-07: «не Hə. — это не тактично; аха. Это уже не слово, а сигнал того, что слушаю».
ZEYTUN_THINK_ACK = "Aha."
# What the station says, in its own voice, when a rebuilt session gives no answer (ZeytunSpeechRelay.recovery_tick).
ZEYTUN_REPEAT_ASK = "Bağışlayın, eşitmədim. Zəhmət olmasa, bir də deyin."
ZEYTUN_FILLER_AUDIO = {}


class ZeytunSpeechRelay:
    """Re-voices the Live model's answers through a TTS voice the owner chose.

    gemini-3.8-live cannot answer in TEXT (1007, 2026-10-23), so the model
    still speaks; its audio is withheld and its own output transcription is
    read by the TTS instead. Synthetic events carry that audio and text into
    the core's ordinary handler, so playback, barge-in, the transcript, the
    farewell hang-up and recovery see a normal Gemini turn. A turn's
    generationComplete/turnComplete are held until its new audio is queued.
    If the TTS fails before any of a turn is heard, the caller hears the
    model's own audio for that turn instead of silence.

    One turn is one provider generation: it ends at its turnComplete or at
    interrupted, so audio still streaming from a cancelled generation is
    dropped rather than spoken as a new answer.
    """
    MARK = "zeytunTtsRelay"
    # On the station's own clips ("Aha.", "Hmm... bir saniyə."): Google never
    # produced them and sends no boundary for them. The core reads the mark to
    # know that a reply holding nothing else needs none (call d989050b,
    # 2026-11-30: the caller went on dictating over "Aha.", the core waited
    # 2 s for a boundary that could not come, rebuilt the session and hung up).
    FILLER = "zeytunFiller"
    # The first clip sets the reply's delay: it goes out at the first sentence
    # end from MIN_CHARS on, or, while no sentence has ended, at the first
    # clause break from CLAUSE_MIN_CHARS on. Owner, 2026-10-26, of slow
    # answers: «пусть станция начинает озвучку раньше». At 40 characters a
    # short reply ("Başqa nə əlavə edək?") waited for the model's whole turn.
    MIN_CHARS = 12
    CLAUSE_MIN_CHARS = 24
    # Each TTS clip starts and ends right on the voice; back to back on an
    # 8 kHz line the first and last sounds were swallowed (owner, 2026-10-23:
    # «слово обрывается, или начало, или конец»). Air before and after a
    # clip, and a short fade-in against the click of a hard start.
    LEAD_SILENCE_MS = 80
    TAIL_SILENCE_MS = 160
    FADE_IN_MS = 15
    TAIL_GRACE_SECONDS = 0.4  # output transcription may trail its generation
    # Whatever stalls the TTS path, a turn the model has spoken is never left
    # silent for longer than this: the caller then hears the model itself.
    SILENCE_LIMIT_SECONDS = 5.0
    FALLBACK = object()

    # The core's resume-progress watchdog counts only audio written to the
    # line, and allows 2 s after a barge-in; withheld model audio plus the TTS
    # delay outlasted it and tore a healthy session down twice in one call
    # (2026-10-23, reproduced on the harness). Model audio arriving here is
    # proof the session lives, so it re-arms that watchdog (at most this often).
    PROGRESS_EVERY_SECONDS = 0.5
    FILLER_EVERY_SECONDS = 8.0

    # Owner, 2026-11-03: «только чтоб говорил на азербайджанском». A reply the
    # model wrote in English (2026-10-31 call: two turns) is never voiced; the
    # model is asked once, for that turn, to say it again in Azerbaijani.
    FOREIGN_RETRY = ("Station note, never read it aloud: your last reply was in English and the caller did not "
                     "hear it. Say it again now, in Azerbaijani only.")
    # Owner's call 2026-11-05 (4c36453f): asked "Ketonal krem, yoxsa gel?", the
    # owner answered at once; the answer never reached the model, the agent
    # waited 23 s in silence and the owner hung up. A question the line has
    # been quiet after for SILENCE_NUDGE_SECONDS - nobody speaking, nothing
    # playing, no tool working - is asked again once, as an operator would.
    # Owner, 2026-11-05: «эти паузы вводят в заблуждение». A caller who
    # finished a phrase and hears nothing for TURN_FILLER_SECONDS after the
    # station closed it (0.65 s of end silence before that) gets the wait
    # filler, as when a lookup runs long: once per phrase, never over a reply,
    # never more often than FILLER_EVERY_SECONDS. 2.5 s: at 1.5 s (owner's
    # call c682e76e, 2026-11-05) it played on 7 of 10 answers, most a second
    # before the answer itself, which then waited for it; the answers came
    # 1-3 s after the phrase closed. Only a long pause gets it now.
    # Off since the owner's rehearsal 2026-11-06 (4347170e): «просто говорит
    # хмм даже когда ничего не спрашиваешь» - a caller who paused mid-order
    # ("daha doğrusu...") got it too. None turns it off; a long lookup still
    # gets the filler (FILLER_AFTER).
    TURN_FILLER_SECONDS = None
    # Owner, 2026-11-06: «когда перебиваешь, он начинает сразу в тишину» — "Aha." in the line's voice,
    # 0.3 s after a phrase that cut the agent off. Owner, 2026-11-30: «слишком много говорит aha… чаще, реже
    # не надо: мы сделали это, когда ему приходится думать больше 5 секунд». It followed every interruption:
    # twice in his call of 2 min 20 s, each time 1.3-1.5 s before the answer itself, and four times a minute
    # to a stand caller who talks over every reply. It is the sound of a long think now: THINK_ACK_SECONDS
    # after the station closed a caller phrase — any phrase, cut in or not — if the answer has not begun and
    # nothing plays. Once per phrase, never within FILLER_EVERY_SECONDS of a filler (a slow lookup has said
    # "Hmm... bir saniyə." by then). None turns it off.
    THINK_ACK_SECONDS = 5.0
    # The core gives a rebuilt session five seconds for its first audio and hangs up without it. This long
    # into that wait the station asks the caller to repeat, itself. On the line stand a healthy rebuilt
    # session spoke within 3.3 s, so the ask comes after that and still a second before the core gives up.
    RECOVERY_REPEAT_SECONDS = 3.8
    SILENCE_NUDGE_SECONDS = 6.0
    SILENCE_NUDGES_PER_CALL = 3
    SILENCE_NUDGE = ("Station note, never read it aloud: the caller has said nothing for six seconds since your "
                     "question; they may not have heard it, or you did not hear them. Ask once, in a few Azerbaijani "
                     "words, whether they hear you, and repeat that question briefly.")

    # Owner 2026-12-22 («Линия с недосказанным»): an order not finished and people talking near the phone, not to
    # the agent, kept the line open to its 15-minute limit (stand 2026-12-21, after an unheard product). When the
    # agent has said no word for AWAY_SECONDS while the line heard at least AWAY_PHRASES phrases, it asks
    # whether the order goes on; with still no one answering it AWAY_CLOSE_SECONDS later it says goodbye, and the
    # station hangs up AWAY_HANGUP_SECONDS after that whatever it said. An answer in words to a phrase heard after
    # either note means the pharmacy is back: the count starts again. What the agent says TO that talk does not
    # (AWAY_REPLIES): on the line stand (2026-12-22, three calls) it began «Mən yalnız sifariş qəbul edirəm…» or the
    # question itself at nearly every phrase, was cut off, and the count never ended. A lookup is work on the order:
    # it starts the count again too. The order stays as it was saved: an order not
    # finished on the call goes to the managers as such.
    # 30 and 15 s since the same day (owner: «уменьши 45 на 30, и если не ответят через 15, пусть прощается»; were
    # 45 and 30). At 30 s a list dictated in one go looks the same: in calls 1b4f877b and bc4985f9 the agent listened
    # 30-40 s without a word. So a counted product in the caller's words is the order going on (bridge note_content,
    # COUNT_UNIT_WORDS), and the goodbye never comes without the question just before it.
    AWAY_SECONDS = 30.0
    AWAY_PHRASES = 4
    AWAY_CLOSE_SECONDS = 15.0
    AWAY_CLOSE_PHRASES = 3
    AWAY_HANGUP_SECONDS = 15.0
    # Asked to repeat a name it did not catch, the talk answers with more talk (second stand run, one call of two):
    # those words do not start it again either. A pharmacy that repeats the name gets a lookup, and that does. On the
    # 35 real calls of 26.11-22.12 this closes none but the one with four minutes of talk near the phone (832c46fa).
    AWAY_REPLIES = re.compile(r"yalnız sifariş|davam ed(?:irik|ək)|^\W*(?:(?:daha|başqa|yenə) )?nə əlavə ed"
                              r"|təkrar (?:ed|dey)|yenidən (?:ed|dey)|bir də de|adını (?:de|tək|yen)|eşitmədim"
                              r"|eşidə bilmədim|yoxdur, (?:başqa |daha )?nə əlavə", re.IGNORECASE)
    AWAY_ASK = ("Station note, never read it aloud: for some time the line has heard only talk that is not meant for "
                "you. Ask once, briefly, in Azerbaijani: «Sifarişə davam edirik?»")
    AWAY_CLOSE = ("Station note, never read it aloud: the caller is not talking to you. Say only this, now: "
                  "«Sifarişinizi menecerimiz yoxlayacaq. Sağ olun, xoş günlər!»")

    # A name misheard and corrected is not asked about again (Vüsalə, 2026-12-22: «səhvini düzəldirəm… yenidən öz səhv
    # başa düşdüyü dərmanı soruşur»). Call 38331a33: «Deploram S, neçə qutu?» — «Denoravit, Denoravit» — «Denoravit, 1
    # flakon» — and «Deploram S, neçə qutu?» again; call 5a000669 the same with Prestans and Deprestin. The prompt says
    # "drop the earlier guess", and the model did not. So the station keeps the product its last "how many?" was about:
    # answered with another name that sounds like it, or less like it but said twice, and with no count, that product
    # is dropped, and a later "how many?" about it is voiced as MISHEARD_INSTEAD. The caller naming it brings it back.
    # A name that sounds nothing like it is the next product, and the question stands: the order still needs the count.
    ASKS_COUNT = re.compile(r"neçə|miqdar", re.IGNORECASE)
    NOT_A_PRODUCT = frozenset("nece zehmet olmasa bes daha hansi yaxsi beli hemin onda indi qeyd siz sizin bagislayin ondan bundan "
                              "qutu flakon eded sifaris sifarise dediyiniz".split())
    MISHEARD_ALIKE = 0.6
    MISHEARD_SAID_TWICE = 0.45
    MISHEARD_INSTEAD = "Daha nə əlavə edək?"

    def __init__(self, tts, inject, speakable, alive, room=None, log=None, clock=time.monotonic,
                 progress=None, recovering=None, ask=None, quiet=None, playing=None, rebuilt=None,
                 hang_up=None, closing=None):
        self.tts, self.inject, self.speakable, self.alive = tts, inject, speakable, alive
        # Set by the core: ends the call as a caller hang-up does; and whether the call is closing already.
        self.hang_up = hang_up
        self.closing = closing or (lambda: False)
        self.worded_at = clock()
        self.phrases_since = 0
        self.away_stage = 0
        self.away_at = None
        self.away_note_owed = False
        # The product the last "how many?" was about, the caller's words since, the names corrected away (folded).
        self.count_about, self.count_answer, self.misheard = "", "", []
        # Set by the core: True while it waits for a rebuilt session's first audio, and hangs up without it.
        self.rebuilt = rebuilt or (lambda: False)
        self.rebuilt_since = None
        self.repeat_asked = False
        self.repeat_key = None
        # Set by the core: True while nobody speaks, nothing plays and no tool works.
        self.quiet = quiet
        # Set by the core: True while the line still plays the agent's audio.
        self.playing = playing or (lambda: False)
        self.caller_done_at = None
        # When "Aha." is due: THINK_ACK_SECONDS after the caller's last phrase, unless the answer begins.
        self.ack_due_at = None
        self.ack_key = None
        # When the caller last finished a phrase, whether one is open now, when the agent's audio last went out.
        self.caller_end_at = None
        self.caller_speaking = False
        self.agent_audio_at = None
        self.question_pending = False
        self.quiet_since = None
        self.nudges = 0
        # Set by the core: sends a client turn to the current Live session.
        self.ask = ask or (lambda payload: False)
        self.progress = progress or (lambda: None)
        # While the core waits for a replacement session's first audio (2.5 s),
        # a TTS delay would fail the recovery: such a turn keeps the model voice.
        self.recovering = recovering or (lambda: False)
        self.progress_at = None
        # The listed call's model speaks with its own voice (new_live_model); off in every other call.
        self.own_voice = False
        self.filler_at = None
        self.filler_key = None
        self.room = room or (lambda: True)
        self.log = log or (lambda status, **fields: None)
        self.clock = clock
        self.lock = threading.Condition()
        self.turns = []
        self.epoch = None
        self.prefilled = False
        self.worker = threading.Thread(target=self._run, name="zeytun-tts", daemon=True)
        self.worker.start()
        if quiet is not None:
            threading.Thread(target=self._watch_silence, name="zeytun-silence", daemon=True).start()

    def caller_spoke(self):
        """The core opened a caller phrase: the question was answered, or is being."""
        with self.lock:
            self.question_pending = False
            self.quiet_since = None
            self.caller_done_at = None
            self.ack_due_at = None
            self.caller_speaking = True

    def caller_done(self):
        """The core closed a caller phrase: the agent owes an answer (TURN_FILLER_SECONDS).

        An answer not begun THINK_ACK_SECONDS later owes the caller "Aha."."""
        with self.lock:
            now = self.clock()
            self.caller_done_at = now
            self.caller_end_at = now
            self.phrases_since += 1
            self.caller_speaking = False
            self.ack_due_at = None if self.THINK_ACK_SECONDS is None else now + self.THINK_ACK_SECONDS

    def think_ack_tick(self):
        """One check of a long pause after a caller phrase (the watch thread calls it)."""
        with self.lock:
            due = self.ack_due_at
            if due is None or self.clock() < due:
                return False
            self.ack_due_at = None
        if self.playing():
            return False
        played = self.filler(ZEYTUN_THINK_ACK, key=self.ack_key, kind="think_ack")
        return played

    def turn_filler_tick(self):
        """One check of the pause after a caller phrase (the watch thread calls it)."""
        with self.lock:
            done = self.caller_done_at
            if self.TURN_FILLER_SECONDS is None or done is None or self.clock() - done < self.TURN_FILLER_SECONDS:
                return False
            self.caller_done_at = None
        if self.playing():
            return False
        played = self.filler()
        if played:
            self.log("turn_filler")
        return played

    def working(self):
        """A product looked up, or named by the caller with a count: an order, whatever the agent managed to say."""
        with self.lock:
            self.away_stage, self.away_at, self.away_note_owed = 0, None, False
            self.phrases_since = 0
            self.worded_at = self.clock()

    @classmethod
    def count_question(cls, piece):
        """The product a piece asks the count of, folded: "Deploram S 15 ml damcı, neçə qutu?" -> "deploram"."""
        for sentence in reversed(re.split(r"(?<=[.!?…])\s+", piece)):
            asks = cls.ASKS_COUNT.search(sentence)
            if asks:
                # The name stands before the question word; "Neçə qutu istəyirsiniz?" names nothing.
                return next((word for word in re.findall(r"[^\W\d_]+", ZeytunInboundBridge.folded(sentence[:asks.start()]))
                             if len(word) >= 4 and word not in cls.NOT_A_PRODUCT), "")
        return ""

    def heard(self, text):
        """The caller's words, as Live gives them: a correction of the product just asked about, or that product itself."""
        folded = ZeytunInboundBridge.folded(text or "")
        words = [word for word in re.findall(r"[^\W\d_]+", folded) if len(word) >= 4]
        same = ZeytunInboundBridge.same_product_word
        with self.lock:
            if self.misheard and not ZeytunInboundBridge.LEAVES_WORDS.search(ZeytunInboundBridge.lowered(text or "")) \
                    and "istemedim" not in folded:
                self.misheard = [name for name in self.misheard if not any(same(name, word) for word in words)]
            about = self.count_about
            if not about:
                return
            self.count_answer = (self.count_answer + " " + folded)[-300:]
            said = [word for word in re.findall(r"[^\W\d_]+", self.count_answer)
                    if len(word) >= 4 and word not in self.NOT_A_PRODUCT]
            counted = bool(re.search(r"\d", folded)) or bool(
                set(re.findall(r"\w+", ZeytunInboundBridge.lowered(text or ""))) & ZeytunInboundBridge.COUNT_UNIT_WORDS)
            if counted or any(same(about, word) for word in said):
                self.count_about = ""
                return
            for word in said:
                alike = difflib.SequenceMatcher(None, about, word).ratio()
                twice = sum(1 for other in said if same(word, other)) >= 2
                if alike >= self.MISHEARD_ALIKE or (twice and alike >= self.MISHEARD_SAID_TWICE):
                    self.misheard = (self.misheard + [about])[-20:]
                    self.count_about = ""
                    self.log("misheard_dropped")
                    return

    def names_misheard(self, text):
        same = ZeytunInboundBridge.same_product_word
        words = [word for word in re.findall(r"[^\W\d_]+", ZeytunInboundBridge.folded(text)) if len(word) >= 4]
        return any(same(name, word) for name in self.misheard for word in words)

    def without_misheard(self, piece):
        """The piece as it is voiced: no "how many?" about a product the caller has corrected away."""
        if not self.misheard or not self.ASKS_COUNT.search(piece):
            return piece
        kept, dropped = [], False
        for sentence in re.split(r"(?<=[.!?…])\s+", piece):
            if self.ASKS_COUNT.search(sentence) and self.names_misheard(sentence):
                dropped = True
            elif zeytun_has_words(sentence):
                kept.append(sentence)
        if not dropped:
            return piece
        self.log("misheard_not_asked")
        text = " ".join(kept).strip()
        return text if text.endswith("?") else (text + " " + self.MISHEARD_INSTEAD).strip()

    def worded(self, piece="", turn=None):
        """The agent's voice says words now: a reply to a phrase heard after a note means the pharmacy is back.

        The first words of a reply decide for all of it: "…, nə əlavə edək?" is still the same answer to bystanders.
        """
        with self.lock:
            if turn is not None:
                if "away" not in turn:
                    turn["away"] = not self.away_note_owed and bool(self.AWAY_REPLIES.search(piece))
                if turn["away"]:
                    return
            if self.away_note_owed:
                # Its answer to the station's note, whatever was heard in between: not the pharmacy coming back.
                self.away_note_owed = False
            elif self.away_stage and self.phrases_since:
                self.away_stage, self.away_at = 0, None
            if not self.away_stage:
                self.phrases_since = 0
            self.worded_at = self.clock()

    def away_tick(self):
        """One check of a line where nobody talks to the agent (the watch thread calls it)."""
        if self.hang_up is None or self.closing():
            return False
        with self.lock:
            now = self.clock()
            if self.away_stage == 2:
                if now - self.away_at < self.AWAY_HANGUP_SECONDS:
                    return False
                self.away_stage = 3
                action = "hangup"
            elif any(not turn["finished"] or turn["pieces"] for turn in self.turns if not turn["cancelled"]) or self.playing():
                return False
            elif self.away_stage == 0:
                if now - self.worded_at < self.AWAY_SECONDS or self.phrases_since < self.AWAY_PHRASES:
                    return False
                action = "ask"
            elif self.away_stage == 1:
                if now - max(self.away_at, self.worded_at) < self.AWAY_CLOSE_SECONDS or self.phrases_since < self.AWAY_CLOSE_PHRASES:
                    return False
                action = "close"
            else:
                return False
            if action == "ask":
                self.away_stage = 1
            elif action == "close":
                self.away_stage = 2
            self.away_at, self.phrases_since = now, 0
            self.away_note_owed = action != "hangup"
        self.log("away_" + action)
        if action == "hangup":
            self.hang_up()
        else:
            self.ask({"clientContent": {"turns": [{"role": "user", "parts": [{"text": self.AWAY_ASK if action == "ask" else self.AWAY_CLOSE}]}],
                                        "turnComplete": True}})
        return True

    def silence_tick(self):
        """One check of the silence after a question (the watch thread calls it)."""
        with self.lock:
            if not self.question_pending or self.nudges >= self.SILENCE_NUDGES_PER_CALL:
                return False
            if any(not turn["finished"] or turn["pieces"] for turn in self.turns) or not self.quiet():
                self.quiet_since = None
                return False
            now = self.clock()
            if self.quiet_since is None:
                self.quiet_since = now
            if now - self.quiet_since < self.SILENCE_NUDGE_SECONDS:
                return False
            self.question_pending = False
            self.quiet_since = None
            self.nudges += 1
            nudge = self.nudges
        self.log("silence_nudge", n=nudge)
        self.ask({"clientContent": {"turns": [{"role": "user", "parts": [{"text": self.SILENCE_NUDGE}]}],
                                    "turnComplete": True}})
        return True

    def recovery_tick(self):
        """One check of a rebuilt session that has said nothing (the watch thread calls it).

        Owner's call 2026-11-30 (d989050b) and the line stand: after a failure the core opens a new
        session, waits five seconds for its first audio and hangs up without it. A session that is open
        and silent is not a lost call: RECOVERY_REPEAT_SECONDS into the wait the station asks the caller,
        in its own voice, to say it again. For the core that is the answer it waited for — the audio and
        the end of the turn — so it stops waiting and the call goes on; the caller repeats, and the new
        session, which has the conversation, answers. Once a call: a session silent a second time is the
        core's to end, as before.
        """
        waiting = bool(self.rebuilt())
        with self.lock:
            now = self.clock()
            if not waiting:
                self.rebuilt_since = None
                return False
            if self.rebuilt_since is None:
                self.rebuilt_since = now
                return False
            if self.repeat_asked or now - self.rebuilt_since < self.RECOVERY_REPEAT_SECONDS:
                return False
            chunks = ZEYTUN_FILLER_AUDIO.get(self.repeat_key)
            # A reply of the session's own is on its way to the line: that is the audio the core waits for.
            if not chunks or any(turn["pieces"] or turn["made"] for turn in self.turns if not turn["cancelled"]):
                return False
            self.repeat_asked = True
        for index, pcm in enumerate(chunks):
            if index == 0:
                pcm = self._silence(self.LEAD_SILENCE_MS) + self._fade_in(pcm)
            content = {"modelTurn": {"parts": [{"inlineData": {
                "mimeType": "audio/pcm;rate=24000", "data": base64.b64encode(pcm).decode("ascii")}}]}}
            if index == 0:
                content["outputTranscription"] = {"text": ZEYTUN_REPEAT_ASK + " "}
            self._emit(content)
        # A whole turn, with its end: the core closes it like any reply, and the wait for the session with it.
        self._emit({"generationComplete": True})
        self._emit({"turnComplete": True})
        self.log("recovery_repeat")
        return True

    def _watch_silence(self):
        while self.alive():
            try:
                self.recovery_tick()
                self.think_ack_tick()
                self.turn_filler_tick()
                self.silence_tick()
                self.away_tick()
            except Exception as error:  # never the call's problem: the watch stops and says why
                self.log("silence_watch_error", reason=type(error).__name__)
                return
            time.sleep(0.1)

    @staticmethod
    def _new_turn():
        return {"buffer": "", "pieces": [], "original": [], "held": [], "done_at": None, "created": time.monotonic(),
                "final_taken": False, "finished": False, "cancelled": False, "made": 0,
                "passthrough": False, "spoken": False, "prefill": False, "said": "", "asked_before": False}

    def prefill(self, text, epoch=None):
        """Voice the call's fixed opening now, as the greeting generation's turn.

        The core has just asked the model to say exactly this text. Its words
        for that generation are not voiced again; its boundaries are still
        held until the opening is queued, as for any turn.
        """
        text = text.strip() if isinstance(text, str) else ""
        with self.lock:
            if self.prefilled or self.turns or not text:
                return False
            self.prefilled = True
            # The greeting generation arrives on this socket: it must not read
            # as a replacement that cancels what was queued for an old one.
            self.epoch = epoch
            turn = self._new_turn()
            turn["prefill"], turn["pieces"], turn["made"] = True, [text], 1
            self.turns.append(turn)
            self.lock.notify_all()
        return True

    def prefetch_filler(self, text=ZEYTUN_WAIT_FILLER):
        """Voice the wait filler (or "Aha.", ZEYTUN_THINK_ACK) in the background, once per process and voice."""
        key = (getattr(self.tts, "voice", None), getattr(self.tts, "url", "").split("?")[0],
               getattr(self.tts, "style", None), text)
        if text == ZEYTUN_THINK_ACK:
            self.ack_key = key
        elif text == ZEYTUN_REPEAT_ASK:
            self.repeat_key = key
        else:
            self.filler_key = key
        if key in ZEYTUN_FILLER_AUDIO:
            return

        def voice():
            chunks = []
            try:
                self.tts.stream(zeytun_speakable_text(text), chunks.append, lambda: True)
            except Exception as error:
                self.log("filler_unavailable", reason=str(error) if isinstance(error, ZeytunPilotUnavailable)
                         else type(error).__name__)
                return
            if chunks:
                ZEYTUN_FILLER_AUDIO[key] = tuple(chunks)
        threading.Thread(target=voice, name="zeytun-filler", daemon=True).start()

    def filler(self, text=ZEYTUN_WAIT_FILLER, key=None, kind="wait_filler"):
        """Play the wait filler (or another voiced clip) now, if it is ready and nothing is being said.

        Never over a reply in progress, never more often than FILLER_EVERY_SECONDS.
        """
        chunks = ZEYTUN_FILLER_AUDIO.get(key or getattr(self, "filler_key", None))
        with self.lock:
            busy = any(not turn["finished"] or turn["pieces"] or turn["buffer"].strip() for turn in self.turns)
            now = self.clock()
            if (not chunks or busy or not self.speakable()
                    or (self.filler_at is not None and now - self.filler_at < self.FILLER_EVERY_SECONDS)):
                return False
            self.filler_at = now
        for index, pcm in enumerate(chunks):
            if index == 0:
                pcm = self._silence(self.LEAD_SILENCE_MS) + self._fade_in(pcm)
            content = {"modelTurn": {"parts": [{"inlineData": {
                "mimeType": "audio/pcm;rate=24000", "data": base64.b64encode(pcm).decode("ascii")}}]}}
            if index == 0:
                content["outputTranscription"] = {"text": text + " "}
            self._emit(content, filler=True)
        self._emit({"modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm;rate=24000",
            "data": base64.b64encode(self._silence(self.TAIL_SILENCE_MS)).decode("ascii")}}]}}, filler=True)
        self.log(kind)
        return True

    def cut(self):
        """The caller spoke over the station's own clip (the core calls it): a whole answer not voiced yet is dropped.

        It answers a phrase the caller has since gone on from, and the provider,
        having finished it, will send nothing more to stop it. An answer still
        being generated is left to the provider's own `interrupted`.
        """
        with self.lock:
            dropped = 0
            for queued in self.turns:
                if queued["finished"] and not queued["cancelled"] and not queued["passthrough"]:
                    queued["cancelled"] = True
                    # Its boundaries would close a reply the core has closed already.
                    queued["held"] = []
                    dropped += 1
            if dropped:
                self.lock.notify_all()
        return dropped

    def generation_over(self):
        """The core released an interrupted answer the provider never ended (it calls this): nothing of it is owed.

        Until a generation ends, its turn takes whatever the provider sends as its own late pieces — and a
        cancelled turn drops them. The provider marks the end with `interrupted` or turnComplete; when it
        sends neither, the caller's next answer would be dropped as a piece of the answer they cut off.
        """
        with self.lock:
            self._cancel_all_locked(generation_over=True)

    def _split_locked(self, turn):
        # Only the first sentence goes out alone (it sets the reply's delay);
        # the rest of the turn is one request. Per-sentence requests hit the
        # station key's TTS rate limit (HTTP 429, 2026-10-23 call: 13 requests).
        while not turn["made"]:
            text, cut = turn["buffer"], None
            for match in re.finditer(r"[.!?…](?:\s|$)", text):
                if match.end() >= self.MIN_CHARS:
                    cut = match.end()
                    break
            if cut is None:
                # A comma needs a space after it: "1,33 manat" is one number.
                for match in re.finditer(r"[,;:—–]\s", text):
                    if match.end() >= self.CLAUSE_MIN_CHARS:
                        # A product corrected away: the whole sentence says whether it is asked about (without_misheard).
                        if self.misheard and self.names_misheard(text[:match.end()]):
                            break
                        cut = match.end()
                        break
            if cut is None:
                return
            piece, turn["buffer"] = text[:cut].strip(), text[cut:]
            if piece:
                turn["pieces"].append(piece)
                turn["made"] += 1

    def _cancel_all_locked(self, generation_over=False):
        for queued in self.turns:
            queued["cancelled"] = True
            if generation_over:
                queued["finished"] = True
        self.lock.notify_all()

    def filter(self, event, epoch=None):
        """Rewrites one provider event in place; True when nothing is left for the core."""
        if event.pop(self.MARK, False):
            return False
        content = event.get("serverContent")
        if not isinstance(content, dict):
            return False
        with self.lock:
            if epoch != self.epoch:
                # A replacement socket: nothing queued for the old one is owed.
                self._cancel_all_locked(generation_over=True)
                self.epoch = epoch
            if content.get("interrupted") is True:
                self._cancel_all_locked(generation_over=True)
                for queued in self.turns:
                    for key in queued["held"]:
                        content[key] = True  # the dropped generation's boundaries, in order
                    queued["held"] = []
            last = self.turns[-1] if self.turns else None
            if last is not None and last["passthrough"] and not last["finished"]:
                if self.own_voice:
                    self._own_voice_locked(last, content)
                if content.get("turnComplete") is True:
                    last["finished"] = True
                    self.lock.notify_all()
                return False
            starts_turn = last is None or last["finished"]
            model_turn = content.get("modelTurn")
            speaks = (isinstance(model_turn, dict) and any(isinstance(p, dict) and isinstance(p.get("inlineData"), dict)
                      for p in model_turn.get("parts") or [])) or isinstance(content.get("outputTranscription"), dict)
            if starts_turn and speaks and (self.own_voice or self.recovering()):
                # A replacement session must be heard within 2.5 s; the TTS delay
                # would fail it, so this whole turn is the model's own voice.
                turn = self._new_turn()
                turn["passthrough"] = True
                turn["finished"] = content.get("turnComplete") is True
                if self.own_voice:
                    turn["asked_before"] = self.question_pending
                    self.question_pending = False
                    self.quiet_since = None
                    self.caller_done_at = None  # the answer has begun: no filler, no "Aha."
                    self.ack_due_at = None
                    self._own_voice_locked(turn, content)
                self.turns.append(turn)
                self.log("tts_passthrough", reason="own_voice" if self.own_voice else "recovery")
                self.lock.notify_all()
                return False
            audio = []
            if isinstance(model_turn, dict) and isinstance(model_turn.get("parts"), list):
                keep = []
                for part in model_turn["parts"]:
                    inline = part.get("inlineData") if isinstance(part, dict) else None
                    (audio if isinstance(inline, dict) and inline.get("data") else keep).append(part)
                if keep:
                    model_turn["parts"] = keep
                else:
                    content.pop("modelTurn")
            output = content.pop("outputTranscription", None)
            text = output.get("text") if isinstance(output, dict) else None
            text = text if isinstance(text, str) else ""
            if audio and (last is None or not last["passthrough"]):
                now = self.clock()
                if self.progress_at is None or now - self.progress_at >= self.PROGRESS_EVERY_SECONDS:
                    self.progress_at = now
                    self.progress()
            turn = last
            if turn is not None and turn["finished"]:
                # A transcript tail just after turnComplete still belongs to it.
                late = (not audio and text.strip() and not turn["cancelled"] and not turn["final_taken"]
                        and turn["done_at"] is not None and self.clock() - turn["done_at"] < self.TAIL_GRACE_SECONDS)
                turn = turn if late else None
            if turn is None and (audio or text.strip()):
                turn = self._new_turn()
                # A reply with no word in it answers nothing: the question before it still waits (_run).
                turn["asked_before"] = self.question_pending
                self.turns.append(turn)
                self.question_pending = False
                self.quiet_since = None
                self.caller_done_at = None  # the answer has begun: no filler
                self.ack_due_at = None

            if turn is None:
                return not content
            if not turn["cancelled"]:
                turn["original"].extend(audio)
                turn["said"] += text
                if not turn["prefill"]:
                    turn["buffer"] += text
                    self._split_locked(turn)
            for key in ("generationComplete", "turnComplete"):
                if content.get(key) is not True:
                    continue
                if key == "turnComplete":
                    turn["finished"] = True
                if turn["done_at"] is None:
                    turn["done_at"] = self.clock()
                if turn["cancelled"]:
                    continue  # nothing of it is spoken any more: the core gets it now
                content.pop(key)
                turn["held"].append(key)
            if turn["cancelled"] and turn["held"]:
                for key in turn["held"]:
                    content[key] = True  # boundaries held before the cancel
                turn["held"] = []
            self.lock.notify_all()
            return not content

    def _own_voice_locked(self, turn, content):
        """What the station keeps of a reply the model voices itself: that it is heard, and its words."""
        now = self.clock()
        if any(isinstance(part, dict) and part.get("inlineData") for part in (content.get("modelTurn") or {}).get("parts") or []):
            self.agent_audio_at = now
            if self.progress_at is None or now - self.progress_at >= self.PROGRESS_EVERY_SECONDS:
                self.progress_at = now
                self.progress()
        text = (content.get("outputTranscription") or {}).get("text")
        if isinstance(text, str):
            turn["said"] += text
            turn["own"] = True

    @staticmethod
    def _silence(ms):
        return b"\x00\x00" * (24 * ms)

    @classmethod
    def _fade_in(cls, pcm):
        samples = array.array("h")
        samples.frombytes(pcm[: len(pcm) - len(pcm) % 2])
        ramp = min(len(samples), 24 * cls.FADE_IN_MS)
        for i in range(ramp):
            samples[i] = int(samples[i] * i / ramp)
        return samples.tobytes() + pcm[len(samples) * 2:]

    def _emit(self, content, filler=False):
        if any(isinstance(part, dict) and part.get("inlineData") for part in (content.get("modelTurn") or {}).get("parts") or []):
            self.agent_audio_at = self.clock()
        event = {"serverContent": content, self.MARK: True}
        if filler:
            event[self.FILLER] = True
        self.inject(event)

    def caller_owed(self):
        """Whether the caller spoke after the agent's last audio: a restore owes them an answer.

        Task 3 of the owner's queue (2026-11-06): after every drop in silence the restored
        agent asked "son dediyinizi təkrar edin" — the core's check marks the caller's turn
        untranscribed even when it was long answered."""
        with self.lock:
            if self.caller_speaking:
                return True
            return self.caller_end_at is not None and (self.agent_audio_at is None or self.caller_end_at > self.agent_audio_at)

    def _run(self):
        while self.alive():
            with self.lock:
                if not self.turns:
                    self.lock.wait(0.5)
                    continue
                turn = self.turns[0]
            self._speak(turn)
            with self.lock:
                # Keep the generation until the provider ends it, so its
                # stragglers are recognised as belonging to it.
                while not turn["finished"] and self.alive():
                    self.lock.wait(0.5)
                if self.turns and self.turns[0] is turn:
                    self.turns.pop(0)
                own = turn["said"] if turn.get("own") and zeytun_has_words(turn["said"]) else ""
                about = self.count_question(own) if own else ""
                if about:
                    self.count_about, self.count_answer = about, ""
                # A spoken reply that ends on a question waits for an answer (SILENCE_NUDGE).
                if (not turn["cancelled"] and not turn["prefill"] and not self.turns
                        and (turn["said"].strip().endswith("?")
                             or (turn["asked_before"] and not zeytun_has_words(turn["said"])))):
                    self.question_pending = True
                    self.quiet_since = None
            if own:
                self.worded(own, turn)

    def _next_piece_locked(self, turn):
        while True:
            if not self.alive():
                return None
            if not turn["cancelled"] and not self.speakable():
                self._cancel_all_locked()
            if turn["cancelled"] or turn["passthrough"]:
                return None
            # The model's own voice stands in for a transcript that does not come — not for one that came and
            # holds no word ("...", call 5a000669): that audio is a hum or a laugh, and it played for the whole turn.
            if (not turn["spoken"] and turn["original"]
                    and time.monotonic() - turn["created"] >= self.SILENCE_LIMIT_SECONDS
                    and (not turn["said"].strip() or zeytun_has_words(turn["said"]))):
                return self.FALLBACK
            if turn["pieces"]:
                return turn["pieces"].pop(0)
            if turn["done_at"] is not None and self.clock() - turn["done_at"] >= self.TAIL_GRACE_SECONDS:
                turn["final_taken"] = True
                piece, turn["buffer"] = turn["buffer"].strip(), ""
                return piece or None
            self.lock.wait(0.1 if turn["done_at"] is not None else 0.5)

    def _speak(self, turn):
        while True:
            with self.lock:
                piece = self._next_piece_locked(turn)
            if piece is None:
                break
            if piece is self.FALLBACK:
                self._fallback(turn, "tts_wait_timeout")
                return
            # The transcript the core keeps says what was voiced: without the model's markup.
            said, piece = piece, self.without_misheard(zeytun_plain_piece(piece))
            about = "" if turn["prefill"] else self.count_question(piece)
            if about:
                with self.lock:
                    self.count_about, self.count_answer = about, ""
            if not zeytun_has_words(piece):
                # Nothing but markup or dots: no sound at all (2026-12-22, TS-1026). Counted as said, as an English one
                # is: the model's own audio of a reply with no word in it (a hum, a laugh) must not be heard either.
                with self.lock:
                    turn["spoken"] = True
                self.log("markup_dropped", chars=len(said))
                if turn["final_taken"]:
                    break
                continue
            if not zeytun_is_english(piece):
                self.worded(piece, turn)
            if zeytun_is_english(piece):
                with self.lock:
                    # Counted as said: the model's own English audio must not
                    # stand in for it (the fallback after SILENCE_LIMIT_SECONDS).
                    turn["spoken"] = True
                    first, turn["foreign"] = not turn.get("foreign"), True
                self.log("foreign_dropped", chars=len(piece))
                if first:
                    try:
                        self.ask({"clientContent": {"turns": [{"role": "user", "parts": [{"text": self.FOREIGN_RETRY}]}],
                                                    "turnComplete": True}})
                    except Exception:
                        pass
                if turn["final_taken"]:
                    break
                continue
            heard = [False]
            asked = time.monotonic()
            if not turn["spoken"]:
                # 2026-10-31 call: the agent spoke English in two turns the
                # transcript does not hold. Which script, never the words.
                self.log("tts_request", chars=len(piece), script=zeytun_script(piece))

            def on_pcm(pcm, piece=piece):
                while not self.room() and self.speakable() and not turn["cancelled"]:
                    time.sleep(0.05)
                if turn["cancelled"] or not self.speakable():
                    with self.lock:
                        self._cancel_all_locked()
                    return
                if not heard[0]:
                    pcm = self._silence(self.LEAD_SILENCE_MS) + self._fade_in(pcm)
                content = {"modelTurn": {"parts": [{"inlineData": {
                    "mimeType": "audio/pcm;rate=24000", "data": base64.b64encode(pcm).decode("ascii")}}]}}
                if not heard[0]:
                    content["outputTranscription"] = {"text": piece + " "}
                    heard[0] = True
                    if not turn["spoken"]:
                        self.log("tts_first_audio", ms=round((time.monotonic() - asked) * 1000),
                                 path=getattr(self.tts, "path", None), eu=getattr(self.tts, "eu_note", None),
                                 own=getattr(self.tts, "own_note", None), model=getattr(self.tts, "model", None),
                                 fast=getattr(self.tts, "fast_note", None))
                self._emit(content)
                turn["spoken"] = True

            try:
                self._stream(turn, zeytun_speakable_text(piece), on_pcm,
                             lambda: not turn["cancelled"] and self.speakable())
            except Exception as error:
                # Our own codes say why (tts_http_403, tts_no_audio, ...); never a body.
                reason = str(error) if isinstance(error, ZeytunPilotUnavailable) else type(error).__name__
                if not turn["spoken"]:
                    with self.lock:
                        turn["pieces"].insert(0, piece)
                    self._fallback(turn, reason)
                    return
                self.log("tts_failed_mid_turn", reason=reason)
                with self.lock:
                    self._cancel_all_locked()
                break
            if heard[0] and not turn["cancelled"] and self.speakable():
                self._emit({"modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm;rate=24000",
                    "data": base64.b64encode(self._silence(self.TAIL_SILENCE_MS)).decode("ascii")}}]}})
            if turn["final_taken"]:
                break
        # This turn's audio is queued: the core gets its boundaries once the
        # provider has sent them (a cancelled turn's boundaries go via filter).
        with self.lock:
            while not turn["finished"] and not turn["cancelled"] and self.alive():
                self.lock.wait(0.5)
            held, turn["held"] = turn["held"], []
        for key in held:
            self._emit({key: True})

    def _stream(self, turn, text, on_pcm, keep_going):
        if not turn["prefill"]:
            return self.tts.stream(text, on_pcm, keep_going)
        key = (getattr(self.tts, "voice", None), getattr(self.tts, "url", "").split("?")[0], text)
        cached = ZEYTUN_OPENING_AUDIO.get(key)
        if not cached:
            # A process that has just started (an install of the core restarts it): from the disk.
            cached = zeytun_opening_store().load(key)
            if cached:
                zeytun_remember_opening(key, cached)
                self.log("opening_disk")
        if cached:
            self.log("opening_cached")
            for pcm in cached:
                if not keep_going():
                    break
                on_pcm(pcm)
            return sum(len(pcm) for pcm in cached)
        chunks, whole = [], False
        try:
            produced = self.tts.stream(text, lambda pcm: (chunks.append(pcm), on_pcm(pcm)), keep_going)
            # Only a whole opening is kept: a cut one would be cut on every call.
            whole = bool(produced and chunks and keep_going())
            return produced
        finally:
            if whole:
                zeytun_remember_opening(key, chunks)
                threading.Thread(target=self._save_opening, args=(key, tuple(chunks)),
                                 name="zeytun-opening-save", daemon=True).start()
            elif not keep_going():
                # Cut by the caller, or the call ended under it: voiced whole apart
                # from the call, so the next caller does not wait for it again.
                self._warm_opening(key, text)

    def _save_opening(self, key, chunks):
        if not zeytun_opening_store().save(key, chunks):
            self.log("opening_disk_unavailable")

    # The reply to the phrase that cut the opening is voiced first: the warm-up
    # must not take the connection that reply would reuse.
    OPENING_WARM_AFTER_SECONDS = 4.0

    def _warm_opening(self, key, text):
        """Voice an opening nobody heard to its end, once, in the background, and keep it."""
        with ZEYTUN_OPENING_WARM_LOCK:
            if key in ZEYTUN_OPENING_AUDIO or key in ZEYTUN_OPENING_WARMING:
                return False
            ZEYTUN_OPENING_WARMING.add(key)

        def voice():
            chunks = []
            try:
                time.sleep(self.OPENING_WARM_AFTER_SECONDS)
                if key in ZEYTUN_OPENING_AUDIO:
                    return
                if self.tts.stream(text, chunks.append, lambda: True) and chunks:
                    zeytun_remember_opening(key, chunks)
                    self.log("opening_warmed", disk=zeytun_opening_store().save(key, chunks))
            except Exception as error:
                self.log("opening_warm_failed", reason=str(error) if isinstance(error, ZeytunPilotUnavailable)
                         else type(error).__name__)
            finally:
                with ZEYTUN_OPENING_WARM_LOCK:
                    ZEYTUN_OPENING_WARMING.discard(key)
        threading.Thread(target=voice, name="zeytun-opening-warm", daemon=True).start()
        return True

    def _fallback(self, turn, reason):
        # Nothing of the TTS was heard: the caller hears the model instead.
        with self.lock:
            turn["passthrough"] = True
            original, turn["original"] = turn["original"], []
            text = (" ".join(turn["pieces"]) + " " + turn["buffer"]).strip()
            turn["pieces"], turn["buffer"] = [], ""
            held, turn["held"] = turn["held"], []
        self.log("tts_fallback", reason=reason)
        content = {}
        if original:
            content["modelTurn"] = {"parts": original}
        if text:
            content["outputTranscription"] = {"text": text}
        for key in held:
            content[key] = True
        if content:
            self._emit(content)


# Owner, 2026-11-22: this station declares the tools a CRM session names and
# sends their calls back to the CRM (ZeytunInboundBridge.AGENT_VARIANT). The CRM
# gives such a session only to a station that says so here; a CRM that does not
# know the header ignores it, so the pharmacy line is answered as before by
# either.
ZEYTUN_AGENT_CAPABILITY = "tools-1"
# Owner, 2026-11-23: an organization that entered its own Gemini key has its calls'
# conversation on that key. The key stays in the CRM: the session's answer carries a
# short-lived Live token of it (`liveToken`), and Live is opened with the token instead of
# the station's key. The CRM gives one only to a station that says so here — a core before
# this compares the answer {"enabled": false} whole, and a field more would refuse the call.
ZEYTUN_LIVE_TOKEN_CAPABILITY = "live-token-1"
# Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… каждый тенант отдельно».
# An organization that entered its Google Cloud service-account file has the call's voice
# synthesized in its own project. The file stays in the CRM: the session's answer carries an
# hour's access token made from it and the project to ask (`speechToken`), and the voice is
# asked of that project first, of the station's own account when that fails.
ZEYTUN_SPEECH_TOKEN_CAPABILITY = "speech-token-1"
# Plan task 19 (owner 2026-12-08): a station that can voice the line with gemini-3.8-flash-lite-tts
# says so; a CRM sends that model only then, since a core without it would take a model it does
# not know as no voice at all and the call would speak with the model's own.
ZEYTUN_FAST_SPEECH_CAPABILITY = "speech-lite-1"
# Owner, 2026-12-31: a call the CRM lists goes to our own voice service, which speaks the Live
# protocol. The session's answer names it (`liveChain`: host, port, certificate, a pass for this
# call); a station that says so here opens Live there. Owner, 2027-01-02 («прежнюю модель отключай она мне не
# нужна», «при ручном вводе будем включать»): such a call never goes to the provider by itself. The service is
# asked again for a few seconds, and then the call ends; the older model is a file taken away on the CRM's host, by hand.
ZEYTUN_LIVE_CHAIN_CAPABILITY = "live-chain-1"
# Owner, 2027-01-01 («тогда её», «Да, готовь»): a call the CRM lists (`liveModel` in the session's answer) is held by
# gemini-live-1, which answers in a second with its own voice. Every other call stays as it was. The new model went
# silent twice that evening, for half a minute, in every call at once, while the older one answered: a call whose
# session has to be replaced goes on with the older model, voiced by the station, to its end.
ZEYTUN_LIVE_MODEL_CAPABILITY = "live-model-1"
ZEYTUN_NEW_LIVE_MODEL = "gemini-live-1"
# TCP, TLS and the upgrade together; the caller is waiting for the greeting meanwhile.
ZEYTUN_CHAIN_OPEN_SECONDS = 1.5
# A service that restarts is back in five seconds: a call waits that long for it, before its greeting or in the middle.
ZEYTUN_CHAIN_WAIT_SECONDS = 7.0
ZEYTUN_STATION_CAPS = (ZEYTUN_AGENT_CAPABILITY + ", " + ZEYTUN_LIVE_TOKEN_CAPABILITY
                       + ", " + ZEYTUN_SPEECH_TOKEN_CAPABILITY + ", " + ZEYTUN_FAST_SPEECH_CAPABILITY
                       + ", " + ZEYTUN_LIVE_CHAIN_CAPABILITY + ", " + ZEYTUN_LIVE_MODEL_CAPABILITY)


# Our own service answers every phrase with something - the words it heard, if nothing else. This long
# without a word after a phrase and it is stuck: its socket is cut, and the session is opened there anew.
ZEYTUN_CHAIN_SILENCE_SECONDS = 4.0


def zeytun_watch_chain(ws, seconds=ZEYTUN_CHAIN_SILENCE_SECONDS, clock=time.monotonic, sleep=time.sleep):
    """Cuts the socket of our own voice service when a caller's phrase stays unanswered."""
    waiting = {"since": None, "done": False}
    send, receive, close = ws.send_json, ws.receive_message, ws.close

    def send_json(value, *args, **kwargs):
        result = send(value, *args, **kwargs)
        if isinstance(value, dict) and isinstance(value.get("realtimeInput"), dict):
            if "activityEnd" in value["realtimeInput"]:
                waiting["since"] = clock()
            elif "activityStart" in value["realtimeInput"]:
                waiting["since"] = None
        return result

    def receive_message(*args, **kwargs):
        message = receive(*args, **kwargs)
        if message is not None:  # None is the socket's own idle turn, not a word from the service
            waiting["since"] = None
        return message

    def finish(*args, **kwargs):
        waiting["done"] = True
        return close(*args, **kwargs)

    def watch():
        while not waiting["done"]:
            since = waiting["since"]
            if since is not None and clock() - since >= seconds:
                waiting["done"] = True
                try:
                    # Wakes the reader with an end of file; the core's own recovery takes it from there.
                    ws.socket.shutdown(socket.SHUT_RDWR)
                except Exception:
                    pass
                return
            sleep(0.2)

    ws.send_json, ws.receive_message, ws.close = send_json, receive_message, finish
    threading.Thread(target=watch, name="zeytun-chain-watch", daemon=True).start()
    return ws


def zeytun_post_json(url, token, body, timeout):
    req = urllib.request.Request(url,
        data=json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json",
                 "X-Voice-Agent-Caps": ZEYTUN_STATION_CAPS}, method="POST")
    with ZEYTUN_HTTP.open(req, timeout) as response:
        raw = response.read(32769)
        if len(raw) > 32768:
            raise ZeytunPilotUnavailable("pilot_response_too_large")
        return json.loads(raw)


def zeytun_retryable(error):
    """A CRM that did not answer (network, timeout, 5xx, 429), as opposed to one that said no."""
    if isinstance(error, urllib.error.HTTPError):
        return error.code in (408, 425, 429) or error.code >= 500
    return not isinstance(error, ZeytunPilotUnavailable)


def zeytun_failure(error):
    return "http_%d" % error.code if isinstance(error, urllib.error.HTTPError) else type(error).__name__


# Words an English reply cannot do without and an Azerbaijani one never uses.
ZEYTUN_ENGLISH_WORDS = frozenset((
    "the", "and", "you", "your", "is", "are", "please", "would", "like", "anything", "else", "boxes", "box",
    "how", "many", "what", "can", "we", "have", "will", "this", "that", "of", "to", "for", "with", "order",
    "okay", "thank", "thanks", "sorry", "which", "one", "do", "need", "it", "has", "pieces", "price",
    # Numbers as an English voice says them: a short reply carries little else.
    "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen",
    "twenty", "thirty", "forty", "fifty", "hundred", "thousand", "manats",
))




def zeytun_is_english(text):
    """True for a reply in English: no Azerbaijani or Cyrillic letter and two
    distinct English function words. "Ketonal geli on qutu" is not."""
    if zeytun_script(text) != "latin":
        return False
    words = set(re.findall(r"[a-z']+", text.lower()))
    return len(words & ZEYTUN_ENGLISH_WORDS) >= 2


def zeytun_script(text):
    """az when the words carry Azerbaijani letters, cyrillic, latin, or none."""
    letters = [c for c in text.lower() if c.isalpha()]
    if not letters:
        return "none"
    if any(c in "əğıöüşç" for c in letters):
        return "az"
    if sum(1 for c in letters if "\u0400" <= c <= "\u04ff") * 2 > len(letters):
        return "cyrillic"
    return "latin"


# Measured 2026-11-04 from production (no calls): about 2 % of caller turns
# end the Live session at once, with no close frame and no goAway, whatever
# the station sends. gemini-3.8-live hands out one resumption handle, at
# setup, and never refreshes it, so the core's resumable reconnect (which
# wants a handle newer than the caller's turn) never runs after the first
# turn and every drop became a fresh session: the "Bir saniyə" notice, the
# model's own voice and a retold conversation. Resuming by that one handle
# restores the session as it was, the caller's half-finished turn included:
# the model recalled the earlier products and heard the turn whole when
# only the rest of it was sent, and twice when it was sent again from the
# start. After a drop forced from this side the provider refuses the first
# attempt (close 1008) and takes the next one half a second later; after its
# own drops it took the first attempt 3 times in 4, and once closed it
# without a frame, which is retried alike.
ZEYTUN_RESUME_RETRY_SECONDS = 0.5
ZEYTUN_RESUME_WINDOW_SECONDS = 3.0
ZEYTUN_RESUME_PER_MINUTE = 3
ZEYTUN_RESUME_PER_CALL = 8


def zeytun_resume_retry(code, started, now):
    """Another attempt after a refused resume (1008, or closed with no frame), only within the window."""
    return code in (1008, None) and now + ZEYTUN_RESUME_RETRY_SECONDS - started < ZEYTUN_RESUME_WINDOW_SECONDS


def zeytun_resume_allowed(history, total, now):
    """A resume budget, so a provider that drops every session cannot become a reconnect storm."""
    recent = [stamp for stamp in history if now - stamp < 60.0]
    return len(recent) < ZEYTUN_RESUME_PER_MINUTE and total < ZEYTUN_RESUME_PER_CALL, recent


def zeytun_call_transcript(order, items, truncated, audible, non_business, keys):
    """The pharmacy call's CRM transcript: everything the caller heard.

    Call 7c2383d1, 2026-11-03: the transcript ended after the agent's second
    answer and was read as the agent going silent after a lookup; it had
    answered twice more. The core leaves every truncated turn out of the CRM
    record, and the TTS relay queues a whole answer (and its tail of air)
    long before it plays, so a caller who spoke as the answer ended, or hung
    up while it played, erased what they had heard. Here an agent turn whose
    audio reached the line stays, marked as cut off; one that never played
    and the core's technical turns are still left out. transcript_order puts
    an interruption before the answer it cut, so the turns follow the causal
    keys the core's own context restore uses, when every turn has one.
    """
    cut = {item_id for item_id in set(truncated) & set(audible)
           if item_id not in non_business and (items.get(item_id) or {}).get("role") == "agent"}
    kept = [item_id for item_id in order
            if item_id in items and item_id not in non_business and (item_id not in truncated or item_id in cut)]
    if kept and all(item_id in keys for item_id in kept):
        kept = [item_id for _, item_id in sorted(enumerate(kept), key=lambda entry: (keys[entry[1]], entry[0]))]
    return [dict(items[item_id], text=items[item_id]["text"].rstrip(" .…") + " …") if item_id in cut
            else items[item_id] for item_id in kept]


class ZeytunOrderSpool:
    """The order list waits on the station's disk until the CRM has it.

    Owner, 2026-10-28 («станция досылает заказ, если CRM не ответила»): the
    agent saves the whole list after every line, and a save the CRM did not
    answer was gone with the call. Each save is written here first, one file
    per call (the newer list replaces the older), and removed once the CRM
    answers. A thread of the core resends what is left, during the call and
    after it, for a day. The CRM keeps a call's newest list by its seq, so a
    late or repeated send never brings an older list back.
    """
    DIRECTORY = "/var/spool/zeytun-phone-orders"
    RETRY_SECONDS = (10, 20, 30, 60)
    KEEP_SECONDS = 24 * 3600
    MAX_FILES = 500
    TICK_SECONDS = 5
    POST_TIMEOUT_SECONDS = 10

    def __init__(self, directory, post, clock=time.time, log=None):
        self.directory = directory
        self.failed = os.path.join(directory, "failed")
        self.post = post
        self.clock = clock
        self.log = log or (lambda status, call_id=None, **fields: None)
        self.lock = threading.Lock()
        # callId -> (next attempt, attempts so far). A list just kept waits
        # one interval: its own save is still on the way to the CRM.
        self.retry = {}
        self.wake = threading.Event()
        self.thread = None
        try:
            os.makedirs(self.failed, mode=0o700, exist_ok=True)
            self.ready = all(os.access(path, os.W_OK | os.X_OK) for path in (directory, self.failed))
        except OSError:
            self.ready = False

    def _path(self, call_id):
        return os.path.join(self.directory, str(uuid.UUID(call_id)) + ".json")

    def _read(self, path):
        """The kept entry, None when there is none; raises on a file that is not one."""
        try:
            with open(path, "rb") as handle:
                raw = handle.read(65537)
        except FileNotFoundError:
            return None
        value = json.loads(raw) if len(raw) <= 65536 else None
        order = ZeytunInboundBridge.order_request(value.get("order")) if isinstance(value, dict) else None
        if (order is None or value.get("v") != 1 or type(value.get("seq")) is not int or value["seq"] < 1
                or type(value.get("keptAt")) not in (int, float)
                or value.get("callId") != os.path.basename(path)[:-len(".json")]):
            raise ValueError("invalid_spool_entry")
        return {"callId": value["callId"], "seq": value["seq"], "keptAt": value["keptAt"], "order": order}

    def _sync_directory(self):
        fd = os.open(self.directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def keep(self, call_id, seq, order):
        """Write the call's list before the CRM is asked; False when it is not on disk."""
        if not self.ready:
            return False
        path = self._path(call_id)
        data = json.dumps({"v": 1, "callId": call_id, "seq": seq, "keptAt": self.clock(), "order": order},
                          ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        temporary = os.path.join(self.directory, ".%s.%s.tmp" % (call_id, uuid.uuid4().hex))
        with self.lock:
            try:
                try:
                    current = self._read(path)
                except Exception:
                    current = None
                if current is not None and current["seq"] >= seq:
                    return True
                if not os.path.exists(path) and sum(1 for n in os.listdir(self.directory) if n.endswith(".json")) >= self.MAX_FILES:
                    self.log("full", call_id)
                    return False
                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                try:
                    view = memoryview(data)
                    while view:
                        view = view[os.write(fd, view):]
                    os.fsync(fd)
                finally:
                    os.close(fd)
                os.replace(temporary, path)
                self._sync_directory()
                self.retry[call_id] = (self.clock() + self.RETRY_SECONDS[0], self.retry.get(call_id, (0, 0))[1])
                return True
            except Exception as error:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                self.log("write_failed", call_id, error_type=type(error).__name__)
                return False

    def settle(self, call_id, seq):
        """The CRM answered the list `seq`: an entry no newer than it is done."""
        if not self.ready:
            return
        path = self._path(call_id)
        with self.lock:
            try:
                current = self._read(path)
            except Exception:
                current = {"seq": seq}
            if current is not None and current["seq"] <= seq:
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass
                self.retry.pop(call_id, None)

    def _fail(self, name, call_id, reason):
        """Set aside an entry the CRM refused or that outlived the day; never resent."""
        with self.lock:
            source = os.path.join(self.directory, name)
            try:
                if sum(1 for _ in os.listdir(self.failed)) < self.MAX_FILES:
                    os.replace(source, os.path.join(self.failed, "%d-%s" % (int(self.clock()), name)))
                else:
                    os.unlink(source)
            except OSError:
                pass
            if call_id:
                self.retry.pop(call_id, None)
        self.log("failed", call_id, reason=reason)

    def drain_once(self):
        if not self.ready:
            return
        try:
            names = sorted(name for name in os.listdir(self.directory) if name.endswith(".json"))
        except OSError:
            return
        for name in names[:100]:
            now = self.clock()
            try:
                with self.lock:
                    entry = self._read(os.path.join(self.directory, name))
                    due, attempts = self.retry.get(entry["callId"], (0, 0)) if entry else (0, 0)
            except Exception:
                self._fail(name, None, "invalid_entry")
                continue
            if entry is None or now < due:
                continue
            call_id = entry["callId"]
            if now - entry["keptAt"] > self.KEEP_SECONDS:
                self._fail(name, call_id, "expired")
                continue
            try:
                value = self.post({"action": "order", "callId": call_id, "seq": entry["seq"], **entry["order"]})
            except Exception as error:
                if not zeytun_retryable(error):
                    self._fail(name, call_id, zeytun_failure(error))
                    continue
                with self.lock:
                    if os.path.exists(os.path.join(self.directory, name)):
                        self.retry[call_id] = (now + self.RETRY_SECONDS[min(attempts, len(self.RETRY_SECONDS) - 1)], attempts + 1)
                self.log("retry", call_id, attempt=attempts + 1, reason=zeytun_failure(error))
                continue
            saved = ZeytunInboundBridge.safe_saved(value)
            if saved["status"] == "not_saved":
                self._fail(name, call_id, "not_saved")
                continue
            self.settle(call_id, entry["seq"])
            self.log("delivered", call_id, attempt=attempts + 1, seq=entry["seq"], order=saved["status"],
                     orderNumber=saved["orderNumber"])

    def start(self):
        with self.lock:
            if self.thread is None and self.ready:
                self.thread = threading.Thread(target=self._run, name="zeytun-order-spool", daemon=True)
                self.thread.start()
        return self

    def _run(self):
        while True:
            try:
                self.drain_once()
            except Exception as error:
                self.log("drain_error", None, error_type=type(error).__name__)
            self.wake.wait(self.TICK_SECONDS)
            self.wake.clear()


_ZEYTUN_ORDER_SPOOL = None
_ZEYTUN_ORDER_SPOOL_LOCK = threading.Lock()


def zeytun_order_spool(runtime_url, token, log):
    """The core's one spool, started once; None when the CRM is not the line's."""
    global _ZEYTUN_ORDER_SPOOL
    with _ZEYTUN_ORDER_SPOOL_LOCK:
        if _ZEYTUN_ORDER_SPOOL is None:
            try:
                url = ZeytunInboundBridge.endpoints(runtime_url, token)[0]
            except ZeytunPilotUnavailable:
                return None
            spool = ZeytunOrderSpool(os.environ.get("ZEYTUN_ORDER_SPOOL_DIR") or ZeytunOrderSpool.DIRECTORY,
                lambda body: zeytun_post_json(url, token, body, ZeytunOrderSpool.POST_TIMEOUT_SECONDS),
                log=lambda status, call_id=None, **fields: log("zeytun_order_spool", call_id, status=status, **fields))
            log("zeytun_order_spool", None, status="ready" if spool.ready else "unavailable", dir=spool.directory)
            _ZEYTUN_ORDER_SPOOL = spool.start()
        return _ZEYTUN_ORDER_SPOOL


class ZeytunInboundBridge:
    NAME = "search_pharmacy_catalog"
    # Owner, 2026-10-23: the agent must total the order ("не может цены
    # группировать"). The model does no arithmetic: this tool multiplies the
    # list prices this call already returned, exactly, on the station.
    TOTAL_NAME = "calculate_order_total"
    # Owner, 2026-10-24: «делай карточку заказа и сообщение менеджеру». The
    # agreed list goes to the CRM, which resolves and prices it against the
    # catalog itself; the model's words only name the lines.
    SAVE_NAME = "save_order_list"
    # Owner, 2026-10-27: «переводить на менеджеров Зейтуна в браузере CRM, как
    # обычный входящий». The CRM records the request; the agent says the
    # CRM's phrase, the station ends this AI leg after it (closing_keys) and
    # rings the managers' browsers. Offered only when the CRM names a phrase.
    TRANSFER_NAME = "transfer_to_manager"
    # Owner's call 2026-10-31: asked to cancel, the agent said goodbye and the
    # order went to the managers. The CRM marks the call's order cancelled;
    # offered only when the CRM names the phrase, like the transfer.
    CANCEL_NAME = "cancel_order"
    # Owner's call 2026-11-03: «я говорю подтверждаю, а он говорит да, я понял,
    # отменяю». To "Sifarişi ləğv edək?" recognition heard "Tərtiblə" and the
    # model cancelled anyway. A cancel cannot be undone on the call, so the
    # station itself reads the caller's answer to that question: only a plain
    # yes cancels; "təsdiq", "yox" or anything unclear leaves the order.
    CANCEL_QUESTION = "ləğv edək"
    CANCEL_YES = ("bəli", "beli", "hə", "he", "həə", "hee", "ha", "hı", "ok", "okey", "olsun", "razıyam",
                  "düzdür", "əlbəttə", "да", "ага", "конечно")
    CANCEL_NO = ("yox", "xeyr", "təsdiq", "saxla", "dayan", "gözlə", "lazımdır", "нет", "не", "подтвер", "оставь")
    CANCEL_ANSWER_WAIT_SECONDS = 1.5
    # Line stand 2027-01-01, the phrases of call 38331a33: a near-silent click came back from recognition as one of
    # our own hints, «sifarişi ləğv edin» (4 calls of 4); the agent asked, the caller's «Bəli» was about a product,
    # and the whole order was gone. Without the cancel hints the click became another hint and product names around
    # it were heard worse, so the hints stay and the order is not lost to one yes: a yes that does not itself say
    # "cancel" is asked about once more.
    CANCEL_SAID = ("ləğv", "отмен")
    CANCEL_ASK_AGAIN = "Bütün sifarişi ləğv edək? Silmək üçün «ləğv edin» deyin."
    CANCEL_AGAIN_SECONDS = 45
    # Owner, 2026-10-27: a long order must not be lost. The CRM allows a call
    # up to 15 minutes (the core's own ceiling is 900 s) and the agent saves
    # the list after every line, so the per-call tool budget and the prompt
    # (which now carries that rule) are larger than the 5-minute pilot's.
    MAX_CALL_SECONDS = 900
    # Owner, 2026-11-04: the agent is to sell as well (promotions, substitutes,
    # "as usual"), and the 8000 left the company notes 910 characters. The
    # station takes 12000 first; the CRM raises its own limit only after
    # this core is live (src/__tests__/lib-zeytun-inbound-pilot.test.ts).
    MAX_PROMPT_CHARS = 12000
    MAX_TOOL_CALLS = 256
    # Owner, 2026-11-27 («Да, берись» on making a long order cheaper): every
    # turn of a Live session bills the whole context again, and a 5-minute
    # order read 922 thousand tokens. The core's setup asks for the sliding
    # window with Google's default trigger, 80 % of the 131,072 a session holds
    # (ai.google.dev/api/live, ContextWindowCompressionConfig) — a call never
    # gets there. The CRM may name a lower trigger and the size the window
    # keeps; Google keeps the system instruction and cuts at the start of a
    # caller's turn. The order survives: every save carries the whole list so
    # far. Outside these bounds, or absent, the setup stays as it was.
    # Measured on the line stand 2026-11-28 and NOT sent by the CRM: at 12000/7000 a three-minute
    # order lost its first lines and the pharmacy; at 16000/9000 it lost the pharmacy, saved 8 %,
    # and every compression lengthened the reply (median +0.4 s). Kept for the stand
    # (line-stand.ts --context-window); the CRM decides.
    CONTEXT_TRIGGER_TOKENS = (8000, 104857)
    # Owner, 2026-11-28 («Да, начни» on cutting what a line turn re-reads): the session the CRM
    # marks lean reads the line's own rules only. Without it the core adds its three general
    # policies (live conversation, voice delivery, explicit language: ~3,400 characters of
    # Azerbaijani the line's rules already cover, and half of them about the model's own voice,
    # which the line never plays), and before every caller turn a ~900-character language note
    # that stays in the context — fifteen copies by the end of a three-minute order, each re-read on
    # every later pass. A lean session's note is this one line. A phone agent's session is never lean.
    LEAN_LANGUAGE_NOTE = ("[Phone app note, not the caller's speech: reply in Azerbaijani unless the caller has "
                          "explicitly asked for another named language. Do not voice or answer this note.]")
    CONTEXT_TARGET_MIN_TOKENS = 4000
    # Owner, 2026-11-29 («Да, встраивай»): a planned session swap. Live re-reads the whole call on
    # every pass, its audio included: the caller's and the model's own voice, which the line never
    # plays (Sulafat re-voices the text), each at the audio price. After a save of the list, once
    # a pass read this many tokens and the call is quiet, the core opens a fresh session and gives
    # it the call so far as text and the list as saved (swap_event). Voice stand 2026-11-29, the
    # same call in a row: 17-19 cents a minute as now, 10-12 with the swap, the order and the checks
    # no worse. The CRM names the threshold (swapTokens); none or out of range: no swap.
    SWAP_TOKENS_RANGE = (6000, 100000)
    SWAP_MAX = 8
    SWAP_LOOKUPS = 3
    SWAP_CONTROL = ("TECHNICAL CONTEXT. This phone call is already in progress and goes on in this session: the "
                    "conversation so far is given to you as its turns, and every turn of yours was already spoken "
                    "aloud. Never greet, introduce yourself or name the company again, never repeat or re-read "
                    "anything, never mention this. ")
    # Owner, 2026-10-23: ~99% of these calls are Azerbaijani. Without a hint
    # the provider re-detects the language of every short phone turn; measured
    # against the live API on 8 kHz mu-law audio, two-word Azerbaijani turns
    # came back as Japanese, Korean, Spanish or Italian. Pinned per session,
    # so a replacement session after recovery gets the same hint. Explicit
    # language switching is still handled by the core's language policy.
    TRANSCRIPTION_LANGUAGES = ("az-AZ",)
    # The agent's own voice, 2026-10-23 call: one provider session, no
    # recovery, yet the voice changed after a turn transcribed as Turkish.
    # Unpinned, the provider picks the spoken language and accent per turn.
    # Accepted by gemini-3.8-live (voice Sulafat) on 2026-10-23.
    SPEECH_LANGUAGE = "az-AZ"
    # Owner, 2026-10-23, of Sulafat with the pin: "голос ужасный, акцент
    # провинциальный". The CRM may name another prebuilt voice and turn the
    # spoken-language pin off for this pilot, so choosing by ear needs no
    # station install. Anything outside this list keeps the station's voice.
    VOICES = frozenset({
        "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
        "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi",
        "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird",
        "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
    })
    # Order words only: units, forms and packaging. Medicine names are left
    # out on purpose: a hard-coded list here would drift from the catalog.
    # Owner, 2026-11-22 («Давай» on the plan; docs/voice-agents-per-number.md,
    # stage 3): the phone agent of an organization without a catalog — a
    # clinic, a salon — takes this same branch for its rules, its TTS voice and
    # its spend, but its tools are not the pharmacy's. Which tools a call has
    # is the CRM's to say: a session of this variant names them, each call of
    # one goes back to the CRM as action "tool", and the CRM's answer is what
    # the model reads. The station only bounds what it forwards. A new
    # scenario is then a CRM change, not another core install.
    AGENT_VARIANT = "agent_tools"
    AGENT_MAX_TOOLS = 8
    AGENT_TOOL_NAME = re.compile(r"^[a-z][a-z0-9_]{2,39}$")
    AGENT_DECLARATION_MAX_CHARS = 1500
    AGENT_ARGS_MAX_CHARS = 1000
    AGENT_RESULT_MAX_CHARS = 2000
    # A booking checks the host's calendar, up to 8 s in the CRM; the caller
    # hears the wait filler after FILLER_AFTER_SECONDS meanwhile.
    AGENT_TOOL_TIMEOUT_SECONDS = 9
    TRANSCRIPTION_VOCABULARY = (
        "qutu", "ədəd", "ampula", "flakon", "şam", "tablet", "həb", "kapsul", "sirop",
        "suspenziya", "damcı", "sprey", "məlhəm", "krem", "gel", "toz", "paket", "blister",
        "şpris", "məhlul", "milliqram", "mikroqram", "millilitr", "qram", "beynəlxalq vahid",
        "film örtüklü",
        # 2026-10-25 live call: "ampula" came back as "анкетирование". Callers
        # in Baku say the form in Russian as often as in Azerbaijani.
        "ампулы", "таблетки", "капсулы", "свечи", "суппозитории", "сироп", "капли",
        "мазь", "гель", "крем", "спрей", "саше", "флакон", "упаковка", "коробка", "штук",
        # 2026-10-31 live call: "ləğv edin" came back as "Çox sağ olun".
        "ləğv", "ləğv edin", "sifarişi ləğv edin", "отмените", "отменить заказ",
        # 2026-11-03 live call: with only the cancel phrase hinted, "Sifarişi
        # təsdiq edin" came back as "Sifarişi ləğv edin". Hint both alike.
        "təsdiq", "təsdiq edin", "sifarişi təsdiq edin", "təsdiqləyirəm", "подтверждаю", "подтвердите",
    )

    @staticmethod
    def endpoints(runtime_url, token):
        """The line's CRM addresses, derived only from the pinned runtime URL."""
        parsed = urllib.parse.urlsplit(runtime_url)
        if (parsed.scheme != "https" or parsed.hostname != "app.leaddrivecrm.org"
                or parsed.port not in (None, 443) or parsed.username or parsed.password
                or parsed.path != "/api/internal/voice-agent/runtime-config"
                or parsed.query or parsed.fragment or not token):
            raise ZeytunPilotUnavailable("pilot_transport_unavailable")
        return (urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "/api/internal/voice-agent/pharmacy-inbound", "", "")),
                urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "/api/internal/asterisk/call-lifecycle", "", "")))

    def __init__(self, runtime_url, token, call_id, request=None, clock=None, announce_answered=None, spool=None,
                 utterances=None, post_utterance=None):
        self.url, self.lifecycle_url = self.endpoints(runtime_url, token)
        self.call_id = str(uuid.UUID(call_id))
        self.token = token
        self.clock = clock or time.time
        self.request = request or self._request
        self.announce_answered = announce_answered or self._announce_answered
        # Where a save waits when the CRM does not answer it (ZeytunOrderSpool).
        self.spool = spool
        self.order_seq = 0
        # The call's order number once the CRM has given it (one order per call).
        self.order_number = None
        # The order as the station holds it (held_lines): every save is merged into it, and it is what goes to
        # the CRM, into a fresh session after a drop (zeytun_restore_note) and into a planned swap (swap_note).
        self.last_lines = []
        # What the caller and the agent said since the previous save: a line leaves the order only by these words.
        self.said_since_save = []
        self.lock = threading.Lock()
        self.pending = {}
        self.workers = threading.BoundedSemaphore(2)
        self.seen = set()
        self.expires = 0
        self.active = False
        self.prices = {}
        # Each candidate's name as the lookups gave it, and the lines left out for a count nobody said (count_said).
        self.labels = {}
        self.count_asked = {}
        self.closing = None
        self.voice = None
        self.pin_language = True
        self.tts_voice = None
        self.tts_model = None
        self.tts_style = None
        self.relay = None
        self.vocabulary = ()
        self.transfer_phrase = None
        self.cancel_phrase = None
        # None on the pharmacy line. On a phone agent's call (AGENT_VARIANT):
        # the declarations the CRM's session named, by tool name.
        self.agent_tools = None
        # The sliding window the CRM named for this call (context_window()); None: Google's default.
        self.window = None
        # The CRM marked the session lean: the line's rules alone, and the short language note.
        self.lean = False
        # The planned swap (SWAP_*): the CRM's threshold, a save since the last swap, the last pass's size.
        self.swap_tokens = None
        self.swap_ready = False
        self.swaps = 0
        self.last_prompt_tokens = 0
        self.last_pharmacy = None
        # The last lookups with candidates, as the model saw them: a swap gives them to the fresh session
        # (2026-11-29: a line whose variant was still being chosen was lost across a swap without them).
        self.recent_lookups = collections.deque(maxlen=self.SWAP_LOOKUPS)
        # Once the CRM cancelled the call's order, no list of it is sent again.
        self.cancelled = False
        # What the caller said since the agent last asked CANCEL_QUESTION
        # (None: not asked, or the answer was already used).
        self.cancel_answer = None
        # When the caller's first plain yes was heard (CANCEL_ASK_AGAIN), or None.
        self.cancel_yes_at = None
        # Asked again, the caller went on ordering: from there only the word itself cancels (line stand 2027-01-01,
        # the same click: «iki qutu», «sirop», and a later «Bəli» about a product was the second yes).
        self.cancel_needs_word = False
        self.model_turn_text = ""
        # The agent's last finished turn, lower case: what the caller is answering (caller_ends_order).
        self.last_agent_turn = ""
        self.cancel_asked_this_turn = False
        # What the caller said, as Live heard it (time, text), and when the agent's last turn ended:
        # after the closing, the station decides whether the caller ordered more (adds_to_order).
        self.heard_log = collections.deque(maxlen=self.HEARD_LOG_SIZE)
        self.turn_done_at = None
        # How many lookups of this call were answered pharmacy_first with no words of the caller to judge
        # (lookup_answers_which_pharmacy).
        self.pharmacy_unheard = 0
        # One save in flight to the CRM at a time: two first saves of a call sent side by side would
        # both create its order (the CRM's create is not a lock), and the second would fail.
        self.send_lock = threading.Lock()
        # Set by the core: called with the phrase once the CRM took the transfer.
        self.on_transfer = None
        # Set by the core: the station journal (zeytun_cancel status=...).
        self.log = lambda status, **fields: None
        # Set by the core: other station journal lines (event name, fields).
        self.log_event = lambda event, **fields: None
        # Set by the core: called when a lookup has run FILLER_AFTER_SECONDS.
        self.on_wait = None
        # Plan task 17, step 2: the conversation so far, for the CRM's second reader (listen).
        self.listening = False
        self.dialog = []
        self.listen_seq = 0
        self.listen_busy = False
        self.listen_again = False
        self.listen_failures = 0
        # The second ear (utterance_edge): on once the CRM's session asks for
        # it ("utterance": true), so a CRM without the action never gets one.
        # ZEYTUN_UTTERANCE_ENABLED=0 is the station's emergency off switch.
        self.utterance_switch = (os.environ.get("ZEYTUN_UTTERANCE_ENABLED") != "0") if utterances is None else bool(utterances)
        self.utterances = False
        self.post_utterance = post_utterance or self._post_utterance
        self.utterance_lock = threading.Lock()
        self.utterance = None
        self.utterance_cut = False
        # The frames before a phrase opens (#1342): the station's detector opens
        # it ~280 ms into the word, and Chirp heard "Lumi 600" for "Fluimucil
        # 600", "hansı…" for "Paracetamol hansı…". 480 ms, as the core's own
        # lookback for the provider (GEMINI_LIVE_GATED_LOOKBACK_FRAMES).
        self.utterance_lookback = collections.deque(maxlen=self.UTTERANCE_LOOKBACK_FRAMES)
        self.utterance_seq = 0
        self.utterance_busy = False

    # At the top of each minute the CRM answered in 1-4 s (measured 2026-10-28,
    # the hour a call was hung up for a 2 s deadline). A lookup that times out
    # tells the caller the catalog is unavailable, and a failed answer ACK ends
    # the AI call before its greeting, so neither may be shorter than that.
    LOOKUP_TIMEOUT_SECONDS = 4
    FILLER_AFTER_SECONDS = 1.0
    # A list dictated in one breath is that many lookups in one batch. Owner's call
    # 2026-11-29 (ed7314bd): after a 12 s phrase the station ended the AI leg on the
    # model's tool calls (more than four at once was "invalid") and the caller sat in
    # silence. A batch this long is taken whole; what is beyond it is answered "busy".
    MAX_TOOL_BATCH = 16
    # Two requests at a time go to the CRM. The rest of a batch waits its turn this
    # long instead of being refused at once: of four lookups in one go two came back
    # "search_busy" and the agent told the pharmacy it could not find them.
    WORKER_WAIT_SECONDS = 6.0
    ANSWER_ACK_TIMEOUT_SECONDS = 5

    def _request(self, body):
        # The first session also builds the pinned catalog once. Keep that
        # cold start separate from the shorter deadline for spoken lookups.
        action = body.get("action")
        return self._post_json(self.url, body, timeout=5 if action == "session" else 6 if action in ("order", "transfer", "cancel")
                               else self.AGENT_TOOL_TIMEOUT_SECONDS if action == "tool" else self.LOOKUP_TIMEOUT_SECONDS)

    def _post_json(self, url, body, timeout=2):
        return zeytun_post_json(url, self.token, body, timeout)

    # Owner, 2026-11-04 (task 6 of docs/zeytun-line-recognition-plan.md, PR
    # #1318): with Google Chirp's text of the same phrase the search found
    # 84 % of the names instead of 71 %. The core hands the bridge each caller
    # phrase, activityStart to activityEnd, as the 8 kHz PCM16 the provider
    # gets before its resample, without the lookback; the CRM transcribes it
    # and searches with that text as well. Nothing here waits on the CRM: one
    # phrase is in flight per call, the next one while it is is not sent, and
    # a CRM that does not know the action (400/404) is not asked again on this
    # call, nor one that answers "off". The journal says how it went, never
    # what was said.
    UTTERANCE_RATE = 8000
    UTTERANCE_MAX_BYTES = 8000 * 2 * 15
    UTTERANCE_MIN_BYTES = 8000 * 2 // 5  # under 0.2 s is a click, not a phrase
    UTTERANCE_TIMEOUT_SECONDS = 3
    UTTERANCE_LOOKBACK_FRAMES = 24  # 20 ms frames

    def _post_utterance(self, body):
        req = urllib.request.Request(self.url, data=json.dumps(body, separators=(",", ":")).encode("ascii"),
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"}, method="POST")
        with ZEYTUN_HTTP.open(req, self.UTTERANCE_TIMEOUT_SECONDS) as response:
            raw = response.read(32768)
        try:
            return json.loads(raw)
        except ValueError:
            return None

    def utterance_audio(self, pcm):
        """Every caller frame, on the audio thread: kept only inside a phrase, at most 15 s of it."""
        if not self.utterances:
            return
        with self.utterance_lock:
            phrase = self.utterance
            if phrase is None:
                self.utterance_lookback.append(bytes(pcm))
                return
            room = self.UTTERANCE_MAX_BYTES - len(phrase)
            if len(pcm) > room:
                self.utterance_cut = True
            if room > 0:
                phrase.extend(pcm[:room])

    def utterance_edge(self, opened, pcm=b""):
        """activityStart (True, with its first frame) or activityEnd (False) of a caller phrase."""
        if self.relay is not None:
            (self.relay.caller_spoke if opened else self.relay.caller_done)()
        if not self.utterances:
            return
        with self.utterance_lock:
            if opened:
                # A phrase still open here was cut by a session the core
                # replaced; its audio is not sent, and never twice. The core
                # hands the opening frame to utterance_audio first, so it is
                # the lookback's last frame already: never added twice.
                frames = list(self.utterance_lookback)
                self.utterance_lookback.clear()
                if pcm and (not frames or frames[-1] != pcm):
                    frames.append(bytes(pcm))
                audio = b"".join(frames)
                self.utterance = bytearray(audio[:self.UTTERANCE_MAX_BYTES])
                self.utterance_cut = len(audio) > self.UTTERANCE_MAX_BYTES
                return
            phrase, cut, self.utterance = self.utterance, self.utterance_cut, None
            self.last_phrase_rms = audioop.rms(bytes(phrase[:len(phrase) // 2 * 2]), 2) if phrase else 0
            if phrase is None:
                return
            self.utterance_seq += 1
            seq = self.utterance_seq
            seconds = round(len(phrase) / (2.0 * self.UTTERANCE_RATE), 2)
            status = None
            if not self.active or self.clock() >= self.expires:
                status = "expired"
            elif len(phrase) < self.UTTERANCE_MIN_BYTES:
                status = "short"
            elif self.utterance_busy:
                status = "busy"
            else:
                self.utterance_busy = True
        if status is not None:
            self._utterance_log(status=status, seq=seq, seconds=seconds)
            return
        body = {"action": "utterance", "callId": self.call_id, "seq": seq,
                "audio": base64.b64encode(bytes(phrase)).decode("ascii")}
        try:
            threading.Thread(target=self._send_utterance, args=(body, seconds, cut),
                             name="zeytun-utterance", daemon=True).start()
        except Exception:
            with self.utterance_lock:
                self.utterance_busy = False
            self._utterance_log(status="no_thread", seq=seq, seconds=seconds)

    def _utterance_log(self, **fields):
        # Called on the audio thread too: a journal failure never reaches the call.
        try:
            self.log_event("zeytun_utterance", **fields)
        except Exception:
            pass

    def _send_utterance(self, body, seconds, cut):
        sent = time.monotonic()
        status = "ok"
        try:
            answer = self.post_utterance(body)
            said = answer.get("status") if isinstance(answer, dict) else None
            if said == "off":
                # No key at the CRM, or not a line call: nothing to hear.
                self.utterances = False
                status = "off"
            elif said == "busy":
                status = "crm_busy"
        except Exception as error:
            status = zeytun_failure(error)
            if isinstance(error, urllib.error.HTTPError) and error.code in (400, 404):
                # A CRM without the action (or with another schema) refuses
                # every phrase alike: stop asking for the rest of the call.
                self.utterances = False
        finally:
            with self.utterance_lock:
                self.utterance_busy = False
        self._utterance_log(status=status, seq=body["seq"], seconds=seconds, cut=cut,
                            ms=round((time.monotonic() - sent) * 1000))

    def _announce_answered(self):
        # This bridge is opened only after accepting the call's AudioSocket.
        # Report that actual media observation; do not wait for the 10s AGI
        # spool timer and do not change Answer-to-AudioSocket dialplan timing.
        body = {"eventId": str(uuid.uuid5(uuid.NAMESPACE_URL, "zeytun-inbound-media:" + self.call_id)),
                "callId": self.call_id, "state": "answered",
                "occurredAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.clock()))}
        result = self._post_json(self.lifecycle_url, body, timeout=self.ANSWER_ACK_TIMEOUT_SECONDS)
        return isinstance(result, dict) and result.get("success") is True

    # As the provider names a token; nothing else goes into the Live URL.
    LIVE_TOKEN = re.compile(r"^auth_tokens/[A-Za-z0-9._-]{8,400}$")

    def take_live_token(self, value):
        """A session answer without its `liveToken`; the token is kept when it is one.
        The rest of the answer is read exactly as before, so a session with a token and
        one without are told apart by nothing else."""
        if not isinstance(value, dict) or "liveToken" not in value:
            return value
        token = value["liveToken"]
        if isinstance(token, str) and self.LIVE_TOKEN.match(token):
            with self.lock:
                self.live = {"token": token, "refused": False}
        return {key: item for key, item in value.items() if key != "liveToken"}

    def take_speech_token(self, value):
        """A session answer without its `speechToken`; the token and its project are kept when
        they are what they should be. The rest of the answer is read exactly as before."""
        if not isinstance(value, dict) or "speechToken" not in value:
            return value
        speech = value["speechToken"]
        if isinstance(speech, dict) and set(speech) == {"project", "token"}:
            project, token = speech["project"], speech["token"]
            if (isinstance(project, str) and ZeytunGeminiTts.VERTEX_PROJECT.match(project)
                    and isinstance(token, str) and ZeytunGeminiTts.OWN_TOKEN.match(token)):
                with self.lock:
                    self.speech_own = (project, token)
        return {key: item for key, item in value.items() if key != "speechToken"}

    CHAIN_HOST = re.compile(r"^(?=.{1,253}$)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$")
    CHAIN_PASS = re.compile(r"^[0-9a-f-]{36}\.[0-9]{10}\.[0-9a-f]{64}$")

    def take_live_chain(self, value):
        """A session answer without its `liveChain`; the service is kept when every part of it
        is what it should be. The rest of the answer is read exactly as before."""
        if not isinstance(value, dict) or "liveChain" not in value:
            return value
        chain = value["liveChain"]
        if isinstance(chain, dict) and set(chain) == {"host", "port", "certSha256", "pass"}:
            host, port, cert, call_pass = chain["host"], chain["port"], chain["certSha256"], chain["pass"]
            if (isinstance(host, str) and self.CHAIN_HOST.match(host) and type(port) is int and 1024 <= port <= 65535
                    and isinstance(cert, str) and re.fullmatch(r"[0-9a-f]{64}", cert)
                    and isinstance(call_pass, str) and self.CHAIN_PASS.match(call_pass)):
                with self.lock:
                    self.chain = {"host": host, "port": port, "cert": cert, "pass": call_pass, "refused": False, "failed": 0}
        return {key: item for key, item in value.items() if key != "liveChain"}

    def take_live_model(self, value):
        """A session answer without its `liveModel`; only the one model this station knows is kept."""
        if not isinstance(value, dict) or "liveModel" not in value:
            return value
        if value["liveModel"] == ZEYTUN_NEW_LIVE_MODEL:
            self.new_model = True
        return {key: item for key, item in value.items() if key != "liveModel"}

    def new_live_model(self):
        """The CRM listed this call for the new model, and the call has not gone back to the older one."""
        return bool(self.__dict__.get("new_model")) and not self.__dict__.get("fell_back")

    def fall_back(self):
        """From here to the end of the call: the older model, voiced by the station."""
        self.fell_back = True
        self.last_prompt_tokens = 0
        self.swap_tokens = self.__dict__.get("swap_kept")
        relay = self.relay
        if relay is not None:
            relay.own_voice = False

    def live_chain(self):
        """Our own voice service for this call; None — the provider, or a call the service failed for good."""
        chain = self.__dict__.get("chain")
        return chain if chain and not chain["refused"] else None

    CHAIN_DROPS = 3

    def live_chain_refused(self, gone=False):
        """The service dropped the call: its next session is opened there again, three drops at most; `gone` —
        it does not open at all. True when there was a service to give up or to ask again."""
        with self.lock:
            chain = self.__dict__.get("chain")
            if not chain or chain["refused"]:
                return False
            chain["failed"] += 1
            chain["refused"] = gone or chain["failed"] >= self.CHAIN_DROPS
        return True

    def live_chain_lost(self):
        """This call was our own service's and the service is gone: nobody else may hold it."""
        chain = self.__dict__.get("chain")
        return bool(chain and chain["refused"])

    def speech_token(self):
        """The organization's own project and the CRM's token for this call's voice; None —
        the station's own account."""
        return self.__dict__.get("speech_own")

    def live_token(self):
        """The CRM's token for this call's Live sessions; None — the station's own key."""
        live = self.__dict__.get("live")
        return live["token"] if live and not live["refused"] else None

    def live_token_refused(self):
        """The provider did not take the token: every Live session of the call from now on
        is opened with the station's own key. True when there was a token to give up."""
        with self.lock:
            live = self.__dict__.get("live")
            if not live or live["refused"]:
                return False
            live["refused"] = True
        return True

    def auth_usage(self):
        """For the call's result: its conversation ran on the CRM's token from the first
        session to the last. None — the station's key, or a call that fell back to it."""
        return {"auth": "token"} if self.live_token() else None

    def open(self):
        try:
            value = self.take_live_model(self.take_live_chain(self.take_speech_token(self.take_live_token(
                self.request({"action": "session", "callId": self.call_id})))))
            if value == {"enabled": False}:
                return None
            if value == {"enabled": False, "status": "awaiting_answered"}:
                if not self.announce_answered():
                    raise ValueError()
                # Exactly one new authorization after the lifecycle ACK. A
                # closed/revoked/still-unanswered call stops; no AAC fallback.
                value = self.take_live_model(self.take_live_chain(self.take_speech_token(self.take_live_token(
                self.request({"action": "session", "callId": self.call_id})))))
            if (not isinstance(value, dict) or value.get("enabled") is not True
                    or value.get("variant") not in ("pharmacy_inbound_preview", self.AGENT_VARIANT)):
                raise ValueError()
            agent = value.get("variant") == self.AGENT_VARIANT
            # Read before anything of the session is kept: a tool list the
            # station cannot bound refuses the whole session.
            agent_tools = self.agent_declarations(value.get("tools")) if agent else None
            prompt, opening, seconds = value.get("prompt"), value.get("opening"), value.get("maxSeconds")
            if (not isinstance(prompt, str) or not 1 <= len(prompt) <= self.MAX_PROMPT_CHARS
                    or not isinstance(opening, str) or not 1 <= len(opening) <= 500
                    or type(seconds) is not int or not 30 <= seconds <= self.MAX_CALL_SECONDS):
                raise ValueError()
            # Server's ceiling is bounded again locally; the core counts it from
            # AudioSocket connect. Never parse a model-supplied expiry or URL.
            closing = value.get("closing")
            if closing is not None and (not isinstance(closing, str) or not 3 <= len(closing) <= 120):
                raise ValueError()
            # The pharmacy's transfer and cancel are its own tools: not a phone agent's.
            transfer, cancel = (None, None) if agent else (value.get("transfer"), value.get("cancel"))
            for phrase in (transfer, cancel):
                if phrase is not None and (not isinstance(phrase, str) or not 3 <= len(phrase) <= 120):
                    raise ValueError()
            voice, pin = value.get("voice"), value.get("pinSpeechLanguage")
            self.window = self.context_window_of(value.get("contextWindow"))
            self.lean = not agent and value.get("lean") is True
            # The new model re-reads the conversation from its cache: it runs without the planned swap, which is
            # kept for the older model, should the call go back to it (fall_back) — without it a minute costs more.
            self.swap_kept = None if agent else self.swap_tokens_of(value.get("swapTokens"))
            self.swap_tokens = None if self.new_live_model() else self.swap_kept
            self.expires = self.clock() + seconds
            self.active = True
            self.utterances = self.utterance_switch and not agent and value.get("utterance") is True
            # The CRM's second reader keeps the order from the conversation (plan task 17): only when it says so.
            self.listening = (not agent and value.get("listen") is True
                              and os.environ.get("ZEYTUN_LISTEN_ENABLED") != "0")
            self.agent_tools = agent_tools
            self.closing = closing
            self.transfer_phrase = transfer
            self.cancel_phrase = cancel
            self.voice = voice if voice in self.VOICES else None
            self.pin_language = pin is not False
            # Owner, 2026-10-23: "эту ставь" - the gemini-3.8-flash-tts voice.
            # Only a known model and voice switch the relay on; anything else
            # keeps the model's own voice, never a guessed one.
            # 2026-10-25 live call: "Sopharma" was transcribed "суппозитории".
            # The CRM sends the catalog's manufacturer words; only short
            # printable words are taken, and the base list always comes first.
            words = value.get("vocabulary")
            if isinstance(words, list):
                self.vocabulary = tuple(dict.fromkeys(
                    w.strip() for w in words[:400]
                    if isinstance(w, str) and 2 <= len(w.strip()) <= 40 and w.isprintable()))
            speech = value.get("speech")
            if (isinstance(speech, dict) and speech.get("engine") == "tts"
                    and speech.get("model") in ZeytunGeminiTts.MODELS and speech.get("voice") in self.VOICES):
                self.tts_model, self.tts_voice = speech["model"], speech["voice"]
                # How the voice speaks, never what it says: plain words only.
                style = speech.get("style")
                if (isinstance(style, str) and 1 <= len(style.strip()) <= 400 and style.isprintable()
                        and not re.search(r"[<>\[\]{}]", style)):
                    self.tts_style = style.strip()
            # The opening is the agent's first turn, and the station plays it itself: the model's turns are
            # followed from the first answer on (note_content). What the caller answers first is an answer to it.
            with self.lock:
                if not self.last_agent_turn:
                    self.last_agent_turn = " ".join(opening.lower().split())
                # The CRM's reader reads the conversation from its first words: without the opening it does not
                # see that the caller's first reply answers «which pharmacy?» (stand 2026-12-13, call u-new-1:
                # it added «Mezim 15 ədəd» from that reply).
                if self.listening and not self.dialog:
                    self._dialog_add("agent", opening + " ")
            return {"prompt": prompt, "opening": opening, "maxSeconds": seconds, "closing": closing, "transfer": transfer,
                    "cancel": cancel}
        except Exception:
            raise ZeytunPilotUnavailable("pilot_session_unavailable") from None

    def tools(self):
        if not self.active or self.clock() >= self.expires:
            raise ZeytunPilotUnavailable("pilot_expired")
        # gemini-3.8-live runs a tool asynchronously unless it is declared
        # BLOCKING (src/lib/ai/voice/gemini-live.ts, measured 2026-10-08): the
        # model said "checking" and, with the result in, waited for the caller
        # to speak — 28 s of silence on the owner's call 2026-10-30.
        declarations = self._declarations()
        for group in declarations:
            for declaration in group["functionDeclarations"]:
                declaration["behavior"] = "BLOCKING"
        return declarations

    @classmethod
    def agent_declarations(cls, value):
        """The tools a phone agent's session names, by name: only a name, a description
        and a parameter schema of bounded size are kept. Raises ValueError on anything else."""
        if not isinstance(value, list) or len(value) > cls.AGENT_MAX_TOOLS:
            raise ValueError()
        tools = {}
        for item in value:
            if not isinstance(item, dict) or set(item) - {"name", "description", "parameters"}:
                raise ValueError()
            name, description, parameters = item.get("name"), item.get("description"), item.get("parameters")
            if (not isinstance(name, str) or not cls.AGENT_TOOL_NAME.match(name) or name in tools
                    or not isinstance(description, str) or not 1 <= len(description) <= 400
                    or not isinstance(parameters, dict) or parameters.get("type") != "OBJECT"):
                raise ValueError()
            declaration = {"name": name, "description": description, "parameters": parameters}
            if len(json.dumps(declaration, ensure_ascii=False, separators=(",", ":"))) > cls.AGENT_DECLARATION_MAX_CHARS:
                raise ValueError()
            tools[name] = declaration
        return tools

    def _declarations(self):
        if self.agent_tools is not None:
            # A copy: tools() marks each declaration BLOCKING. No tool, no group.
            declarations = json.loads(json.dumps(list(self.agent_tools.values())))
            return [{"functionDeclarations": declarations}] if declarations else []
        # Short on purpose (owner, 2026-11-04: «мне нужна оптимизация»): these
        # are sent with every turn of the call; how to talk is the CRM's
        # prompt, here only what each tool does and what its answers mean.
        return [{"functionDeclarations": [{"name": self.NAME,
            "description": "Search Zeytun's catalog by exactly one key. Candidates are unverified; listPrice is for one unit (per). pharmacy_first: the words you looked up were the caller's answer to which pharmacy, with no quantity: a pharmacy's name, not a product. Write nothing from them and never call them not found or unavailable; take the pharmacy as said (ask again only if unclear) and ask what to order.",
            "parameters": {"type": "OBJECT", "properties": {
                key: {"type": "STRING", "description": description}
                for key, description in {
                    "text": "Name and details as spoken, at most 240 characters.",
                    "itemCode": "Code the caller said.",
                    "barcode": "Barcode the caller said.",
                    "externalId": "From an earlier lookup.",
                }.items()}}},
            {"name": self.TOTAL_NAME,
             "description": "Exact total of lines looked up in this call with listPrice. Read back only what it returns.",
             "parameters": {"type": "OBJECT", "properties": {"lines": {"type": "ARRAY", "items": {"type": "OBJECT",
                 "properties": {"externalId": {"type": "STRING"},
                                "quantity": {"type": "INTEGER", "description": "Whole units, in listPrice.per."},
                                "unit": {"type": "STRING"}},
                 "required": ["externalId", "quantity", "unit"]}}}, "required": ["lines"]}},
            {"name": self.SAVE_NAME,
             "description": "Save the whole list so far, resolved or not: after every line that is settled, and once more with final true when the caller has nothing to add. An ordinary save returns recorded: say nothing. Only the final save returns saved with orderNumber, or queued. not_finished: the caller has not said the order is complete (a dropped product is not written): ask what else to add. countNeeded: lines NOT written, the caller said their strength and not how many: ask how many of each now.",
             "parameters": {"type": "OBJECT", "properties": {"lines": {"type": "ARRAY", "items": {"type": "OBJECT",
                 "properties": {"externalId": {"type": "STRING", "description": "Omit if unresolved."},
                                "quantity": {"type": "INTEGER", "description": "In the caller's unit."},
                                "unit": {"type": "STRING", "description": "The caller's unit: qutu, ədəd, flakon, ..."},
                                "spoken": {"type": "STRING", "description": "The caller's words, at most 160 characters."}},
                 "required": ["quantity", "unit", "spoken"]}},
                 "pharmacy": {"type": "STRING", "description": "As named, at most 120 characters."},
                 "final": {"type": "BOOLEAN", "description": "true only after the caller confirmed the whole order (təsdiq edin, bu qədər); never per line. Only a final order goes to the pharmacy on WhatsApp."}},
                 "required": ["lines"]}}] + ([
            {"name": self.TRANSFER_NAME,
             "description": "Only when the caller asks for a person. transferring: say exactly its say text, then nothing. unavailable: no manager now; keep taking the order.",
             "parameters": {"type": "OBJECT", "properties": {}}}] if self.transfer_phrase else []) + ([
            {"name": self.CANCEL_NAME,
             "description": "Cancel the whole order, only after the caller asked to cancel (ləğv, отмена) and said yes to \"Sifarişi ləğv edək?\". təsdiq or подтверждаю confirms the order: finish it, never ask about cancelling. cancelled: say its say text, then the closing. ask_again: nothing is cancelled yet; say exactly its say text and wait. not_confirmed: the order stays; say so. not_cancelled: it is with the manager already.",
             "parameters": {"type": "OBJECT", "properties": {}}}] if self.cancel_phrase else [])}]

    @classmethod
    def context_window_of(cls, value):
        """The CRM's sliding window as Google's ContextWindowCompressionConfig, or None.
        A cost knob, so a value the station cannot bound is ignored, never a refused call."""
        if not isinstance(value, dict) or set(value) - {"triggerTokens", "targetTokens"}:
            return None
        trigger, target = value.get("triggerTokens"), value.get("targetTokens")
        low, high = cls.CONTEXT_TRIGGER_TOKENS
        if (type(trigger) is not int or type(target) is not int or not low <= trigger <= high
                or not cls.CONTEXT_TARGET_MIN_TOKENS <= target < trigger):
            return None
        return {"triggerTokens": trigger, "slidingWindow": {"targetTokens": target}}

    def language_note(self):
        """The note before a caller turn of a lean session, as the core's own one is sent; None otherwise."""
        if not self.lean:
            return None
        return {"clientContent": {"turns": [{"role": "user", "parts": [{"text": self.LEAN_LANGUAGE_NOTE}]}],
                                  "turnComplete": False}}

    @classmethod
    def swap_tokens_of(cls, value):
        """The CRM's swap threshold, or None: a value the station cannot bound is ignored, never a refused call.
        ZEYTUN_SWAP_ENABLED=0 switches the swap off at the station whatever the CRM says."""
        low, high = cls.SWAP_TOKENS_RANGE
        if type(value) is not int or not low <= value <= high or os.environ.get("ZEYTUN_SWAP_ENABLED") == "0":
            return None
        return value

    def swap_wanted(self):
        """The call should move to a fresh session at its next quiet moment: the core keeps a spare ready while
        this holds. Only after a save of the list since the last swap (so the list it carries is the list), once a
        pass read swap_tokens, never on a call that cancelled its order, at most SWAP_MAX times."""
        with self.lock:
            return bool(self.swap_tokens and self.agent_tools is None and self.swap_ready and not self.cancelled
                        and self.swaps < self.SWAP_MAX and self.last_prompt_tokens >= self.swap_tokens)

    def swap_due(self):
        """The core asks this while the call is quiet: swap now? As swap_wanted, and no tool in flight. A lookup in
        flight only delays the swap: pharmacy 443 dictates, and every phrase is a lookup — the spare thrown away on
        each one was never there at the quiet moment (call e92a3909, 2026-12-15: 35 spares, one swap)."""
        with self.lock:
            pending = bool(self.pending)
        return self.swap_wanted() and not pending

    # Line stand 2026-11-29: the model saves the list once, at the end, on most calls, so a swap that
    # waits for a save never came. Once the call is big enough and quiet, the station asks for one
    # silent save first (the core's own restore asks the same, zeytun_restore_note); the swap follows it.
    SWAP_SAVE_REQUEST = ("[Phone app note, not the caller's speech: call save_order_list now, once, with the whole order "
                         "list confirmed so far and final false, keeping every externalId. Say nothing at all, before or "
                         "after it. If no line was confirmed yet, do nothing and say nothing.]")

    def swap_save_due(self):
        """No save since the last swap and a pass read swap_tokens: ask for one silent save, once per swap."""
        with self.lock:
            return bool(self.swap_tokens and self.agent_tools is None and not self.swap_ready and not self.cancelled
                        and not self.pending and self.swaps < self.SWAP_MAX and not getattr(self, "swap_save_asked", False)
                        and self.last_prompt_tokens >= self.swap_tokens)

    def swap_save_request(self):
        with self.lock:
            self.swap_save_asked = True
        return {"clientContent": {"turns": [{"role": "user", "parts": [{"text": self.SWAP_SAVE_REQUEST}]}],
                                  "turnComplete": True}}

    def swap_done(self):
        with self.lock:
            self.swap_ready = False
            self.swap_save_asked = False
            self.swaps += 1
            self.last_prompt_tokens = 0
            return self.swaps

    def remember_lookup(self, args, result):
        """A lookup that found candidates, kept for the swap note; a promotions list or an empty answer is not."""
        candidates = result.get("candidates") if isinstance(result, dict) else None
        text = args.get("text") if isinstance(args, dict) else None
        if not candidates or result.get("mode") == "pharmacy_history" or (
                isinstance(text, str) and text.lower().lstrip().startswith("promotions:")):
            return
        query = {key: args[key] for key in ("text", "itemCode", "barcode", "externalId") if key in args}
        with self.lock:
            self.recent_lookups.append({"query": query, "candidates": candidates})

    # Voice stand 2026-11-30 (b1) and 2026-12-01 (u3): the list a swap carries is the last save, and
    # that save is often older than the conversation — the model saves the lines settled so far and
    # then reads back the next one in the same breath (u3: saved Analgin, then «No-şpa ampula 10
    # qutu»), or reads one back on the fresh session before its next save (b1: Aspirin). Told only
    # that the saved lines "are settled", the fresh session's next save was that list plus the newest
    # line, and the line in between was gone (u3 even said «qeyd etdim» about it). The restore note
    # (zeytun_restore_note) already says the same thing: the list last saved, with what the
    # conversation confirmed after it. Not one of the calls without a swap lost a line this way.
    # Voice stand 2026-12-01 with this sentence: 9 calls with a swap (13 swaps), no line lost. The
    # saved lines keep the words they had ("settled"): one call, on a first wording without them,
    # read a settled line back with the next line's quantity; on this wording 0 of 8.
    SWAP_UNSAVED = ("That save can be older than the conversation: a product read back with its quantity in this call "
                    "and missing from this list is in the order too, only not saved yet, and the next save_order_list "
                    "adds it")

    def swap_note(self):
        """The note after the call so far: the last lookups and the list as last saved, with their externalIds,
        and what a line read back after that save is (SWAP_UNSAVED)."""
        with self.lock:
            lines = list(self.last_lines or [])
            pharmacy = self.last_pharmacy
            lookups = list(self.recent_lookups)
        listed = json.dumps([{key: line[key] for key in ("spoken", "quantity", "unit", "externalId") if key in line}
                             for line in lines], ensure_ascii=False, separators=(",", ":"))
        return (self.SWAP_CONTROL
                + ("The pharmacy is " + json.dumps(pharmacy, ensure_ascii=False) + ", already named: never ask it again. "
                   if pharmacy else "")
                + ("The last catalog lookups of this call, oldest first, as search_pharmacy_catalog returned them: "
                   + json.dumps(lookups, ensure_ascii=False, separators=(",", ":"))
                   + ". A product the conversation is still settling is chosen from these by its externalId. " if lookups else "")
                + "The order list saved so far, exactly as save_order_list last saved it: " + listed + ". These lines "
                "are settled: never ask about them again unless the caller changes one, and every later "
                "save_order_list keeps every one of them with its externalId. "
                + self.SWAP_UNSAVED + (", its externalId from the lookups above. " if lookups else ". ")
                + "Wait silently for the caller's next words and go on with the call by your instructions.")

    def context_window(self):
        """For the core's setup, on every session of the call (a resumed or restored one too)."""
        return json.loads(json.dumps(self.window)) if self.window else None

    def transcription(self):
        # Fields of AudioTranscriptionConfig (ai.google.dev/api/live); accepted
        # by gemini-3.1-flash-live-preview and gemini-3.8-live on 2026-10-23.
        if self.agent_tools is not None:
            # A phone agent's callers do not order medicines: only the CRM's own words, if any.
            words = list(self.vocabulary)[:1000]
            return {"languageCodes": list(self.TRANSCRIPTION_LANGUAGES), **({"customVocabulary": words} if words else {})}
        words = list(dict.fromkeys(self.TRANSCRIPTION_VOCABULARY + self.vocabulary))
        # More than 1000 entries is rejected by the provider (2026-10-23).
        return {"languageCodes": list(self.TRANSCRIPTION_LANGUAGES), "customVocabulary": words[:1000]}

    def speech_language(self):
        return self.SPEECH_LANGUAGE if self.pin_language else None

    def speech_voice(self):
        return self.voice

    @staticmethod
    def tts_vertex(environ=None):
        """The station's Vertex AI path for the TTS (task 9), from the service's
        environment: a drop-in EnvironmentFile, root-only. None: Gemini API only."""
        environ = os.environ if environ is None else environ
        project = (environ.get("ZEYTUN_TTS_VERTEX_PROJECT") or "").strip()
        key = (environ.get("ZEYTUN_TTS_VERTEX_KEY") or "").strip()
        return (project, key) if project and key else None

    def speech_relay(self, key, inject, speakable, alive, room=None, log=None, tts=None,
                     progress=None, recovering=None, ask=None, quiet=None, playing=None, rebuilt=None,
                     hang_up=None, closing=None):
        """The call's TTS relay, created once; None while the model speaks itself."""
        if self.tts_model is None:
            return None
        if self.relay is None:
            engine = tts or ZeytunGeminiTts(key, self.tts_model, self.tts_voice, style=self.tts_style,
                                            vertex=self.tts_vertex(), own=self.speech_token())
            self.relay = ZeytunSpeechRelay(engine, inject, speakable, alive, room=room, log=log,
                                           progress=progress, recovering=recovering, ask=ask, quiet=quiet,
                                           playing=playing, rebuilt=rebuilt, hang_up=hang_up, closing=closing)
            self.relay.own_voice = self.new_live_model()
            warm = getattr(engine, "warm", None)
            if warm is not None:
                warm()
            self.relay.prefetch_filler()
            if ZeytunSpeechRelay.THINK_ACK_SECONDS is not None:
                self.relay.prefetch_filler(ZEYTUN_THINK_ACK)
            if rebuilt is not None:
                self.relay.prefetch_filler(ZEYTUN_REPEAT_ASK)
        return self.relay

    @staticmethod
    def query(args):
        if not isinstance(args, dict) or len(args) != 1:
            return None
        key, value = next(iter(args.items()))
        if key not in {"text", "itemCode", "barcode", "externalId"} or not isinstance(value, str):
            return None
        if not value.strip() or len(value) > (240 if key == "text" else 512):
            return None
        if key == "externalId":
            try:
                if str(uuid.UUID(value)) != value.lower():
                    return None
            except ValueError:
                return None
        return {key: value}

    # Owner, 2026-11-04 («мне нужна оптимизация»): every answer stays in the
    # model's context and is billed again on every later turn and tool round
    # of the call (~300 tokens a lookup, a quarter of the text input). The
    # model sees only what the line's rules use; the CRM's safety flags are
    # still checked here (restricted, identityVerified) and never forwarded.
    @staticmethod
    def unavailable(status="catalog_unavailable"):
        return {"status": status, "candidates": []}

    @staticmethod
    def restricted(value):
        return (all(value.get(key) is False for key in ["canQuote", "canSubmitTo1c", "canResolveIdentity"])
                and value.get("requiresOperatorReview") is True)

    def safe_result(self, value, with_code=False):
        """The lookup as the model sees it; with_code keeps itemCode, for a lookup by code."""
        if isinstance(value, dict) and value.get("mode") == "pharmacy_history":
            return self.safe_history(value)
        if (not isinstance(value, dict) or value.get("mode") != "owner_inbound_preview"
                or value.get("customerVerified") is not False or not self.restricted(value)):
            return self.unavailable()
        candidates = value.get("candidates")
        count = value.get("candidateCount")
        # Five of the model's own words and up to two the second ear heard (alsoHeard).
        if not isinstance(candidates, list) or len(candidates) > 7 or type(count) is not int or not 0 <= count <= 50000:
            return self.unavailable()
        result = self.unavailable("candidates")
        result["candidateCount"] = count
        # How many earlier lookups of the call named this product (TS-1013, TS-1014: unstocked products spelled 3-4 times).
        searched = value.get("searchedBefore")
        if type(searched) is int and 1 <= searched <= 200:
            result["searchedBefore"] = searched
        for item in candidates:
            projected = self.candidate(item, with_code)
            if projected is None:
                return self.unavailable()
            heard = self.also_heard(item.get("alsoHeard"))
            if heard is not None:
                projected["alsoHeard"] = heard
            result["candidates"].append(projected)
        return result

    def candidate(self, item, with_code=False):
        """One catalog candidate as the model may see it, or None: then the whole answer is refused."""
        if not isinstance(item, dict) or item.get("identityVerified") is not False:
            return None
        projected = {}
        for key in ["externalId", "itemCode", "name", "nameAz"]:
            val = item.get(key)
            if key == "nameAz" and val is None:
                continue
            if not isinstance(val, str) or not 0 < len(val) <= 512:
                return None
            if key != "itemCode" or with_code:
                projected[key] = val
        price = self.list_price(item.get("listPrice"))
        if price is not None:
            # Checked whole (AZN, its date); the model reads amount and unit.
            projected["listPrice"] = {"amount": price["amount"], "per": price["per"]}
            with self.lock:
                if len(self.prices) < 256:
                    self.prices[projected["externalId"]] = (Decimal(price["amount"]), price["per"])
        with self.lock:
            if len(self.labels) < 512:
                self.labels[projected["externalId"].lower()] = (projected["name"], projected.get("nameAz", ""))
        stock = self.stock(item.get("stock"))
        if stock is not None:
            projected["stock"] = stock
        promotion = self.promotion(item.get("promotion"))
        if promotion is not None:
            projected["promotion"] = promotion
        # Task 11 (2026-11-06): the one variant of its name the calling pharmacy orders; only a plain true.
        if item.get("usual") is True:
            projected["usual"] = True
        # Owner's client, 2026-11-30: the AI answers a pharmacy that asks the expiry date. 1C's date for the
        # stock as the CRM writes it (YYYY-MM-DD) or nothing: anything else is dropped, the candidate kept.
        expiry = item.get("expiry")
        if isinstance(expiry, str) and self.EXPIRY.match(expiry):
            projected["expiry"] = expiry
        return projected

    EXPIRY = re.compile(r"^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$")

    # The CRM's second ear (#1321): the word Google Chirp heard where the
    # model heard another, so the agent can ask "Adexa or Adefa?". A short
    # plain word or nothing: anything else is dropped, the candidate kept.
    @staticmethod
    def also_heard(value):
        if (isinstance(value, str) and 1 <= len(value) <= 64 and value.strip()
                and all(c.isalpha() or c in "0123456789 -'." for c in value)):
            return value
        return None

    # «Как обычно» (owner, 2026-11-04; #1309): for "history:" the CRM answers
    # with the call's own pharmacy's last confirmed order. Each line is a
    # candidate of today's catalog with what was ordered; a product the
    # catalog no longer has comes as unavailable, only its id, name and order.
    HISTORY_STATUSES = frozenset({"found", "none", "pharmacy_unknown"})
    HISTORY_MAX_LINES = 10

    def safe_history(self, value):
        status = value.get("status")
        candidates = value.get("candidates")
        if (status not in self.HISTORY_STATUSES or not self.restricted(value) or not isinstance(candidates, list)
                or len(candidates) > self.HISTORY_MAX_LINES or (status != "found" and candidates)):
            return self.unavailable()
        result = self.unavailable(status)
        result["mode"] = "pharmacy_history"
        if status != "found":
            return result
        number, at, count = value.get("orderNumber"), value.get("orderedAt"), value.get("lineCount")
        if (not isinstance(number, str) or not 1 <= len(number) <= 32 or not number.isprintable()
                or not isinstance(at, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", at)
                or type(count) is not int or not 0 <= count <= 500):
            return self.unavailable()
        result.update({"orderNumber": number, "orderedAt": at, "lineCount": count})
        for item in candidates:
            if isinstance(item, dict) and item.get("unavailable") is True:
                key, name = item.get("externalId"), item.get("name")
                if not isinstance(key, str) or not 0 < len(key) <= 512:
                    return self.unavailable()
                if not isinstance(name, str) or not 0 < len(name) <= 512:
                    continue  # nothing the agent could name
                projected = {"externalId": key, "name": name}
            else:
                projected = self.candidate(item)
                if projected is None:
                    return self.unavailable()
            ordered = self.ordered(item.get("ordered"))
            if ordered is not None:
                projected["ordered"] = ordered
            if item.get("unavailable") is True:
                projected["unavailable"] = True
            result["candidates"].append(projected)
        return result

    @staticmethod
    def ordered(value):
        if not isinstance(value, dict) or set(value) != {"quantity", "unit"}:
            return None
        quantity, unit = value["quantity"], value["unit"]
        if (type(quantity) is not int or not 1 <= quantity <= 100000 or not isinstance(unit, str)
                or not 1 <= len(unit) <= 16 or not unit.isprintable()):
            return None
        return {"quantity": quantity, "unit": unit}

    # Owner, 2026-10-23: one final price for all of Zeytun's pharmacies. Only
    # this exact shape reaches the model; anything else is dropped, never
    # forwarded, so a malformed price is silence rather than a wrong number.
    LIST_PRICE_UNITS = frozenset({"ədəd", "qutu", "flakon", "ampula", "blister", "şpris", "cüt"})

    def list_price(self, value):
        if value is None or not isinstance(value, dict) or set(value) != {"amount", "currency", "per", "asOf"}:
            return None
        amount, currency, per, as_of = value["amount"], value["currency"], value["per"], value["asOf"]
        if (not isinstance(amount, str) or not re.fullmatch(r"\d{1,7}(?:\.\d{1,4})?", amount)
                or not re.search(r"[1-9]", amount) or currency != "AZN" or per not in self.LIST_PRICE_UNITS
                or not isinstance(as_of, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T[0-9:.]{8,15}Z", as_of)):
            return None
        return {"amount": amount, "currency": currency, "per": per, "asOf": as_of}

    # Owner, 2026-10-27: the agent tells the pharmacy what the warehouse has
    # when it asks for more, and 1C's "buy N, get M" offer. The same rule as
    # the price: only these exact shapes reach the model, anything else is
    # dropped. 1C shows at most 100, which the CRM marks as orMore.
    STOCK_SHOWN_MAX = 100

    def stock(self, value):
        if not isinstance(value, dict) or set(value) - {"quantity", "per", "orMore"} or not {"quantity", "per"} <= set(value):
            return None
        quantity, per, more = value["quantity"], value["per"], value.get("orMore")
        if type(quantity) is not int or not 0 <= quantity <= self.STOCK_SHOWN_MAX or per not in self.LIST_PRICE_UNITS:
            return None
        if "orMore" in value and (more is not True or quantity != self.STOCK_SHOWN_MAX):
            return None
        return {"quantity": quantity, "per": per, **({"orMore": True} if more is True else {})}

    def promotion(self, value):
        if not isinstance(value, dict) or set(value) - {"buy", "get", "per", "until"} or not {"buy", "get", "until"} <= set(value):
            return None
        buy, get, until = value["buy"], value["get"], value["until"]
        if (type(buy) is not int or type(get) is not int or not 1 <= buy <= 100000 or not 1 <= get <= 100000
                or not isinstance(until, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", until)):
            return None
        if "per" in value and value["per"] not in self.LIST_PRICE_UNITS:
            return None
        return {"buy": buy, "get": get, "until": until, **({"per": value["per"]} if "per" in value else {})}

    def order_total(self, args):
        """Exact sum on the station; a line without a price returned in this
        call, or in another unit, is named and left out, never guessed."""
        lines = args.get("lines") if isinstance(args, dict) and set(args) == {"lines"} else None
        if not isinstance(lines, list) or not 1 <= len(lines) <= 30:
            return {"status": "invalid_request"}
        total, priced, skipped = Decimal("0"), [], []
        for line in lines:
            if not isinstance(line, dict) or set(line) != {"externalId", "quantity", "unit"}:
                return {"status": "invalid_request"}
            key, quantity, unit = line["externalId"], line["quantity"], line["unit"]
            if isinstance(quantity, float) and quantity.is_integer():
                quantity = int(quantity)
            if (not isinstance(key, str) or not isinstance(unit, str) or type(quantity) is not int
                    or not 1 <= quantity <= 100000):
                return {"status": "invalid_request"}
            with self.lock:
                known = self.prices.get(key)
            if known is None:
                skipped.append({"externalId": key, "reason": "no_price_in_this_call"})
            elif unit.strip().lower() != known[1]:
                skipped.append({"externalId": key, "reason": "unit_differs_from_price_unit", "priceUnit": known[1]})
            else:
                amount = (known[0] * quantity).quantize(Decimal("0.01"))
                total += amount
                priced.append({"externalId": key, "quantity": quantity, "unit": known[1],
                               "unitPrice": str(known[0]), "lineTotal": str(amount)})
        return {"status": "total", "currency": "AZN", "total": str(total.quantize(Decimal("0.01"))),
                "lines": priced, "notIncluded": skipped, "complete": not skipped}

    @staticmethod
    def order_request(args):
        """The save call as the CRM accepts it ({"lines", "pharmacy"?, "final"?}), or None.

        final: the save after the caller confirmed the whole order (owner's
        call 2026-11-03: he hung up mid-order and still got the list on
        WhatsApp). Only true is sent; false or absent is an ordinary save.
        """
        if not isinstance(args, dict) or not {"lines"} <= set(args) <= {"lines", "pharmacy", "final"}:
            return None
        lines = ZeytunInboundBridge.order_lines({"lines": args["lines"]})
        pharmacy, final = args.get("pharmacy"), args.get("final")
        if (lines is None or (pharmacy is not None and (not isinstance(pharmacy, str) or not 1 <= len(pharmacy.strip()) <= 120))
                or (final is not None and not isinstance(final, bool))):
            return None
        return {"lines": lines, **({"pharmacy": pharmacy.strip()} if pharmacy is not None else {}), **({"final": True} if final else {})}

    @staticmethod
    def order_lines(args):
        """The save call's lines exactly as the CRM accepts them, or None."""
        lines = args.get("lines") if isinstance(args, dict) and set(args) == {"lines"} else None
        if not isinstance(lines, list) or not 1 <= len(lines) <= 30:
            return None
        result = []
        for line in lines:
            if not isinstance(line, dict) or not {"quantity", "unit", "spoken"} <= set(line) <= {"externalId", "quantity", "unit", "spoken"}:
                return None
            quantity, unit, spoken = line["quantity"], line["unit"], line["spoken"]
            if isinstance(quantity, float) and quantity.is_integer():
                quantity = int(quantity)
            if (type(quantity) is not int or not 1 <= quantity <= 100000 or not isinstance(unit, str)
                    or not 1 <= len(unit.strip()) <= 24 or not isinstance(spoken, str) or not 1 <= len(spoken.strip()) <= 160):
                return None
            item = {"quantity": quantity, "unit": unit.strip(), "spoken": spoken.strip()}
            key = line.get("externalId")
            if key is not None:
                try:
                    if not isinstance(key, str) or str(uuid.UUID(key)) != key.lower():
                        return None
                except ValueError:
                    return None
                item["externalId"] = key.lower()
            result.append(item)
        return result

    @staticmethod
    def safe_saved(value):
        """Only the fields the model may read back; anything else is "not saved"."""
        if not isinstance(value, dict):
            return {"status": "not_saved"}
        number = value.get("orderNumber")
        if not isinstance(number, str) or not re.fullmatch(r"TS-\d{1,9}", number):
            return {"status": "not_saved"}
        if value.get("status") == "already_reviewed":
            return {"status": "already_reviewed", "orderNumber": number}
        total, notes = value.get("total"), {}
        if value.get("status") != "saved" or not isinstance(total, str) or not re.fullmatch(r"\d{1,12}\.\d{2}", total):
            return {"status": "not_saved"}
        for key in ("notFound", "unpriced"):
            items = value.get(key)
            if not isinstance(items, list) or len(items) > 30 or not all(isinstance(i, str) and len(i) <= 160 for i in items):
                return {"status": "not_saved"}
            notes[key] = items
        return {"status": "saved", "orderNumber": number, "total": total, "currency": "AZN", **notes}

    def save_order(self, args):
        """One save, as the model hears it.

        Owner's call 2026-11-04 (TS-1015): the first save after a line came
        back "saved" with the order number, and the agent — told to announce
        the number and say goodbye when a save returns saved — closed the call
        two products in. Only the final save (after «təsdiq») is "saved" with
        the number now; any other is "recorded", with what was not found.
        """
        unsaid = self.unsaid_counts(args.get("lines"))
        if unsaid:
            # How many, never which: the journal carries no product.
            self.log("count_unsaid", lines=len(unsaid))
            left = {self.line_key(line) for line in unsaid}
            args = {**args, "lines": [line for line in args["lines"] if self.line_key(line) not in left]}
        ask = {"countNeeded": [line["spoken"][:80] for line in unsaid]} if unsaid else {}
        # An order with a line still to count is not complete, whatever the caller said about the rest.
        held = args.get("final") is True and (bool(unsaid) or not self.caller_ends_order(
            self.caller_after_turn(wait=self.DROP_WORDS_WAIT_SECONDS), self.last_agent_turn))
        if held:
            args = {key: value for key, value in args.items() if key != "final"}
        if unsaid and not args["lines"]:
            # Nothing else in this save: the order the station holds is as the last save left it.
            return {"status": "not_finished" if held else "recorded", **ask}
        result = self._save_order(args)
        if args.get("final") is True or result.get("status") not in ("saved", "queued"):
            return result
        if held:
            self.log("not_finished")
        # A list the station holds: the planned swap may carry it (swap_due).
        with self.lock:
            self.swap_ready = True
            pharmacy = args.get("pharmacy")
            if isinstance(pharmacy, str) and pharmacy.strip():
                self.last_pharmacy = pharmacy.strip()[:120]
        return {"status": "not_finished" if held else "recorded", **{key: result[key] for key in ("notFound", "unpriced") if key in result}, **ask}

    # The dose is not the count (pharmacy 443, call 5a000669, TS-1026, 2026-12-22). «Vasiriva 15, Vasiriva 15.» was
    # answered «Vasiriva 15 mq, 15 qutu. Daha?»: the strength she named twice became fifteen boxes, 391 AZN of a
    # product she wanted one of, and her «bir dənə» after it was not understood. The rules already say a count
    # nobody said is asked, never written; the voice model did not hold to it, so the station decides, as it does
    # who ends the order. A line is left out of the save, and the model hears countNeeded, when all of this holds:
    #   - its quantity is a strength on its product's own label (15 of «Васирива 15 мг»), two or more;
    #   - since the previous save the caller said that number, and every time as the product's strength: right
    #     after its name («Vasiriva 15») or with a strength's unit («15 milliqram», «500-cü»);
    #   - and never as a count: with a unit of count («15 qutu»), on its own («Vasiriva 15 — 15»), or by a yes to
    #     the agent's «15 qutu?».
    # A product whose label the station does not hold, a number the label does not carry («Adefa 5»), a quantity
    # the caller did not say at all since the last save (said earlier, or not transcribed) — none of these is
    # judged. A line left out stays out until its count is said: the model sends its whole list with every save.
    # Twice at most (COUNT_ASKS): a model that does not ask must not hold the order open for ever — the third save
    # writes the line as it stands, and the CRM's own check gives it to the manager (strengthCountedLines).
    COUNT_ASKS = 2
    STRENGTH_ON_LABEL = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:мг|мкг|мл|гр|г|ме|ед|mg|mq|mkq|mcg|ml|qr|g|me|iu|%)(?![^\W\d_])", re.IGNORECASE)
    STRENGTH_UNITS = ("mq", "mg", "mkq", "mcg", "milliqram", "mikroqram", "ml", "millilitr", "qram", "qr", "faiz",
                      "мг", "мкг", "мл", "миллиграмм", "грамм", "гр", "процент")
    COUNT_UNITS = ("qutu", "eded", "dene", "paket", "packa", "pecke", "flakon", "ampul", "tub", "suse", "kise", "cut",
                   "штук", "упаков", "короб", "пач", "флакон", "ампул")
    NUMBER_WORDS = {"bir": 1, "iki": 2, "üç": 3, "dörd": 4, "beş": 5, "altı": 6, "yeddi": 7, "səkkiz": 8, "doqquz": 9,
                    "on": 10, "iyirmi": 20, "otuz": 30, "qırx": 40, "əlli": 50, "altmış": 60, "yetmiş": 70,
                    "səksən": 80, "doxsan": 90, "yüz": 100, "min": 1000}
    AGREES = re.compile(r"(?<!\w)(bəli|hə|düzdür|doğrudur|elədir|да|верно)(?!\w)")
    CYRILLIC = str.maketrans({"а": "a", "б": "b", "в": "v", "г": "q", "д": "d", "е": "e", "ё": "yo", "ж": "j", "з": "z",
                              "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r",
                              "с": "s", "т": "t", "у": "u", "ф": "f", "х": "x", "ц": "ts", "ч": "c", "ш": "s", "щ": "s",
                              "ъ": "", "ы": "i", "ь": "", "э": "e", "ю": "yu", "я": "ya"})

    @classmethod
    def label_strengths(cls, label):
        """The strengths a product's names carry, as numbers: «Васирива 15 мг № 30» is {15}, the pack is not one."""
        return {float(found.group(1).replace(",", ".")) for name in label or () for found in cls.STRENGTH_ON_LABEL.finditer(name)}

    @classmethod
    def said_numbers(cls, tokens):
        """The numbers in a caller's words: [(first token, last token, value)], «on beş» and «15» alike."""
        numbers, at = [], 0
        while at < len(tokens):
            word = tokens[at]
            if word[0].isdigit():
                numbers.append((at, at, float(word.replace(",", "."))))
                at += 1
                continue
            if word not in cls.NUMBER_WORDS:
                at += 1
                continue
            first, total, part = at, 0, 0
            while at < len(tokens) and tokens[at] in cls.NUMBER_WORDS:
                value = cls.NUMBER_WORDS[tokens[at]]
                if value == 100:
                    part = (part or 1) * 100
                elif value == 1000:
                    total, part = total + (part or 1) * 1000, 0
                else:
                    part += value
                at += 1
            numbers.append((first, at - 1, float(total + part)))
        return numbers

    @classmethod
    def count_said(cls, line, label, said):
        """Whether the caller said how many of this line: True, False (its strength only), None when not judged.
        label — the product's names from the lookups, (1C's, Azerbaijani) or None."""
        quantity = line.get("quantity")
        if type(quantity) is not int or quantity < 2 or float(quantity) not in cls.label_strengths(label):
            return True
        # The product as the model wrote it and as 1C names it, in Latin: «Васирива» is «vasiriva».
        names = {word for word in (cls.product_word(line.get("spoken")),
                                   *(cls.product_word(name.lower().translate(cls.CYRILLIC)) for name in label or ())) if word}
        counted = strength = False
        agent = ""
        for who, text in said:
            if who != "caller":
                agent = cls.folded(text)
                continue
            low = cls.lowered(text)
            if cls.AGREES.search(low) and re.search(r"(?<!\d)%d\s*(?:%s)" % (quantity, "|".join(cls.COUNT_UNITS)), agent):
                counted = True
            tokens = re.findall(r"\d+(?:[.,]\d+)?|[^\W\d_]+", low)
            for first, last, value in cls.said_numbers(tokens):
                if value != quantity:
                    continue
                after = cls.folded(tokens[last + 1]) if last + 1 < len(tokens) else ""
                # Right after the product's name, or after its form («Vasiriva tabletka 15»); a number after a
                # number is the second one («Vasiriva 15, 15»).
                named = lambda at: at >= 0 and any(cls.same_product_word(name, cls.folded(tokens[at])) for name in names)
                worded = first >= 1 and not tokens[first - 1][0].isdigit() and tokens[first - 1] not in cls.NUMBER_WORDS
                if after.startswith(cls.COUNT_UNITS):
                    counted = True
                elif after.startswith(cls.STRENGTH_UNITS) or re.fullmatch(r"n?c[iu]", after):
                    strength = True
                elif named(first - 1) or (worded and named(first - 2)):
                    strength = True
                else:
                    counted = True
        return True if counted else False if strength else None

    def unsaid_counts(self, lines):
        """The lines of a save whose count nobody said (count_said); a line left out before stays out until it is."""
        if not isinstance(lines, list):
            return []
        with self.lock:
            held = {self.line_key(line): line.get("quantity") for line in self.last_lines}
            said = [tuple(entry) for entry in self.said_since_save]
            labels, asked = dict(self.labels), dict(self.count_asked)
        unsaid = []
        for line in lines:
            key = line.get("externalId")
            # A line the order already holds with this count was accepted with it.
            if not key or held.get(key) == line.get("quantity"):
                continue
            verdict = self.count_said(line, labels.get(key), said)
            quantity, times = asked.get(key, (None, 0))
            if verdict is True or (verdict is None and quantity != line.get("quantity")):
                continue
            if quantity == line.get("quantity") and times >= self.COUNT_ASKS:
                self.log("count_given_up")
                continue
            unsaid.append(line)
        with self.lock:
            for line in lines:
                key = line.get("externalId")
                if not key:
                    continue
                if any(line is left for left in unsaid):
                    quantity, times = self.count_asked.get(key, (None, 0))
                    self.count_asked[key] = (line.get("quantity"), times + 1 if quantity == line.get("quantity") else 1)
                else:
                    self.count_asked.pop(key, None)
        return unsaid

    # Who ends the order (owner 2026-12-10, «давай по твоей рекомендации»: decisions from the model into code).
    # Call 5b431f53 (TS-1010, 2026-12-09, Pharmastore 443): «Qoy qalsın, qeyd eləməyin» about one product, and the
    # model made the final save and closed the order seven minutes into a long one. Call e78377dd (TS-1012,
    # 2026-12-10, the same pharmacy): twice more — on «Aha» to a half-said «Sifarişinizi tamamlayaq…», and right
    # after a line's strength, with nothing asked; «Axı mən bitirmədim». Each case was one more rule, and a rule
    # does not hold the voice model; the line stand did not reproduce them either. So the station decides, as
    # with the cancel's yes: the final save goes through only when the caller's words since the agent's last
    # turn end the order — a word that ends it (bu qədər, hamısı, təsdiq…), thanks alone to «what else?», a plain yes to a question
    # that asked to finish, or a no to «başqa nə əlavə edək?». Anything else (a product, «aha», a dropped
    # product) is kept as an ordinary save, and the model hears not_finished: ask what else. A call whose words
    # Live did not give is not judged (the save goes through, as before).
    DROP_WORDS = re.compile(r"(?<!\w)(qeyd (elə|et)mə|yazma|lazım deyil|lazım olmaz|qalsın|не (надо|нужно|запис|пиш))")
    DONE_WORDS = re.compile(r"(?<!\w)(bu qədər|hamısı|bitir|təsdiq|vəssalam|başqa (heç|yox|bir şey yox)|"
                            r"xudahafiz|это вс|вс[её](?!\w)|хватит|подтвер)")
    # Thanks end the order only as the whole answer to «what else?» or «finish?». Call f75f403f (TS-1013, 2026-12-10):
    # asked to spell «Sakurat gel», the pharmacist said it again and Live heard «sağ olun» — the order closed with one
    # line. Call f0779610 (TS-1014): «Atrivin, Atrivin. Təşəkkür edirəm.» to «what else?» closed it before Otrivin.
    THANKS_WORDS = frozenset(("sağ", "sag", "ol", "olun", "çox", "cox", "təşəkkür", "təşəkkürlər", "edirəm", "edirik",
                              "yaxşı", "xoş", "günlər", "спасибо", "большое", "хорошо"))
    # The agent asked to finish: «Sifarişi tamamlayaq?», «Bu qədər?», «Təsdiq edirsiniz?», a list read back «düzdür?».
    ASKED_TO_FINISH = re.compile(r"(tamamlay|bitirək|bu qədər|hamısı bu|təsdiq ed|düzdür\?|doğrudur\?|закончим|подтверд)")
    FINISH_YES = frozenset(("bəli", "beli", "hə", "he", "həə", "düzdür", "doğrudur", "olsun", "oldu", "razıyam",
                            "əlbəttə", "tamam", "ok", "okey", "да", "конечно", "верно", "правильно"))
    # «Yox» to «Başqa nə əlavə edək?» is «nothing more».
    ASKED_WHAT_ELSE = re.compile(r"(?<!\w)((başqa|daha) nə|daha\?|əlavə edək|nə lazımdır|başqa bir şey|что ещё|что еще)")
    NOTHING_MORE = frozenset(("yox", "xeyr", "yoxdur", "нет", "ничего"))
    DROP_WORDS_WAIT_SECONDS = 0.3

    # The answer to «which pharmacy?» is not a product (owner 2026-12-13: «почему по постфактум решаешь» — into
    # code what a rule does not hold). Call 1e448913 (TS-1016, 2026-12-12): to the opening's «Hansı aptekdən zəng
    # edirsiniz?» the caller said «Nəsimi 15-dən»; Live heard «Mezim 15», the model looked Mezim up, asked which
    # one, and wrote «Mezim forte, 15 qutu» for a pharmacy that ordered nothing. The rule for exactly this is in
    # the prompt («with no quantity in boxes it orders nothing… look nothing up from it») and did not hold. So
    # the station decides, as with the final save: while the agent's last turn asked which pharmacy, a lookup
    # made from an answer with no count of boxes in it is answered pharmacy_first, with no request to the CRM.
    # An answer whose words Live did not give is not judged; the opening that names the pharmacy asks no «which».
    ASKED_WHICH_PHARMACY = re.compile(r"hans[ıi]\s+aptek|hans[ıi]ndan\s+zəng|из какой аптеки")
    COUNT_UNIT_WORDS = frozenset(("qutu", "qutusu", "qutudan", "ədəd", "eded", "dənə", "paket", "paçka", "pəçkə", "flakon",
                                  "ampula", "упаковка", "упаковки", "упаковок", "коробка", "коробки", "коробок",
                                  "пачка", "пачки", "пачек", "штук", "штуки"))

    @classmethod
    def answers_which_pharmacy(cls, said, asked):
        """The agent asked which pharmacy (asked, lower case) and the caller's words order nothing; None said: not judged."""
        if said is None or not cls.ASKED_WHICH_PHARMACY.search(asked or ""):
            return False
        return not (set(re.findall(r"\w+", said.lower())) & cls.COUNT_UNIT_WORDS)

    # Live's words for the caller often come after the model's lookup of them (line stand 2026-12-13, call p-new-3:
    # the lookup 1.3 s after the phrase, the words later still — not judged, and Mezim was offered again). On this
    # one answer the station waits for them; without them it still answers pharmacy_first: asking what to order
    # once more costs a sentence, a product nobody ordered costs the pharmacy's order. Without words — at most
    # twice a call, so a call whose words Live never gives is not held at the question for ever. With words there
    # is no limit (stand, call t-new-1: refused twice, the model looked the same word up a third time in one breath
    # and offered Mezim's strengths): the lookup opens when the agent's next turn asks something else.
    WHICH_PHARMACY_WAIT_SECONDS = 1.2
    WHICH_PHARMACY_UNHEARD_MAX = 2

    def lookup_answers_which_pharmacy(self):
        """This lookup is made from the caller's answer to «which pharmacy?». The caller's words are waited for
        only then: any other lookup starts at once."""
        with self.lock:
            asked = self.last_agent_turn
            if not self.ASKED_WHICH_PHARMACY.search(asked or ""):
                return False
        said = self.caller_after_turn(wait=self.WHICH_PHARMACY_WAIT_SECONDS)
        if said is not None:
            return self.answers_which_pharmacy(said, asked)
        with self.lock:
            if self.pharmacy_unheard >= self.WHICH_PHARMACY_UNHEARD_MAX:
                return False
            self.pharmacy_unheard += 1
        return True

    @classmethod
    def caller_ends_order(cls, said, asked):
        """The caller's words since the agent's last turn (asked, lower case) end the order; None: not judged."""
        if said is None:
            return True
        text = " ".join(said.lower().split())
        if cls.DONE_WORDS.search(text):
            return True
        words = set(re.findall(r"\w+", text))
        asked = asked or ""
        # «Yox, lazım deyil» to «what else?» is «nothing more»; to «how many of it?» it drops that product.
        if cls.ASKED_WHAT_ELSE.search(asked) and words & cls.NOTHING_MORE:
            return True
        if words and words <= cls.THANKS_WORDS and (cls.ASKED_WHAT_ELSE.search(asked) or cls.ASKED_TO_FINISH.search(asked)):
            return True
        if cls.DROP_WORDS.search(text):
            return False
        return bool(cls.ASKED_TO_FINISH.search(asked) and words & cls.FINISH_YES)

    # The station holds the order; the model's list is merged into it (owner 2026-12-13: «удешевление не повлияет
    # на качество?» — the planned swap was switched off on 2026-12-03 for losing saved lines). The line stand's
    # records say why: dictated to in batches, the model often saves only the newest batch — a call without a swap
    # sent 3, 2, 1, 1, then 7 lines (b2), and a final save of 5 lines after 14 products were saved (d-new, 12-07).
    # A swap carried such a part as "the list saved so far", and the earlier lines were gone for good (e1: 5 of 19).
    # Replayed over 35 recorded dictations, merging every save into one list gave 2-9 more right lines in six of
    # them and took a right line from none; over 107 calls of the other scenarios it differed from the model's own
    # final list in two, both now ruled below: a product looked up again and found (the found line takes the place
    # of the "not found" one) and a product the caller declined.
    #   - a line of the save replaces the held line of the same product (its quantity, unit and words);
    #   - a new line is added after the held ones; in a save of the whole list, another variant of a held product
    #     (one name, another externalId) takes that product's place;
    #   - a held line the save does not name stays, unless the caller took it back: a word that drops or replaces
    #     (LEAVES_WORDS) said since the previous save right after the product's name («Nurofen yox», «Ketonal lazım
    #     deyil»; in Russian the name follows: «не надо Кетонал»), or with no product named, in answer to the agent's
    #     words about that one product («Ketonal gel iki qutu, düzdür?» — «Yox, qeyd eləməyin»).
    # A line kept wrongly is one the pharmacy reads in its list and the manager sees; a line lost is an order short.
    # Not told apart: a held product named right before the caller drops another one the station does not hold
    # («Noşpa... Aspirin lazım deyil») — Noşpa leaves, if the model's own save left it out as well.
    LEAVES_WORDS = re.compile(r"(?<!\w)(qeyd (elə|et)mə|yazma|lazım (deyil|olmaz)|qalsın|yox(?!dur)|deyil|əvəz|dəyiş|çıxar|"
                              r"sil(in)?(?!\w)|ləğv|istəmi|olmasın|səhv|не(т|\s)|вместо|убер|замен|отмен)")
    # How far before such a word its product is named, in characters; after it — only where the word leads (Russian).
    LEAVES_REACH = 40
    LEAVES_REACH_AFTER = 25
    HELD_LINES_MAX = 30
    SAID_SINCE_SAVE_MAX = 4000
    FOLD = str.maketrans("əıöüşçğâîû", "eiouscgaiu")

    @staticmethod
    def lowered(text):
        """Lower case, one space between words; the dot a lowered «İ» leaves is dropped."""
        return " ".join(text.lower().replace("\u0307", "").split())

    @classmethod
    def folded(cls, text):
        """lowered(), with the Azerbaijani letters as a phone transcript may spell them; the same length."""
        return cls.lowered(text).translate(cls.FOLD)

    @classmethod
    def product_word(cls, text):
        """The first word of a line's or a phrase's product name, folded: what two spellings of one product share."""
        for word in re.findall(r"[^\W\d_]+", cls.folded(text or "")):
            if len(word) >= 3:
                return word
        return ""

    @classmethod
    def same_product_word(cls, one, other):
        if not one or not other:
            return False
        if one == other:
            return True
        # A short name is itself or nothing; a longer one may be spelled as it was heard (Flukanazol, Flukonazol).
        return min(len(one), len(other)) >= 5 and difflib.SequenceMatcher(None, one, other).ratio() >= 0.8

    @classmethod
    def line_key(cls, line):
        return line.get("externalId") or "word:" + cls.product_word(line.get("spoken"))

    def _said_since_save(self, who, text):
        """Under the lock: the words since the previous save, a speaker's pieces joined (they carry their own
        spaces and may split a word); the newest kept when they outgrow the limit."""
        if self.said_since_save and self.said_since_save[-1][0] == who:
            self.said_since_save[-1][1] = (self.said_since_save[-1][1] + text)[-1000:]
        elif text.strip():
            self.said_since_save.append([who, text[-1000:]])
        while sum(len(said) for _, said in self.said_since_save) > self.SAID_SINCE_SAVE_MAX and len(self.said_since_save) > 1:
            self.said_since_save.pop(0)

    @classmethod
    def taken_back(cls, held, said):
        """The keys of the held lines the caller took out of the order, by the words since the previous save."""
        words = {cls.line_key(line): cls.product_word(line.get("spoken")) for line in held}
        def named(text):
            """Where each held product is named in a text: [(position, key)]."""
            return [(found.start(), key) for found in re.finditer(r"[^\W\d_]{3,}", text)
                    for key, word in words.items() if cls.same_product_word(word, found.group())]
        gone, agent = set(), ""
        for who, text in said:
            if who != "caller":
                agent = cls.folded(text)
                continue
            drops = [(found.start(), found.end(), bool(re.match(r"[а-яё]", found.group())))
                     for found in cls.LEAVES_WORDS.finditer(cls.lowered(text))]
            if not drops:
                continue
            names = named(cls.folded(text))
            # One word takes one product: the nearest named before it, or right after it where the word leads.
            near = set()
            for start, end, leads in drops:
                before = [(start - at, key) for at, key in names if 0 <= start - at <= cls.LEAVES_REACH]
                after = [(at - end, key) for at, key in names if leads and 0 <= at - end <= cls.LEAVES_REACH_AFTER]
                if after or before:
                    near.add(min(after or before)[1])
            if near:
                gone |= near
            elif not names:
                # No product in the caller's own words: the answer is about the one product the agent just named.
                asked = {key for _, key in named(agent[-200:])}
                if len(asked) == 1:
                    gone |= asked
        return gone

    @classmethod
    def held_lines(cls, held, saved, said):
        """The order after this save: the held lines with the save's merged in (the rule above)."""
        by_key = {}
        for line in saved:
            by_key.setdefault(cls.line_key(line), line)
        held_keys = {cls.line_key(line) for line in held}
        # A product found on a later lookup takes the place of its "not found" line.
        found_now = [cls.product_word(line.get("spoken")) for line in saved
                     if line.get("externalId") and cls.line_key(line) not in held_keys]
        missing = [line for line in held if cls.line_key(line) not in by_key]
        gone = cls.taken_back(missing, said)
        # Another variant of the same name (the suspension saved first, then the tablets the pharmacy chose) takes the
        # place of the first when the save is the whole list: every other held line is in it. In a save of one batch
        # the two are two lines — the model named neither list whole there, and a line lost is an order short.
        renamed = {cls.line_key(line) for line in missing if line.get("externalId") and any(
            cls.same_product_word(cls.product_word(line.get("spoken")), word) for word in found_now)}
        if all(cls.line_key(line) in renamed or cls.line_key(line) in gone or not line.get("externalId") for line in missing):
            gone |= renamed
        merged = []
        for line in held:
            key = cls.line_key(line)
            if key in by_key:
                merged.append(by_key[key])
            elif not line.get("externalId") and any(
                    cls.same_product_word(cls.product_word(line.get("spoken")), word) for word in found_now):
                continue
            elif key not in gone:
                merged.append(line)
        merged += [line for line in saved if cls.line_key(line) not in held_keys]
        # The CRM takes no more lines than this in one save: the newest are the ones the model is talking about.
        return merged if len(merged) <= cls.HELD_LINES_MAX else list(saved)

    def _save_order(self, args):
        """One save: kept on the station's disk, then sent. A CRM that does not
        answer leaves it kept, and the model hears queued: the spool delivers
        it. A CRM that answers, yes or no, settles it.

        Owner, 2026-10-30: «долго принимает заказ». The agent saves after every
        line, and each save held its next words (and a lookup slot) for the
        CRM's answer, 1-4 s at the top of a minute. Once this call has its
        order number, a list kept on disk is answered at once with that number
        and sent behind the reply; the spool still delivers it if the CRM does
        not answer. The first save, and any save without a disk, still waits.
        """
        with self.lock:
            if self.cancelled:
                return {"status": "cancelled"}
            self.order_seq += 1
            seq = self.order_seq
            number = self.order_number
            saved = list(args.get("lines") or [])
            lines = self.held_lines(self.last_lines, saved, self.said_since_save)
            self.last_lines = lines
            self.said_since_save = []
        if len(lines) != len(saved):
            # The model's list was a part of the order: the journal says how much the station kept.
            self.log("held", lines=len(lines), sent=len(saved))
        args = {**args, "lines": lines}
        kept = self.spool is not None and self.spool.keep(self.call_id, seq, args)
        # Owner's call 2026-12-07: «долго отвечает». The model hears an ordinary save as "recorded", with no
        # number (save_order), so the first one need not wait for the CRM either: kept on disk, it is answered
        # at once and sent behind the reply. Only the final save waits — it is the one with the number.
        if kept and (number is not None or args.get("final") is not True):
            try:
                threading.Thread(target=self._send_order, args=(seq, args, kept),
                                 name="zeytun-order-send", daemon=True).start()
                return {"status": "saved", "orderNumber": number} if number is not None else {"status": "queued"}
            except Exception:
                pass
        return self._send_order(seq, args, kept)

    def _send_order(self, seq, args, kept):
        with self.send_lock:
            return self._send_order_now(seq, args, kept)

    def _send_order_now(self, seq, args, kept):
        try:
            value = self.request({"action": "order", "callId": self.call_id, "seq": seq, **args})
        except Exception as error:
            if kept and zeytun_retryable(error):
                return {"status": "queued"}
            if kept:
                self.spool.settle(self.call_id, seq)
            return {"status": "not_saved"}
        if kept:
            self.spool.settle(self.call_id, seq)
        result = self.safe_saved(value)
        if result["status"] == "saved":
            with self.lock:
                self.order_number = result["orderNumber"]
        return result

    @classmethod
    def cancel_confirmed(cls, answer):
        """A plain yes, and nothing that says keep it."""
        words = re.findall(r"\w+", (answer or "").lower())
        if any(word.startswith(no) if len(no) > 3 else word == no for word in words for no in cls.CANCEL_NO):
            return False
        joined = " ".join(words)
        return any(word in cls.CANCEL_YES for word in words) or "ləğv edin" in joined or "ləğv olsun" in joined

    # Owner's call 2026-12-07 (6841a2bb): after «Sağ olun, xoş günlər!» his «Çox sağ olun» reached the model
    # as «Kreon»; it looked Kreon up, the lookup reopened the closed call, and he was asked how many boxes.
    # Two prompt rules lost 4 stand calls of 4 to a product-like word after the closing. The station decides:
    # after its closing, a lookup reopens the order only when the caller's words carry a quantity or ask to
    # add («Bir də Salbutamol», «Kreon beş qutu», «əlavə edin»); a word with neither is a goodbye, and the
    # call ends. A product named after the goodbye with no quantity is the price: the caller calls again.
    ORDER_MORE_WORDS = frozenset((
        "bir", "iki", "üç", "dörd", "beş", "altı", "yeddi", "səkkiz", "doqquz", "on", "iyirmi", "otuz", "qırx",
        "əlli", "yüz", "qutu", "qutusu", "ədəd", "paket", "flakon", "ampula", "əlavə", "unutdum", "yazın", "yaz",
        "yazaq", "qeyd", "həm", "один", "два", "три", "четыре", "пять", "десять", "добавьте", "добавь", "ещё", "еще",
    ))
    HEARD_LOG_SIZE = 24
    # How long before the agent's turn ended a caller's words still count as said after it: a caller
    # starts answering while the closing's last words play.
    AFTER_TURN_GRACE_SECONDS = 1.5
    AFTER_CLOSING_WAIT_SECONDS = 0.8

    @classmethod
    def adds_to_order(cls, text):
        """The caller's words after the closing order something more: a number or a word that asks to add."""
        words = re.findall(r"\w+", (text or "").lower())
        return any(word.isdigit() or word in cls.ORDER_MORE_WORDS for word in words)

    def caller_after_turn(self, wait=None):
        """What the caller said since the agent's last turn ended, waiting briefly for recognition to catch up;
        None when Live has given no words for it."""
        deadline = time.monotonic() + (self.AFTER_CLOSING_WAIT_SECONDS if wait is None else wait)
        while True:
            with self.lock:
                since = (self.turn_done_at or 0) - self.AFTER_TURN_GRACE_SECONDS
                said = " ".join(text for at, text in self.heard_log if at >= since).strip()
            if said or time.monotonic() >= deadline:
                return said or None
            time.sleep(0.05)

    def note_content(self, content, synthetic=False):
        """Follow the agent's words and the caller's answer to CANCEL_QUESTION.

        synthetic: the station's own event (the TTS relay re-voicing an answer, or its clip): its words are
        the provider's already followed, or a sound like "Aha.", and do not go into the conversation.
        """
        spoken = []
        output = content.get("outputTranscription")
        if isinstance(output, dict) and isinstance(output.get("text"), str):
            spoken.append(output["text"])
        model_turn = content.get("modelTurn")
        if isinstance(model_turn, dict):
            for part in model_turn.get("parts") or []:
                if isinstance(part, dict) and isinstance(part.get("text"), str) and not part.get("thought"):
                    spoken.append(part["text"])
        heard = content.get("inputTranscription")
        with self.lock:
            if spoken:
                # Pieces carry their own spaces and may split a word.
                self.model_turn_text = (self.model_turn_text + "".join(spoken))[-2000:]
                said = " ".join(self.model_turn_text.lower().split())
                if not self.cancel_asked_this_turn and self.CANCEL_QUESTION in said:
                    self.cancel_asked_this_turn = True
                    self.cancel_answer = ""
            if isinstance(heard, dict) and isinstance(heard.get("text"), str) and self.cancel_answer is not None:
                self.cancel_answer = (self.cancel_answer + " " + heard["text"])[-500:]
            if isinstance(heard, dict) and isinstance(heard.get("text"), str) and heard["text"].strip():
                if self.cancel_yes_at is not None and not self.cancel_confirmed(heard["text"]):
                    self.cancel_yes_at = None
                    self.cancel_needs_word = True
                self.heard_log.append((time.monotonic(), heard["text"][:300]))
                self._said_since_save("caller", heard["text"])
            if isinstance(output, dict) and isinstance(output.get("text"), str) and not synthetic:
                self._said_since_save("agent", output["text"])
            if self.listening and not synthetic:
                if isinstance(heard, dict) and isinstance(heard.get("text"), str):
                    self._dialog_add("caller", heard["text"])
                if isinstance(output, dict) and isinstance(output.get("text"), str):
                    self._dialog_add("agent", output["text"])
            if content.get("turnComplete") is True:
                self.turn_done_at = time.monotonic()
                if self.model_turn_text.strip():
                    self.last_agent_turn = " ".join(self.model_turn_text.lower().split())
            # A reply the caller talked over is the agent's last turn too. Google ends it with "interrupted" and
            # only then turnComplete, so its words were dropped first (line stand 2026-12-20, a quick caller): the
            # opening's «Hansı aptekdən…» stayed the last turn, and every lookup of the call came back pharmacy_first.
            elif content.get("interrupted") is True and self.model_turn_text.strip():
                self.last_agent_turn = " ".join(self.model_turn_text.lower().split())
            if content.get("turnComplete") is True or content.get("interrupted") is True:
                self.model_turn_text = ""
                self.cancel_asked_this_turn = False
        if self.relay is not None and not synthetic and isinstance(heard, dict) and isinstance(heard.get("text"), str):
            self.relay.heard(heard["text"])
        # "…nömrə 28, 1 ədəd": the pharmacy dictates, and the agent listens. Not talk near the phone (away_tick).
        if (self.relay is not None and not synthetic and isinstance(heard, dict) and isinstance(heard.get("text"), str)
                and set(re.findall(r"\w+", heard["text"].lower())) & self.COUNT_UNIT_WORDS):
            self.relay.working()
        # An answer done: the conversation so far to the CRM's second reader, behind the call.
        if content.get("turnComplete") is True and not synthetic:
            self.listen()

    # Plan task 17, step 2 (owner 2026-12-07, «Да, начни»): the CRM's second reader keeps the order from
    # the conversation, so that the voice model need not save after every line (a pass of it on each
    # product). After each answer the conversation so far goes to the CRM (action listen), behind the
    # call: one request at a time, the newest conversation next. The answer is never waited for. A CRM
    # that does not take it (400/404) or does not answer three times running is not asked again.
    LISTEN_MAX_CHARS = 20000
    LISTEN_TIMEOUT_SECONDS = 4
    LISTEN_FAILURES = 3

    def _dialog_add(self, role, text):
        """A piece of the caller's or the agent's words; pieces carry their own spaces (the lock is held)."""
        if not text:
            return
        if self.dialog and self.dialog[-1][0] == role:
            self.dialog[-1][1] = (self.dialog[-1][1] + text)[-2000:]
        elif text.strip():
            self.dialog.append([role, text[-2000:]])
            if len(self.dialog) > 400:
                del self.dialog[:len(self.dialog) - 400]

    def listen_turns(self):
        """The conversation as the CRM takes it: the newest turns, at most LISTEN_MAX_CHARS of words."""
        with self.lock:
            turns = [{"role": role, "text": " ".join(text.split())} for role, text in self.dialog]
        turns = [turn for turn in turns if turn["text"]]
        kept, size = [], 0
        for turn in reversed(turns):
            size += len(turn["text"])
            if size > self.LISTEN_MAX_CHARS:
                break
            kept.append(turn)
        return list(reversed(kept))

    def listen(self):
        """After an answer: the conversation goes to the CRM behind the call. True: a send was started or queued."""
        with self.lock:
            if not self.listening or not self.dialog:
                return False
            if self.listen_busy:
                self.listen_again = True
                return True
            self.listen_busy = True
        try:
            threading.Thread(target=self._listen_loop, name="zeytun-listen", daemon=True).start()
        except Exception:
            with self.lock:
                self.listen_busy = False
            return False
        return True

    def _listen_loop(self):
        while True:
            turns = self.listen_turns()
            with self.lock:
                self.listen_again = False
                self.listen_seq += 1
                seq = self.listen_seq
            status = None
            if turns:
                try:
                    value = self.post_utterance({"action": "listen", "callId": self.call_id, "seq": seq, "turns": turns})
                    status = value.get("status") if isinstance(value, dict) else None
                except urllib.error.HTTPError as error:
                    status = "http_%d" % error.code
                except Exception:
                    status = "unreachable"
            with self.lock:
                if status in ("accepted", "stale"):
                    self.listen_failures = 0
                else:
                    self.listen_failures += 1
                    # A CRM without the action, or with the reader off: not asked again on this call.
                    if status in ("off", "http_400", "http_404") or self.listen_failures >= self.LISTEN_FAILURES:
                        self.listening = False
                if status not in ("accepted", "stale"):
                    self.log_event("zeytun_listen", status=status or "invalid", seq=seq)
                if not self.listen_again or not self.listening:
                    self.listen_busy = False
                    return

    def caller_answer_to_cancel(self):
        """The caller's answer to CANCEL_QUESTION, waiting briefly for recognition to catch up."""
        deadline = time.monotonic() + self.CANCEL_ANSWER_WAIT_SECONDS
        while True:
            with self.lock:
                answer = self.cancel_answer
            if answer is None or answer.strip() or time.monotonic() >= deadline:
                break
            time.sleep(0.1)
        with self.lock:
            self.cancel_answer = None
        return answer

    def cancel_order(self):
        """The CRM cancels the call's order; the station then keeps and sends no
        list of it. A CRM that does not answer leaves the order as it is: the
        agent says so, and the kept list still reaches the manager."""
        answer = self.caller_answer_to_cancel()
        first_yes, self.cancel_yes_at = self.cancel_yes_at, None
        if not self.cancel_confirmed(answer):
            self.log("not_confirmed", asked=answer is not None)
            return {"status": "not_confirmed"}
        now = time.monotonic()
        said = any(word in answer.lower() for word in self.CANCEL_SAID)
        if not said and self.cancel_needs_word:
            self.log("not_confirmed", asked=True, needs="word")
            return {"status": "not_confirmed"}
        if (not said and (first_yes is None or now - first_yes > self.CANCEL_AGAIN_SECONDS)):
            self.cancel_yes_at = now
            self.log("ask_again")
            return {"status": "ask_again", "say": self.CANCEL_ASK_AGAIN}
        with self.lock:
            self.order_seq += 1
            seq = self.order_seq
        try:
            value = self.request({"action": "cancel", "callId": self.call_id, "seq": seq})
        except Exception:
            return {"status": "not_cancelled"}
        if not (isinstance(value, dict) and value.get("status") == "cancelled"
                and self.cancel_phrase and value.get("say") == self.cancel_phrase):
            return {"status": "not_cancelled"}
        with self.lock:
            self.cancelled = True
        if self.spool is not None:
            self.spool.settle(self.call_id, seq)
        return {"status": "cancelled", "say": self.cancel_phrase}

    def safe_transfer(self, value):
        """Transferring only with the exact phrase this session was given."""
        if (isinstance(value, dict) and value.get("status") == "transferring"
                and self.transfer_phrase and value.get("say") == self.transfer_phrase):
            return {"status": "transferring", "say": self.transfer_phrase}
        return {"status": "unavailable"}

    # gemini-3.8-live, USD per 1M tokens (ai.google.dev/gemini-api/docs/pricing, 2026-11-04);
    # the CRM's table (src/lib/ai/gateway/pricing.ts, LIVE_TOKEN_PRICING). otherIn / otherOut are
    # the tokens Google reports with no modality: session overhead on the input, function calls
    # on the output. Until 2026-11-22 they were counted as audio; the Google bill for 1-22
    # November does not charge them as audio (its audio-in is 0.170 of its text-in, the modality
    # labels give 0.169-0.181, counting them as audio gives 0.320), so they are priced as text.
    LIVE_PRICE = {"textIn": 0.75, "audioIn": 3.0, "otherIn": 0.75, "textOut": 4.5, "audioOut": 12.0, "otherOut": 4.5}
    USAGE_COUNTS = ("textIn", "audioIn", "otherIn", "textOut", "audioOut", "otherOut")

    @staticmethod
    def split_usage(details, total):
        """One side of a turn: what Google marked as text, what it marked as anything else
        (audio: a phone call carries nothing else), and the rest of the total, which it did not mark."""
        text = audio = 0
        for detail in details or []:
            if not isinstance(detail, dict):
                continue
            count = detail.get("tokenCount") or 0
            if detail.get("modality") == "TEXT":
                text += count
            else:
                audio += count
        return text, audio, max(0, (total or 0) - text - audio)

    def add_usage(self, usage):
        """One usageMetadata of the call's Live sessions: every turn bills the whole context again."""
        text_in, audio_in, other_in = self.split_usage(usage.get("promptTokensDetails"), usage.get("promptTokenCount"))
        if text_in + audio_in == 0:
            # A prompt with no breakdown at all says nothing of what it holds: the dearer kind, as before.
            audio_in, other_in = other_in, 0
        text_out, audio_out, other_out = self.split_usage(usage.get("responseTokensDetails"), usage.get("responseTokenCount"))
        with self.lock:
            # What the last pass read: the planned swap's measure (swap_due).
            self.last_prompt_tokens = int(usage.get("promptTokenCount") or 0)
            totals = self.__dict__.setdefault("usage_totals", {**{key: 0 for key in self.USAGE_COUNTS}, "turns": 0})
            totals["textIn"] += text_in
            totals["audioIn"] += audio_in
            totals["otherIn"] += other_in
            totals["textOut"] += text_out + (usage.get("thoughtsTokenCount") or 0)
            totals["audioOut"] += audio_out
            totals["otherOut"] += other_out
            totals["turns"] += 1

    def log_cost(self, log):
        """Owner's queue 2026-11-06, task 13: what the call cost in Live tokens, one line, once."""
        with self.lock:
            if self.__dict__.get("cost_logged"):
                return False
            self.cost_logged = True
            totals = dict(self.__dict__.get("usage_totals") or {**{key: 0 for key in self.USAGE_COUNTS}, "turns": 0})
        usd = sum(totals[key] * price for key, price in self.LIVE_PRICE.items()) / 1e6
        log("call", usd=round(usd, 4), **totals)
        return True

    USAGE_MODEL = re.compile(r"^[a-z0-9][a-z0-9.-]{0,63}$")

    def call_usage(self):
        """What this AI leg spent, sent with the call's result (owner, 2026-11-11: «почему
        расходов 0?» — the line's Live and speech run on the station's keys, and the CRM's
        spend report saw none of them). None when nothing was counted: the CRM then prices
        the leg by its length. The CRM's schema (voiceAgentLineUsageSchema) is strict."""
        with self.lock:
            totals = dict(self.__dict__.get("usage_totals") or {})
        usage = {}
        if totals.get("turns"):
            # otherIn / otherOut: the CRM must already accept them (voiceAgentLineUsageSchema is strict;
            # it does since 2026-11-22). A CRM that predates them would refuse the whole result.
            live = {key: int(totals.get(key) or 0) for key in (*self.USAGE_COUNTS, "turns")}
            model = globals().get("GEMINI_LIVE_MODEL")
            if isinstance(model, str) and self.USAGE_MODEL.match(model):
                live["model"] = model
            usage["live"] = live
        engine = getattr(self.relay, "tts", None)
        billed = getattr(engine, "billed", None)
        speech = billed() if callable(billed) else None
        if isinstance(speech, dict) and speech.get("requests"):
            model = getattr(engine, "model", None)
            if isinstance(model, str) and self.USAGE_MODEL.match(model):
                speech["model"] = model
            usage["tts"] = speech
        # Whose key the conversation ran on; whose project voiced it is in the speech's own count.
        usage.update(self.auth_usage() or {})
        return usage or None

    def agent_result(self, value):
        """The CRM's answer to a phone agent's tool call as the model reads it: a JSON
        object of bounded size under "result", or unavailable."""
        result = value.get("result") if isinstance(value, dict) else None
        if not isinstance(result, dict):
            return {"status": "unavailable"}
        try:
            size = len(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
        except (TypeError, ValueError):
            return {"status": "unavailable"}
        return result if size <= self.AGENT_RESULT_MAX_CHARS else {"status": "unavailable"}

    def _refuse_calls(self, calls, send, current, reason="busy"):
        """Tool calls the station does not run — beyond a batch's length, a tool this call
        does not have, a worker that would not start. Each one with a usable id is
        answered, so the model is not left waiting for it and the call goes on."""
        for call in calls:
            key, name = (call.get("id"), call.get("name")) if isinstance(call, dict) else (None, None)
            if not isinstance(key, str) or not 1 <= len(key) <= 128:
                continue
            name = name[:64] if isinstance(name, str) and name else "unknown"
            if self.agent_tools is not None:
                body = {"status": "unavailable", "reason": reason}
            elif name == self.NAME:
                body = self.unavailable("search_busy")
            elif name == self.SAVE_NAME:
                body = {"status": "not_saved", "reason": "search_busy"}
            elif name == self.CANCEL_NAME:
                body = {"status": "not_cancelled"}
            else:
                body = {"status": "unavailable"}
            if current():
                send({"toolResponse": {"functionResponses": [{"id": key, "name": name, "response": body}]}})

    def _agent_calls(self, calls, send, current):
        """A phone agent's tool calls (AGENT_VARIANT): each goes to the CRM, which runs it for
        the call's own organization; the station forwards the name and the arguments of a
        tool this session declared, bounded, and nothing else. Same fences as a lookup:
        one answer per call id, never after the call's ceiling, off the event thread."""
        for call in calls:
            key, name = (call.get("id"), call.get("name")) if isinstance(call, dict) else (None, None)
            if not isinstance(key, str) or not 1 <= len(key) <= 128:
                self.log_event("zeytun_tool", status="invalid_call")
                continue
            if name not in self.agent_tools:
                self.log_event("zeytun_tool", status="unknown_tool")
                self._refuse_calls([call], send, current, "unknown_tool")
                continue
            args = {} if call.get("args") is None else call.get("args")
            try:
                fits = isinstance(args, dict) and len(json.dumps(args, ensure_ascii=False, separators=(",", ":"))) <= self.AGENT_ARGS_MAX_CHARS
            except (TypeError, ValueError):
                fits = False
            response = lambda body, key=key, name=name: {"toolResponse": {"functionResponses": [{"id": key, "name": name, "response": body}]}}
            error = None
            with self.lock:
                if key in self.pending:
                    continue
                if key in self.seen:
                    error = "duplicate_request"
                elif not self.active or self.clock() >= self.expires or len(self.seen) >= self.MAX_TOOL_CALLS:
                    error = "expired"
                elif not fits:
                    error = "invalid_request"
                if len(self.seen) < self.MAX_TOOL_CALLS:
                    self.seen.add(key)
                if error is None:
                    marker = object()
                    self.pending[key] = marker
            if error is not None:
                if current():
                    send(response({"status": "unavailable", "reason": error}))
                continue
            def work(key=key, name=name, marker=marker, args=args, response=response):
                held = self.workers.acquire(timeout=self.WORKER_WAIT_SECONDS)
                with self.lock:
                    wanted = self.pending.get(key) is marker
                if not held or not wanted:
                    with self.lock:
                        if self.pending.get(key) is marker:
                            self.pending.pop(key, None)
                    if held:
                        self.workers.release()
                    elif wanted and current():
                        self.log_event("zeytun_tool", status="busy")
                        send(response({"status": "unavailable", "reason": "busy"}))
                    return
                try:
                    result = self.agent_result(self.request({"action": "tool", "callId": self.call_id, "name": name,
                                                             "args": args, "id": key}))
                except Exception as error:
                    self.log_event("zeytun_agent_tool", tool=name, status=zeytun_failure(error))
                    result = {"status": "unavailable"}
                else:
                    # The tool and its status, never its arguments or its answer.
                    self.log_event("zeytun_agent_tool", tool=name, status=str(result.get("status", "ok"))[:32])
                def deliver():
                    with self.lock:
                        if self.pending.get(key) is not marker:
                            return None
                        self.pending.pop(key, None)
                        if not self.active or self.clock() >= self.expires:
                            return None
                        return response(result)
                try:
                    if current():
                        send(deliver)
                finally:
                    with self.lock:
                        if self.pending.get(key) is marker:
                            self.pending.pop(key, None)
                    self.workers.release()
            if self.on_wait is not None:
                def waited(key=key, marker=marker):
                    with self.lock:
                        still = self.pending.get(key) is marker
                    if still and current():
                        try:
                            self.on_wait()
                        except Exception:
                            pass
                timer = threading.Timer(self.FILLER_AFTER_SECONDS, waited)
                timer.daemon = True
                timer.start()
            try:
                threading.Thread(target=work, name="zeytun-agent-tool", daemon=True).start()
            except Exception:
                with self.lock:
                    self.pending.pop(key, None)
                self.log_event("zeytun_tool", status="worker_unavailable")
                self._refuse_calls([call], send, current)
        return True

    def handle(self, event, send, current):
        """Network work never runs on the audio/event thread. send also fences
        the actual websocket/epoch under the core's existing recovery lock.
        """
        if isinstance(event, dict) and isinstance(event.get("usageMetadata"), dict):
            self.add_usage(event["usageMetadata"])
        cancel = event.get("toolCallCancellation")
        if isinstance(cancel, dict) and isinstance(cancel.get("ids"), list):
            with self.lock:
                for key in cancel["ids"][:128]:
                    if isinstance(key, str):
                        self.pending.pop(key, None)
            return True
        content = event.get("serverContent")
        if isinstance(content, dict):
            self.note_content(content, synthetic=bool(event.get(ZeytunSpeechRelay.MARK)))
        if isinstance(content, dict) and content.get("interrupted") is True:
            with self.lock:
                self.pending.clear()
        tool = event.get("toolCall")
        if not isinstance(tool, dict):
            return False
        calls = tool.get("functionCalls")
        # Nothing the model does with its tools ends the call: a call the station cannot
        # run is answered "unavailable" and the conversation goes on.
        if not isinstance(calls, list):
            self.log_event("zeytun_tool", status="invalid_batch")
            return True
        if len(calls) > self.MAX_TOOL_BATCH:
            self.log_event("zeytun_tool", status="batch_cut", count=len(calls))
            self._refuse_calls(calls[self.MAX_TOOL_BATCH:], send, current)
            calls = calls[:self.MAX_TOOL_BATCH]
        if self.agent_tools is not None:
            return self._agent_calls(calls, send, current)
        for call in calls:
            key, name = (call.get("id"), call.get("name")) if isinstance(call, dict) else (None, None)
            if not isinstance(key, str) or not 1 <= len(key) <= 128:
                self.log_event("zeytun_tool", status="invalid_call")
                continue
            if (name not in (self.NAME, self.TOTAL_NAME, self.SAVE_NAME, self.TRANSFER_NAME, self.CANCEL_NAME)
                    or (name == self.TRANSFER_NAME and not self.transfer_phrase)
                    or (name == self.CANCEL_NAME and not self.cancel_phrase)):
                self.log_event("zeytun_tool", status="unknown_tool")
                self._refuse_calls([call], send, current, "unknown_tool")
                continue
            if name == self.TOTAL_NAME:
                with self.lock:
                    repeated = key in self.seen or key in self.pending
                    if len(self.seen) < self.MAX_TOOL_CALLS:
                        self.seen.add(key)
                    expired = not self.active or self.clock() >= self.expires
                body = ({"status": "duplicate_request"} if repeated else {"status": "pilot_expired"} if expired
                        else self.order_total(call.get("args")))
                if current():
                    send({"toolResponse": {"functionResponses": [{"id": key, "name": name, "response": body}]}})
                continue
            if name == self.NAME and self.relay is not None:
                self.relay.working()
            saving = name == self.SAVE_NAME
            transferring = name == self.TRANSFER_NAME
            cancelling = name == self.CANCEL_NAME
            args = (({} if call.get("args") in (None, {}) else None) if transferring or cancelling
                    else self.order_request(call.get("args")) if saving else self.query(call.get("args")))
            response = lambda body, key=key, name=name: {"toolResponse": {"functionResponses": [{"id": key, "name": name, "response": body}]}}
            error = None
            with self.lock:
                if key in self.pending:
                    continue
                if key in self.seen:
                    error = "duplicate_request"
                elif not self.active or self.clock() >= self.expires or len(self.seen) >= self.MAX_TOOL_CALLS:
                    error = "pilot_expired"
                elif args is None:
                    error = "invalid_request"
                if len(self.seen) < self.MAX_TOOL_CALLS:
                    self.seen.add(key)
                if error is None:
                    marker = object()
                    self.pending[key] = marker
            if error is not None:
                if current():
                    send(response({"status": "unavailable"} if transferring else {"status": "not_cancelled"} if cancelling
                                  else {"status": "not_saved", "reason": error} if saving else self.unavailable(error)))
                continue
            def work(key=key, marker=marker, args=args, response=response, saving=saving, transferring=transferring,
                     cancelling=cancelling):
                held = self.workers.acquire(timeout=self.WORKER_WAIT_SECONDS)
                with self.lock:
                    wanted = self.pending.get(key) is marker
                if not held or not wanted:
                    # No worker in time, or the caller spoke over the batch meanwhile: no request is made.
                    with self.lock:
                        if self.pending.get(key) is marker:
                            self.pending.pop(key, None)
                    if held:
                        self.workers.release()
                    elif wanted and current():
                        self.log_event("zeytun_tool", status="search_busy")
                        send(response({"status": "unavailable"} if transferring else {"status": "not_cancelled"} if cancelling
                                      else {"status": "not_saved", "reason": "search_busy"} if saving
                                      else self.unavailable("search_busy")))
                    return
                try:
                    if transferring:
                        result = self.safe_transfer(self.request({"action": "transfer", "callId": self.call_id}))
                    elif cancelling:
                        result = self.cancel_order()
                    elif saving:
                        result = self.save_order(args)
                    elif self.lookup_answers_which_pharmacy():
                        self.log_event("zeytun_tool", status="pharmacy_first")
                        # No candidate list at all: an empty one reads to the model as «not found».
                        result = {"status": "pharmacy_first"}
                    else:
                        result = self.safe_result(self.request({"action": "search", "callId": self.call_id, "query": args}),
                                                  with_code=bool(set(args) & {"itemCode", "barcode"}))
                        self.remember_lookup(args, result)
                except Exception:
                    result = ({"status": "unavailable"} if transferring else {"status": "not_cancelled"} if cancelling
                              else {"status": "not_saved"} if saving else self.unavailable())
                if result.get("status") == "transferring" and self.on_transfer:
                    # Before the model hears it: the phrase it is about to say
                    # must already end this leg.
                    try:
                        self.on_transfer(self.transfer_phrase)
                    except Exception:
                        result = {"status": "unavailable"}
                # The core's send callback serializes this final check/send with
                # cancellation, interruption, hangup and websocket replacement.
                def deliver():
                    with self.lock:
                        if self.pending.get(key) is not marker:
                            return None
                        self.pending.pop(key, None)
                        if not self.active or self.clock() >= self.expires:
                            return None
                        return response(result)
                try:
                    if current():
                        send(deliver)
                finally:
                    with self.lock:
                        if self.pending.get(key) is marker:
                            self.pending.pop(key, None)
                    self.workers.release()
            if not saving and not transferring and not cancelling and self.on_wait is not None:
                def waited(key=key, marker=marker):
                    with self.lock:
                        still = self.pending.get(key) is marker
                    if still and current():
                        try:
                            self.on_wait()
                        except Exception:
                            pass
                timer = threading.Timer(self.FILLER_AFTER_SECONDS, waited)
                timer.daemon = True
                timer.start()
            try:
                threading.Thread(target=work, name="zeytun-transfer" if transferring else "zeytun-order-cancel" if cancelling
                                 else "zeytun-order-save" if saving else "zeytun-catalog-lookup", daemon=True).start()
            except Exception:
                with self.lock:
                    self.pending.pop(key, None)
                self.log_event("zeytun_tool", status="worker_unavailable")
                self._refuse_calls([call], send, current)
        return True
