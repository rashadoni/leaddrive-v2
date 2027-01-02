#!/usr/bin/env python3
"""Build a reviewable PBX artifact from the inspected core. Never installs it."""
import argparse
import ast
import hashlib
import os
from pathlib import Path

EXPECTED_SOURCE = "e38400b8d339f94b78c60f44c70e3cdcac5ed71269614c3be08c0d086bd94386"


def build(source, bridge):
    if hashlib.sha256(source).hexdigest() != EXPECTED_SOURCE:
        raise ValueError("unexpected_live_core_digest")
    text = source.decode("utf-8")
    def replace(old, new):
        nonlocal text
        if text.count(old) != 1:
            raise ValueError("ambiguous_patch_anchor")
        text = text.replace(old, new, 1)
    replace("class GeminiLiveSession(RealtimeSession):", bridge + "\n\nclass GeminiLiveSession(RealtimeSession):")
    replace("            if activity_open:\n                ws.send_json(self._language_turn_event())\n",
            "            if activity_open:\n"
            "                # A lean line session sends the bridge's one-line note (2026-11-28): the core's own\n"
            "                # stays in the context every caller turn and is re-read on every later pass.\n"
            "                lean_note = (self.pharmacy_bridge.language_note()\n"
            "                             if self.pharmacy_preview and self.pharmacy_bridge is not None else None)\n"
            "                ws.send_json(lean_note or self._language_turn_event())\n")
    replace("        self.is_demo_call = False\n", "        self.is_demo_call = False\n        self.pharmacy_preview = False\n        self.pharmacy_bridge = None\n"
            "        self.pharmacy_whatsapp = False\n        self.pharmacy_filler_only = False\n"
            "        self.pharmacy_farewell_spoke = 0.0\n        self.pharmacy_closing_reopened_seq = -1\n"
            "        self.pharmacy_closing_deciding = False\n        self.pharmacy_closed_since = None\n")
    start = text.index("        # Started before the prompt fetch so the two CRM round-trips overlap;")
    end = text.index("        ws = None\n", start)
    normal = text[start:end]
    pilot = '''        pilot = None
        # Owner, 2026-10-28: «несколько секунд тишина, а потом включается
        # ассистент». The provider socket does not depend on the CRM's answer:
        # it opens while the CRM is asked, and the kill switch is awaited
        # before the greeting rather than before the socket.
        early = {"lock": threading.Lock(), "ws": None, "closed": False, "thread": None,
                 "kill": None, "kill_error": None}
        if os.environ.get("ZEYTUN_INBOUND_PILOT_ENABLED") == "1":
            early["thread"] = threading.Thread(target=self._pharmacy_open_early, args=(early,),
                                               name="gemini-early-open", daemon=True)
            early["thread"].start()
            asked = time.monotonic()
            try:
                self.pharmacy_bridge = ZeytunInboundBridge(CRM_RUNTIME_URL, CRM_RUNTIME_TOKEN, self.call_id,
                    spool=zeytun_order_spool(CRM_RUNTIME_URL, CRM_RUNTIME_TOKEN, latency))
                self.pharmacy_bridge.log = lambda status, **fields: latency("zeytun_cancel", self.call_id, status=status, **fields)
                self.pharmacy_bridge.log_event = lambda event, **fields: latency(event, self.call_id, **fields)
                pilot = self.pharmacy_bridge.open()
            except Exception:
                self._pharmacy_drop_early(early)
                raise
            latency("zeytun_session", self.call_id, ms=round((time.monotonic() - asked) * 1000), pilot=bool(pilot))
        if pilot:
            # Preserve the normal kill switch / voice-policy handshake, without
            # querying this ambiguous test phone's CRM history or source.
            early["kill"] = threading.Thread(target=self._pharmacy_kill_switch, args=(early,),
                                             name="voice-kill-switch", daemon=True)
            early["kill"].start()
            self.pharmacy_preview = True
            # The planned swap's watch (_pharmacy_swap_loop): idle unless the CRM named swapTokens.
            threading.Thread(target=self._pharmacy_swap_loop, name="zeytun-swap", daemon=True).start()
            # A WhatsApp call through LeadDrive's relay (marked by the dialplan, 2026-11-12).
            self.pharmacy_whatsapp = zeytun_whatsapp_call(self.call_id)
            if self.pharmacy_whatsapp:
                latency("zeytun_channel", self.call_id, channel="whatsapp")
            # A lean session (2026-11-28) reads the line's rules alone, without the core's general policies.
            self.instruction = pilot["prompt"] if self.pharmacy_bridge.lean else demo_instruction("", pilot["prompt"])
            self.crm_opening_text = pilot["opening"]
            self.crm_max_seconds = pilot["maxSeconds"]
            if pilot.get("closing"):
                # The station hangs up once this closing has played in full,
                # as on demo calls; without it the call ran to its ceiling.
                folded = closing_words(pilot["closing"]).replace(" ", "")
                self.closing_keys = tuple(dict.fromkeys([folded, folded.replace("ə", "e")]))
            if pilot.get("transfer"):
                # Owner, 2026-10-27: once the CRM took a transfer, its phrase
                # ends this AI leg like the goodbye; the dialplan keeps the
                # caller and rings the managers' browsers.
                def add_transfer_closing(phrase):
                    folded = closing_words(phrase).replace(" ", "")
                    with self.state_lock:
                        self.closing_keys = tuple(dict.fromkeys(self.closing_keys + (folded, folded.replace("ə", "e"))))
                self.pharmacy_bridge.on_transfer = add_transfer_closing
            # Owner's call 2026-10-30: a slow lookup is not dead air.
            self.pharmacy_bridge.on_wait = self._pharmacy_wait_filler
            self.is_callback = False
            fetched, continuation_box, continuation_thread = True, {}, None
        else:
'''
    text = text[:start] + pilot + "".join("    " + line if line.strip() else line for line in normal.splitlines(True)) + text[end:]
    # The planned swap's note (swap_note: lookups and the list), in the rules of every later session of the call.
    replace('            "systemInstruction": {"parts": [{"text": self.instruction}]},\n',
            '            "systemInstruction": {"parts": [{"text": self.instruction + getattr(self, "pharmacy_swap_context", "")}]},\n')
    replace('        return {"setup": setup}\n', '        if self.pharmacy_preview:\n            # A phone agent session may name no tool at all (2026-11-22): then none is declared.\n            pharmacy_tools = self.pharmacy_bridge.tools()\n            if pharmacy_tools:\n                setup["tools"] = pharmacy_tools\n            setup["inputAudioTranscription"] = self.pharmacy_bridge.transcription()\n            language, voice = self.pharmacy_bridge.speech_language(), self.pharmacy_bridge.speech_voice()\n            if language:\n                setup["generationConfig"]["speechConfig"]["languageCode"] = language\n            if voice:\n                setup["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] = voice\n            # The CRM\'s sliding window (2026-11-27): a long order reads a bounded context on every turn.\n            window = self.pharmacy_bridge.context_window()\n            if window:\n                setup["contextWindowCompression"] = window\n        return {"setup": setup}\n')
    method = '''    def _pharmacy_open_early(self, early):
        opened = time.monotonic()
        try:
            ws = self._open_gemini_websocket()
        except Exception as error:
            latency("gemini_early_open", self.call_id, status=type(error).__name__)
            return
        with early["lock"]:
            if early["closed"]:
                ws.close()
                return
            early["ws"] = ws
        latency("gemini_early_open", self.call_id, status="open", ms=round((time.monotonic() - opened) * 1000))

    def _pharmacy_live_token(self):
        # Owner, 2026-11-23: an organization's own Gemini key. The CRM gave this call a
        # Live token of it; None is the station's own key - the default and the fallback.
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            return bridge.live_token() if bridge is not None else None
        except Exception:
            return None

    def _pharmacy_live_token_refused(self):
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            refused = bridge is not None and bridge.live_token_refused()
        except Exception:
            return False
        if refused:
            latency("zeytun_live_auth", self.call_id, status="fallback")
        return refused

    def _pharmacy_live_chain(self):
        # Owner, 2026-12-31: our own voice service for the calls the CRM lists. None is every other
        # call, and this one once the service has failed it for good (_pharmacy_live_chain_lost).
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            return bridge.live_chain() if bridge is not None else None
        except Exception:
            return None

    def _pharmacy_live_chain_refused(self, reason):
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            refused = bridge is not None and bridge.live_chain_refused()
        except Exception:
            return False
        if refused:
            with self.state_lock:
                # The service's own handle: the provider would refuse it.
                self.resumption_handle = None
                self.resumption_currently_available = False
            latency("zeytun_live_chain", self.call_id, status="failed", reason=reason)
        return refused

    def _pharmacy_live_chain_lost(self):
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            return bridge is not None and bridge.live_chain_lost() is True
        except Exception:
            return False

    def _pharmacy_open_chain(self, deadline):
        """A socket at our own service; None for a call that is not its. A call of its own that it does not
        take in a few seconds is not the provider's either: it ends here (owner, 2027-01-02)."""
        give_up = time.monotonic() + ZEYTUN_CHAIN_WAIT_SECONDS
        if deadline is not None:
            give_up = min(give_up, float(deadline))
        while True:
            chain = self._pharmacy_live_chain()
            if chain is None:
                if self._pharmacy_live_chain_lost():
                    latency("zeytun_live_chain", self.call_id, status="lost")
                    raise RuntimeError("own voice service unavailable")
                return None
            try:
                return zeytun_watch_chain(RealtimeWebSocket(
                    chain["host"], "/live", {"Authorization": "Bearer " + chain["pass"]},
                    port=chain["port"], cert_sha256=chain["cert"],
                    handshake_deadline=min(time.monotonic() + ZEYTUN_CHAIN_OPEN_SECONDS, give_up)))
            except Exception as error:
                if time.monotonic() + 0.5 >= give_up:
                    self.pharmacy_bridge.live_chain_refused(gone=True)
                    latency("zeytun_live_chain", self.call_id, status="gone", reason=type(error).__name__)
                else:
                    time.sleep(0.4)

    def _pharmacy_take_early(self, early):
        if self._pharmacy_live_chain() or self._pharmacy_live_token():
            # The early socket was opened on the station's key before the CRM answered:
            # this call's conversation belongs on the token.
            self._pharmacy_drop_early(early)
            return None
        if early["thread"] is not None:
            early["thread"].join(GEMINI_LIVE_SETUP_TIMEOUT_SECONDS)
        with early["lock"]:
            early["closed"] = True
            ws, early["ws"] = early["ws"], None
        return ws

    def _pharmacy_drop_early(self, early):
        with early["lock"]:
            early["closed"] = True
            ws, early["ws"] = early["ws"], None
        if ws is not None:
            ws.close()

    def _pharmacy_kill_switch(self, early):
        asked = time.monotonic()
        try:
            instruction_for_call()
        except Exception as error:
            early["kill_error"] = error
        latency("voice_kill_switch", self.call_id, ms=round((time.monotonic() - asked) * 1000),
                status="disabled" if early["kill_error"] is not None else "enabled")

    def _pharmacy_await_kill_switch(self, early):
        if early["kill"] is None:
            return
        early["kill"].join(5.0)
        if early["kill"].is_alive():
            raise VoiceAgentDisabled("voice agent disabled")
        if early["kill_error"] is not None:
            raise early["kill_error"]

    def _pharmacy_speech_relay(self):
        return self.pharmacy_bridge.speech_relay(
            GEMINI_KEY,
            inject=lambda value: self._handle_gemini_event(value, self.ws),
            speakable=lambda: not (self.closed or self.hangup_started or self.discarding_response),
            alive=lambda: not self.closed,
            room=lambda: self.output_queue.qsize() < GEMINI_LIVE_AUDIO_QUEUE_FRAMES * 4 // 5,
            log=lambda status, **fields: latency("zeytun_tts", self.call_id, status=status, **fields),
            # Model audio proves the session lives: re-arm a pending watchdog.
            progress=lambda: ((self._pause_resume_progress_for_speech(), self._resume_progress_after_speech())
                              if self.resume_progress_pending and not self.resume_progress_waiting_for_speech else None),
            # Our own service sends words only: after a drop too, they are voiced here.
            recovering=lambda: bool(not self._pharmacy_live_chain() and (self.reconnecting or self.fresh_recovery_waiting_for_audio
                                    or self.fresh_recovery_input_fenced)),
            # A reply in English is asked again in Azerbaijani (ZeytunSpeechRelay.FOREIGN_RETRY).
            ask=lambda payload: self._send_pharmacy_result(self.ws, self.gemini_ws_epoch, payload),
            # Owner's call 2026-11-05: an unanswered question is asked again (SILENCE_NUDGE).
            quiet=lambda: not (self.closed or self.hangup_started or self.response_active or self.playback_active
                               or self.local_speech_active or self.reconnecting or self.pharmacy_bridge.pending
                               or self.wrapup_sent or self.closing_response_seq is not None),
            # Owner 2026-11-05: a long pause after the caller gets the wait filler (TURN_FILLER_SECONDS).
            playing=lambda: bool(self.playback_active or self.hangup_started or self.closed),
            # Owner's call 2026-11-30: a rebuilt session that says nothing is asked over by the station itself,
            # before the core's five seconds for its first audio run out (ZeytunSpeechRelay.recovery_tick).
            rebuilt=lambda: bool(self.fresh_recovery_waiting_for_audio and not (self.closed or self.hangup_started)),
            # Owner 2026-12-22: nobody talks to the agent on a call not finished (ZeytunSpeechRelay.away_tick).
            hang_up=lambda: self._end_call_at_deadline("away"),
            closing=lambda: bool(self.wrapup_sent or self.closing_response_seq is not None))

    def _pharmacy_wait_filler(self):
        # The relay logs it (zeytun_tts status=wait_filler) when it plays.
        relay = self._pharmacy_speech_relay()
        if relay is not None:
            relay.filler()

    def _pharmacy_tool_progress(self):
        # Owner's call 2026-10-29: the caller interrupted, the agent looked the
        # product up instead of speaking, and the 2 s "resume progress"
        # watchdog took the live session for wedged and tore it down (new
        # session, a recovery phrase in another voice, then two more drops).
        # A tool call is the model working on the answer it owes.
        timer = None
        with self.state_lock:
            if not self.resume_progress_pending:
                return
            self.resume_progress_epoch += 1
            self.resume_progress_pending = False
            self.resume_progress_waiting_for_speech = False
            self.resume_progress_ws = None
            self.resume_progress_pcm_floor = None
            timer, self.resume_progress_timer = self.resume_progress_timer, None
        self._cancel_timer(timer)
        latency("realtime_response_progress", self.call_id, status="tool_call", engine="gemini_live")

    def _pharmacy_farewell_wait(self):
        # Owner's call 2026-11-30: «Salbutamol», named after the goodbye, never reached the order — the station
        # hung up a second after he stopped, before the model could look the product up. A caller who answers
        # the closing with more than a goodbye (this much speech) is given the time a lookup takes to begin;
        # «sağ olun» is hung up on as before.
        return 3.5 if self.pharmacy_farewell_spoke >= 1.2 else 1.0

    PHARMACY_CLOSED_CAP_SECONDS = 20.0

    def _pharmacy_closing_overdue(self, farewell, now):
        # Pharmacy 443's call 2026-12-21 (832c46fa): the closing was heard in full, then people went on talking
        # near the phone. Every phrase restarted the quiet the station waits for (_pharmacy_farewell_wait; the
        # longest pause was 3.44 s of 3.5), and the line listened to them for four minutes, paid for all the way.
        # A closed call ends this long after the agent's last word, whoever talks. Something more ordered gets its
        # lookup long before that and reopens the call (_pharmacy_reopen_after_closing), which ends this count.
        # An answer in words is heard out and starts the count again. To talk not meant for it the model also
        # "answers" with "..." or "<no speech>" (line stand the same day, 2 calls of 4): that is no answer.
        with self.state_lock:
            if not self.pharmacy_preview or self.closing_response_seq is None or self.pharmacy_closing_deciding:
                self.pharmacy_closed_since = None
                return False
            if farewell == "playing":
                saying = self.active_output_text or ""
                if any(c.isalpha() for c in re.sub(r"<[^>]*>?", " ", saying)):
                    self.pharmacy_closed_since = None
                    return False
                if not saying.strip():
                    return False  # its first words are still on their way
            if self.pharmacy_closed_since is None:
                self.pharmacy_closed_since = now
            return now - self.pharmacy_closed_since >= self.PHARMACY_CLOSED_CAP_SECONDS

    def _pharmacy_reopen_after_closing(self, event):
        # A product lookup after the closing. Owner's call 2026-12-07 (6841a2bb): his «Çox sağ olun» reached
        # the model as «Kreon», the lookup reopened the call, and he was asked how many boxes. Whether the
        # caller ordered more is decided here, on what they said (ZeytunInboundBridge.adds_to_order), off the
        # event thread: recognition of the phrase may still be on its way.
        calls = (event.get("toolCall") or {}).get("functionCalls") if isinstance(event.get("toolCall"), dict) else None
        if not isinstance(calls, list) or not any(isinstance(call, dict) and call.get("name") == "search_pharmacy_catalog"
                                                  for call in calls):
            return
        with self.state_lock:
            if (self.closed or self.hangup_started or self.closing_response_seq is None
                    or self.pharmacy_closing_deciding):
                return
            self.pharmacy_closing_deciding = True
        threading.Thread(target=self._pharmacy_decide_after_closing, name="zeytun-closing-decide",
                         daemon=True).start()

    def _pharmacy_decide_after_closing(self):
        said = self.pharmacy_bridge.caller_after_turn() if self.pharmacy_bridge is not None else None
        # No words from Live at all: unknown, and a real order is worth more than a hang-up a few seconds
        # sooner — the call is reopened, as before 2026-12-07.
        if said is not None and not ZeytunInboundBridge.adds_to_order(said):
            with self.state_lock:
                self.pharmacy_closing_deciding = False
                if self.closed or self.hangup_started or self.closing_response_seq is None:
                    return
            latency("zeytun_closing", self.call_id, status="goodbye_kept", words=len(said.split()))
            self._end_call_at_deadline("farewell")
            return
        self._pharmacy_reopen_closing(heard=said is not None)

    def _pharmacy_reopen_closing(self, heard):
        # The caller ordered something more. The call is no longer closing: the model writes the line,
        # and the closing it says when the caller is done ends the call.
        with self.state_lock:
            self.pharmacy_closing_deciding = False
            if self.closed or self.hangup_started or self.closing_response_seq is None:
                return
            self.closing_response_seq = None
            self.closing_said = False
            self.pharmacy_farewell_spoke = 0.0
            # The reply that carried the closing is still the open item: it is not read as a closing again.
            self.pharmacy_closing_reopened_seq = self.gemini_response_seq
        latency("zeytun_closing", self.call_id, status="reopened", heard=heard)

    def _pharmacy_note_audio(self, filler):
        # "Aha." and "Hmm... bir saniyə." are the station's own clips: they open
        # a reply in this core like any audio, but Google never produced them
        # and sends no boundary for them. The open reply is "filler only" until
        # audio of a provider turn joins it (see _clear_gemini_playback).
        with self.state_lock:
            if not filler:
                self.pharmacy_filler_only = False
            elif self.active_agent_item_id is None or self.agent_turn_complete:
                self.pharmacy_filler_only = True

    def _pharmacy_release_unanswered_boundary(self, epoch):
        # The caller cut an answer, finished speaking, and Google has marked no end of that answer. The core
        # would discard everything for 2 s more, then take the live session for wedged and rebuild it. On 88
        # line-stand calls Google marked the end within 0.02 s (median; 1.2 s at most) 132 times of 147, once
        # later, and 14 times never: those 14 became 12 rebuilds, of which 5 spoke again and the rest ended
        # the call. Meanwhile the session was alive: it answered the caller's phrase inside those 2 s (stand,
        # 2026-11-29) and the answer was discarded with the rest. So a boundary still missing just after the
        # caller stopped is not waited for: the same session goes on, and the watchdog of an owed answer
        # (5 s, a tool call counts) rebuilds it only if it then says nothing.
        released, timer, active_ws = False, None, None
        with self.playback_write_lock:
            with self.state_lock:
                if (
                    self.closed
                    or self.hangup_started
                    or not self.interrupt_boundary_pending
                    or self.interrupt_boundary_waiting_for_speech
                    or not self.discarding_response
                    or self.interrupt_boundary_epoch != epoch
                    or self.ws is None
                    or self.reconnecting
                ):
                    return False
                active_ws = self.ws
                released, timer = self._release_boundary_locked("station_timeout")
                if released:
                    # No turnComplete of that answer is in flight to be told apart from the next one's.
                    self.released_turn_complete_debt = max(0, self.released_turn_complete_debt - 1)
        if not released:
            return False
        self._cancel_timer(timer)
        relay = self._pharmacy_speech_relay()
        if relay is not None:
            relay.generation_over()
        self._emit_boundary_release("station_timeout")
        self._start_resume_progress_watchdog(active_ws, owed_response=True)
        return True

    def _send_pharmacy_result(self, active_ws, expected_epoch, payload):
        with self.gemini_event_lock:
            with self.state_lock:
                if (self.closed or self.hangup_started or self.ws is not active_ws
                        or self.gemini_ws_epoch != expected_epoch):
                    return False
            body = payload() if callable(payload) else payload
            return bool(body is not None and self._send_gemini_event(active_ws, body))

'''
    replace('    def _setup_event(self, resume_handle=None):\n', method + '    def _setup_event(self, resume_handle=None):\n')
    anchor = '        self._accept_resumption_update(event)\n        if "goAway" in event:'
    replacement = '''        if self.pharmacy_preview:
            # Owner's call 2026-11-03 (ac5ccd37): the Live session dropped at
            # 299 s and its recovery 5 s later, the first call past 5 minutes.
            # Whether the provider warned first, and with what, is the question.
            if "goAway" in event:
                notice = event.get("goAway")
                latency("zeytun_goaway", self.call_id, time_left=str((notice or {}).get("timeLeft"))[:16]
                        if isinstance(notice, dict) else None, resumable=bool(self.resumption_currently_available))
            epoch = self.gemini_ws_epoch
            current = lambda: (not self.closed and not self.hangup_started
                and self.ws is active_ws and self.gemini_ws_epoch == epoch)
            send = lambda payload: self._send_pharmacy_result(active_ws, epoch, payload)
            if self.pharmacy_bridge.handle(event, send, current):
                if "toolCall" in event:
                    self._pharmacy_tool_progress()
                    self._pharmacy_reopen_after_closing(event)
                return
            relay = self._pharmacy_speech_relay()
            if relay is not None and relay.filter(event, epoch):
                return
        self._accept_resumption_update(event)
        if "goAway" in event:'''
    replace(anchor, replacement)
    replace('''        ws = None
        try:
            ws = self._open_gemini_websocket()
            self._await_setup(ws)
        except Exception:
            if ws is not None:
                ws.close()
            raise
        self.setup_complete = True
''', '''        ws = None
        try:
            ws = self._pharmacy_take_early(early) or self._open_gemini_websocket()
            try:
                self._await_setup(ws)
            except Exception:
                # The provider opened the socket for the CRM's token and refused the
                # session: the call goes on, on the station's own key.
                if not (self._pharmacy_live_chain_refused("setup") or self._pharmacy_live_token_refused()):
                    raise
                ws.close()
                ws = None
                ws = self._open_gemini_websocket()
                self._await_setup(ws)
            if self._pharmacy_live_chain():
                latency("zeytun_live_chain", self.call_id, status="open")
            elif self._pharmacy_live_token():
                latency("zeytun_live_auth", self.call_id, status="token")
            self._pharmacy_await_kill_switch(early)
        except Exception:
            if ws is not None:
                ws.close()
            self._pharmacy_drop_early(early)
            raise
        self.setup_complete = True
''')
    replace('''                replacement = self._open_gemini_websocket(
                    timeout_seconds=remaining,
                    deadline=deadline,
                )
''', '''                # A session of our own service is replaced there: the old one's handle is not asked for.
                if self._pharmacy_live_chain():
                    with self.state_lock:
                        self.resumption_handle = None
                        self.resumption_currently_available = False
                replacement = self._open_gemini_websocket(
                    timeout_seconds=remaining,
                    deadline=deadline,
                )
''')
    # Owner, 2026-11-23: Live on the organization's own key. With a token of the CRM's the
    # socket is the provider's token endpoint; the token is never logged, like the key.
    replace('''        path = self.GEMINI_PATH + "?key=" + urllib.parse.quote(GEMINI_KEY, safe="")
''', '''        chain_ws = self._pharmacy_open_chain(deadline)
        if chain_ws is not None:
            return chain_ws
        own_key_path = self.GEMINI_PATH + "?key=" + urllib.parse.quote(GEMINI_KEY, safe="")
        live_token = self._pharmacy_live_token()
        path = (self.GEMINI_PATH + "Constrained?access_token=" + urllib.parse.quote(live_token, safe="")
                if live_token else own_key_path)
''')
    replace('''        return RealtimeWebSocket(
            self.GEMINI_HOST,
            path,
            {},
            timeout=timeout_seconds,
            handshake_deadline=deadline,
        )
''', '''        try:
            return RealtimeWebSocket(
                self.GEMINI_HOST,
                path,
                {},
                timeout=timeout_seconds,
                handshake_deadline=deadline,
            )
        except Exception:
            # The token did not open a socket: once, on the station's own key.
            if not (live_token and self._pharmacy_live_token_refused()):
                raise
        return RealtimeWebSocket(
            self.GEMINI_HOST,
            own_key_path,
            {},
            timeout=timeout_seconds,
            handshake_deadline=deadline,
        )
''')
    # The opening is fixed text: the caller hears it now, not after the model
    # has said it and the TTS has voiced it again (about two seconds).
    replace('''            self.greeting_sent = True
            latency(
                "greeting",
                self.call_id,
                status="sent",
                engine="gemini_live",
            )
''', '''            self.greeting_sent = True
            latency(
                "greeting",
                self.call_id,
                status="sent",
                engine="gemini_live",
            )
            if self.pharmacy_preview and not self.is_callback:
                relay = self._pharmacy_speech_relay()
                if relay is not None and relay.prefill(self.crm_opening_text, self.gemini_ws_epoch):
                    latency("zeytun_opening", self.call_id, status="prefill")
''')
    # Owner, 2026-10-25: «после прощания почему не кладёт трубку?» — the goodbye
    # ended at 20:35:14.5 and the station still waited (3 s for a caller who
    # might answer it, then 1.5 s): the caller hung up first. A pharmacy call
    # closes only after the caller said goodbye, so it hangs up about a second
    # after the closing has played. Other calls keep the core's waits.
    replace("                elif now - caller_quiet_since >= CALL_FAREWELL_CALLER_WAIT_SECONDS:\n",
            "                elif now - caller_quiet_since >= (self._pharmacy_farewell_wait() if self.pharmacy_preview else CALL_FAREWELL_CALLER_WAIT_SECONDS):\n")
    # Talk near the phone after the closing kept the line open for four minutes (_pharmacy_closing_overdue).
    replace("            if farewell == \"caller\":\n                farewell_done_at = None\n",
            "            if self._pharmacy_closing_overdue(farewell, now):\n"
            "                self._end_call_at_deadline(\"farewell_cap\")\n"
            "                return\n"
            "            if farewell == \"caller\":\n                farewell_done_at = None\n")
    # Owner's call 2026-11-30: a product named after the goodbye. How long the caller has spoken since the
    # closing (_pharmacy_farewell_wait), and a closing the model reopened by looking a product up
    # (_pharmacy_reopen_after_closing) is not read as a closing again.
    replace("                if not caller_quiet:\n                    caller_quiet_since = None\n",
            "                if not caller_quiet:\n                    caller_quiet_since = None\n"
            "                    if self.pharmacy_preview and self.local_speech_active:\n"
            "                        self.pharmacy_farewell_spoke += CALL_DEADLINE_POLL_SECONDS\n")
    replace("        own_closing = self._closing_in_locked(text)\n",
            "        own_closing = self._closing_in_locked(text) and item_seq > self.pharmacy_closing_reopened_seq\n")
    # Owner, 2026-11-30 («Да, 2 секунды»): 0.8 s after a closing nobody answered left a person no time to
    # begin a phrase — on his trial call the product he meant to add after the goodbye was never heard, and the
    # reopening of a closed call (_pharmacy_reopen_after_closing) could only catch speech over the closing itself.
    # Two seconds: time to begin; the call that was simply over hangs up a second and a bit later than before.
    replace("                elif now - farewell_done_at >= CALL_FAREWELL_HANGUP_DELAY_SECONDS:\n",
            "                elif now - farewell_done_at >= (2.0 if self.pharmacy_preview else CALL_FAREWELL_HANGUP_DELAY_SECONDS):\n")
    # Owner's call 2026-11-03 (85cb2f29): the speech gate (Silero) scored the
    # caller's loud words 0.0-0.02 while the agent was silent and dropped them:
    # "Mezim forte on min, on qutu" reached the model as "qutu", and the last
    # 2.5 s (Smekta, Lineks, Amoksiklav) not at all, so the agent waited and
    # the caller hung up. The gate exists against the agent's own echo; on the
    # pharmacy line it vetoes only while the agent speaks and for 0.4 s after,
    # and loudness alone decides otherwise, as before the gate. Owner's call
    # 2026-11-05 (4c36453f): "krem", said right after the question, fell into
    # the 0.8 s it was before; the echo tail of the line is shorter.
    # Owner's call 2026-11-06 (452259a8): "agent speaking" also counts the
    # model's own greeting turn, which the line never voices (the CRM opening
    # plays instead) and which ran ~3 s past the audible greeting. The gate
    # dropped the caller's first second ("…mərkəzi aptekdən") there, the model
    # got a quiet fragment and heard it as the drug "Adenurik". The veto is
    # against echo, so on the pharmacy line it follows what is actually played.
    # Owner's WhatsApp call 2026-11-12 (3e1cbd45): the gate scored his loud
    # words 0.02 while the agent talked and dropped 1.3 s of them. The WhatsApp
    # app cancels its own echo, so a WhatsApp call is never vetoed.
    replace("            if loud and verdict is False:\n",
            "            if self.pharmacy_preview:\n"
            "                with self.state_lock:\n"
            "                    pharmacy_audible = bool(self.playback_active)\n"
            "                if pharmacy_audible:\n"
            "                    self.pharmacy_agent_heard_at = time.monotonic()\n"
            "            if loud and verdict is False and (not self.pharmacy_preview or (not self.pharmacy_whatsapp and (pharmacy_audible\n"
            "                    or time.monotonic() - getattr(self, 'pharmacy_agent_heard_at', 0.0) < 0.4))):\n")
    # Owner's queue 2026-11-06, task 1 («qeyd etdim» without a save): a fresh
    # session got the last 8 turns, so lines the model had confirmed earlier
    # and not saved were gone, and its next save overwrote the order with the
    # shorter list (line stand, pauses + a planned drop: 0 of 6 lines). The
    # pharmacy line restores the whole call (60 turns), and the restore asks
    # for one silent save of every confirmed line before the model speaks.
    replace('            "turns": ordered[-max(2, GEMINI_LIVE_CONTEXT_RESTORE_TURNS):],\n',
            '            "turns": ordered[-max(2, ZEYTUN_RESTORE_TURNS if self.pharmacy_preview\n'
            '                                   else GEMINI_LIVE_CONTEXT_RESTORE_TURNS):],\n')
    replace('            + obligation\n',
            '            + (zeytun_restore_note(self.pharmacy_bridge) if self.pharmacy_preview else "")\n'
            '            + obligation\n')
    # Task 3 (2026-11-06): every restore after a drop in silence asked the caller to
    # repeat; on the pharmacy line only a caller who spoke after the agent's last audio is.
    replace('        if state.get("untranscribed_caller_turn"):\n',
            '        if state.get("untranscribed_caller_turn") and (not self.pharmacy_preview\n'
            '                                                     or zeytun_caller_owed(self.pharmacy_bridge)):\n')
    # Owner's queue 2026-11-06 (line stand): a fresh session that took longer
    # than 2.5 s to set up, or to its first TTS audio (the line's TTS adds
    # ~1 s), ended the pharmacy's call. Its setup took 0.5-0.9 s on the stand,
    # but Google is sometimes slower; 2.5 s more silence costs far less than
    # a dropped order. Other calls keep 2.5 s.
    replace("                GEMINI_LIVE_FRESH_RECOVERY_TIMEOUT_SECONDS,\n",
            "                (5.0 if self.pharmacy_preview else GEMINI_LIVE_FRESH_RECOVERY_TIMEOUT_SECONDS),\n")
    replace("                GEMINI_LIVE_FRESH_RECOVERY_FIRST_AUDIO_TIMEOUT_SECONDS,\n",
            "                (5.0 if self.pharmacy_preview else GEMINI_LIVE_FRESH_RECOVERY_FIRST_AUDIO_TIMEOUT_SECONDS),\n")
    # Only recovery wording changes; pharmacy calls are never marked as demos.
    for phrase in ['"what they last said" if self.is_demo_call', '"question" if self.is_demo_call', '"" if self.is_demo_call',
                   'FRESH_RECOVERY_REPEAT_SENTENCES_NEUTRAL if self.is_demo_call']:
        replace(phrase, phrase.replace('self.is_demo_call', '(self.is_demo_call or self.pharmacy_preview)'))
    # Call d989050b, 2026-11-30: the caller went on dictating over "Aha.". That
    # clip is the station's own, yet in this core it opens a reply like any
    # audio, and a caller who speaks over an open reply makes the core discard
    # everything until Google marks the reply's end. Google never produced the
    # clip and marked nothing: 2 s later the core took the live session for
    # wedged, rebuilt it, the new one said nothing for 5 s and the call was
    # hung up. A reply that holds only the station's own clip needs no boundary
    # from Google: the caller cutting it is its end.
    replace('                raise RuntimeError("unaligned Gemini Live audio")\n                self._queue_gemini_audio(pcm24)\n',
            '                raise RuntimeError("unaligned Gemini Live audio")\n'
            '                if self.pharmacy_preview:\n'
            '                    self._pharmacy_note_audio(event.get(ZeytunSpeechRelay.FILLER) is True)\n'
            '                self._queue_gemini_audio(pcm24)\n')
    replace('    def _clear_gemini_playback(self, event="barge_in"):\n        boundary_epoch = None\n',
            '    def _clear_gemini_playback(self, event="barge_in"):\n        boundary_epoch = None\n'
            '        pharmacy_filler_cut = False\n')
    replace('                boundary_already_complete = self.agent_turn_complete\n',
            '                if (\n'
            '                    self.pharmacy_preview\n'
            '                    and self.pharmacy_filler_only\n'
            '                    and not self.agent_turn_complete\n'
            '                ):\n'
            '                    self.agent_turn_complete = True\n'
            '                    self.gemini_generation_complete = True\n'
            '                    pharmacy_filler_cut = True\n'
            '                self.pharmacy_filler_only = False\n'
            '                boundary_already_complete = self.agent_turn_complete\n')
    replace('        latency(event, self.call_id, turn=self.turns, generation=generation)\n        if boundary_epoch is not None:\n',
            '        latency(event, self.call_id, turn=self.turns, generation=generation)\n'
            '        if pharmacy_filler_cut:\n'
            '            # An answer finished by Google but not voiced yet answers a phrase the\n'
            '            # caller has since gone on from; nothing else would stop it now.\n'
            '            relay = self._pharmacy_speech_relay()\n'
            '            dropped = relay.cut() if relay is not None else 0\n'
            '            latency("zeytun_tts", self.call_id, status="filler_cut", dropped=dropped)\n'
            '        if boundary_epoch is not None:\n')
    # A boundary Google has not sent by the time the caller stopped speaking is not coming (see
    # _pharmacy_release_unanswered_boundary): a pharmacy call waits 0.3 s for it, not 2 s, and then goes on
    # in the same session instead of rebuilding it.
    replace("""        delay = max(
            0.1,
            min(5.0, GEMINI_LIVE_INTERRUPT_BOUNDARY_TIMEOUT_SECONDS),
        )

        def expire():
            claimed = False
            failed_ws = None
            fresh_epoch_before = None
""", """        delay = max(
            0.1,
            min(5.0, 0.3 if self.pharmacy_preview else GEMINI_LIVE_INTERRUPT_BOUNDARY_TIMEOUT_SECONDS),
        )

        def expire():
            if self.pharmacy_preview and self._pharmacy_release_unanswered_boundary(epoch):
                return
            claimed = False
            failed_ws = None
            fresh_epoch_before = None
""")
    # A pharmacy answer is voiced by the TTS relay, ~1 s after the model's
    # text: the 2 s bound left one second for the model itself. The core
    # already caps the bound at 5 s.
    replace("            min(5.0, GEMINI_LIVE_RESUME_PROGRESS_TIMEOUT_SECONDS),\n",
            "            min(5.0, 5.0 if self.pharmacy_preview else GEMINI_LIVE_RESUME_PROGRESS_TIMEOUT_SECONDS),\n")
    # Call 7c2383d1, 2026-11-03: the CRM transcript lost two answers the
    # caller heard (see zeytun_call_transcript). Other calls keep the core's
    # own record.
    replace('''            excluded = set(self.truncated_items)
            excluded.update(self.non_business_transcript_items)
        return [
''', '''            excluded = set(self.truncated_items)
            excluded.update(self.non_business_transcript_items)
            heard = (set(self.truncated_items), set(self.audible_agent_items),
                     set(self.non_business_transcript_items), dict(self.dialog_turn_keys))
        if self.pharmacy_preview:
            # Task 13 (2026-11-06): the call's Gemini usage, once, as the call's record is made.
            log_cost = getattr(self.pharmacy_bridge, "log_cost", None)
            if log_cost is not None:
                log_cost(lambda status, **fields: latency("zeytun_cost", self.call_id, status=status, **fields))
            return zeytun_call_transcript(order, items, *heard)
        return [
''')
    # Owner, 2026-11-04: the line sounded hoarse, the same voice converted
    # with a filter did not. Pharmacy calls go to 8 kHz through the filtered
    # zeytun_phone_band; other calls keep ratecv.
    replace('''                        pcm8, self.output_resample_state = audioop.ratecv(
                            pcm24,
                            2,
                            1,
                            GEMINI_LIVE_OUTPUT_RATE,
                            8000,
                            self.output_resample_state,
                        )
''', '''                        if self.pharmacy_preview:
                            pcm8, self.output_resample_state = zeytun_phone_band(
                                pcm24, self.output_resample_state)
                        else:
                            pcm8, self.output_resample_state = audioop.ratecv(
                                pcm24,
                                2,
                                1,
                                GEMINI_LIVE_OUTPUT_RATE,
                                8000,
                                self.output_resample_state,
                            )
''')
    # Measured 2026-11-04 (see ZEYTUN_RESUME_* in the bridge): a dropped
    # pharmacy session is resumed by its one handle, the caller's turn going
    # on where it stopped, before the core's own recovery is tried. Same
    # session, same voice, no notice; without a resume the core recovers as
    # before.
    replace("        self.pharmacy_bridge = None\n",
            "        self.pharmacy_bridge = None\n        self.pharmacy_resumes = []\n        self.pharmacy_resume_total = 0\n")
    replace('''                if goaway_result == "none":
                    if self._recover_gemini(
''', '''                if goaway_result == "none":
                    if (self.pharmacy_preview
                            and (bare_receive_eof or isinstance(error, (RealtimeWebSocketClosed, OSError)))
                            and self._pharmacy_resume(type(error).__name__, active_ws)):
                        continue
                    if self._recover_gemini(
''')
    replace('''                if not self._recover_gemini(
                    type(error).__name__, delivery_ws
                ):
                    self.fail_closed()
''', '''                if not (self.pharmacy_preview
                        and self._pharmacy_resume(type(error).__name__, delivery_ws)) and not self._recover_gemini(
                    type(error).__name__, delivery_ws
                ):
                    self.fail_closed()
''')
    replace('    def _setup_event(self, resume_handle=None):\n', '''    def _pharmacy_resume(self, error_type, failed_ws):
        """Resume a dropped pharmacy session by its handle; False leaves recovery to the core."""
        if self._pharmacy_live_chain_refused(error_type):
            # Our own service dropped the call: a new session there, from the conversation the station
            # holds; its old handle is gone with it.
            return False
        with self.reconnect_lock:
            with self.gemini_event_lock:
                with self.control_send_lock:
                    with self.state_lock:
                        if self.closed or self.hangup_started:
                            return False
                        if self.ws is not None and self.ws is not failed_ws:
                            return True
                        handle = self.resumption_handle
                        now = time.monotonic()
                        allowed, recent = zeytun_resume_allowed(self.pharmacy_resumes, self.pharmacy_resume_total, now)
                        if not handle or not allowed:
                            return False
                        self.pharmacy_resumes = recent + [now]
                        self.pharmacy_resume_total += 1
                        # The provider keeps the caller's open turn: only what
                        # the caller says from now on is sent, into that turn.
                        window_open = self.provider_activity_open
                        self.reconnecting = True
                        self.gemini_ws_epoch += 1
                        self.ws = None
                        if self.goaway_ws is failed_ws:
                            self.goaway_ws = None
                            self.goaway_deadline = 0.0
            try:
                failed_ws.close()
            except Exception:
                pass
            latency("zeytun_resume", self.call_id, status="started", error_type=error_type, window_open=window_open)
            started = time.monotonic()
            attempts = 0
            replacement = None
            try:
                while True:
                    attempts += 1
                    deadline = started + ZEYTUN_RESUME_WINDOW_SECONDS
                    try:
                        replacement = self._open_gemini_websocket(deadline=deadline)
                        self._await_setup(replacement, resume_handle=handle, deadline=deadline)
                        break
                    except EOFError as error:  # RealtimeWebSocketClosed is one, with its code
                        if replacement is not None:
                            replacement.close()
                            replacement = None
                        if not zeytun_resume_retry(getattr(error, "code", None), started, time.monotonic()):
                            raise
                    time.sleep(ZEYTUN_RESUME_RETRY_SECONDS)
                    with self.state_lock:
                        if self.closed or self.hangup_started:
                            raise EOFError("call ended during resume")
                discarded = 0
                while True:
                    with self.state_lock:
                        if self.closed or self.hangup_started:
                            raise EOFError("call ended during resume")
                        buffered = bytes(self.pending_gemini_input)
                        self.pending_gemini_input.clear()
                    if buffered and not window_open:
                        # Outside a caller turn the provider takes no audio.
                        discarded += len(buffered)
                        buffered = b""
                    if not buffered:
                        with self.gemini_event_lock:
                            with self.control_send_lock:
                                with self.state_lock:
                                    if self.closed or self.hangup_started:
                                        raise EOFError("call ended during resume")
                                    if self.pending_gemini_input:
                                        continue
                                    end_turn = bool(window_open and not self.local_speech_active)
                                    owed_response = bool(
                                        self.response_active
                                        or (self.latest_customer_item_id is not None and not self.customer_turn_complete))
                                    playback_progress_version = self.gemini_playback_progress_version
                                    self.resume_progress_pcm_floor = self.gemini_audio_enqueue_seq
                                    self.gemini_ws_epoch += 1
                                    self.ws = replacement
                                    self.gemini_input_release_at = 0.0
                                    self.provider_activity_open = bool(window_open and not end_turn)
                                    self.reconnecting = False
                                    timers = self._retire_fresh_recovery_episode_locked()
                        break
                    event = {"realtimeInput": {"audio": {"data": base64.b64encode(buffered).decode("ascii"),
                                                         "mimeType": "audio/pcm;rate=%d" % GEMINI_LIVE_INPUT_RATE}}}
                    if not self._send_gemini_event(replacement, event, require_current=False):
                        raise EOFError("Gemini buffered input cancelled")
                for timer in timers:
                    self._cancel_timer(timer)
                if end_turn:
                    # The caller finished speaking while the session was away.
                    self._send_gemini_event(replacement, {"realtimeInput": {"activityEnd": {}}})
                    latency("gemini_activity", self.call_id, status="end", engine="gemini_live")
                self._start_resume_progress_watchdog(replacement, owed_response=owed_response,
                                                     expected_progress_version=playback_progress_version)
                latency("zeytun_resume", self.call_id, status="ok", attempts=attempts,
                        ms=round((time.monotonic() - started) * 1000), discarded_bytes=discarded, end_turn=end_turn)
                return True
            except Exception as error:
                if replacement is not None:
                    try:
                        replacement.close()
                    except Exception:
                        pass
                with self.gemini_event_lock:
                    with self.control_send_lock:
                        with self.state_lock:
                            if self.ws is replacement:
                                self.ws = None
                            self.reconnecting = False
                latency("zeytun_resume", self.call_id, status="failed", attempts=attempts,
                        error_type=type(error).__name__, close_code=getattr(error, "code", None),
                        ms=round((time.monotonic() - started) * 1000))
                return False

    def _setup_event(self, resume_handle=None):
''')
    # Owner, 2026-11-29 («Да, встраивай»): the planned swap (SWAP_* in the bridge). A watch thread
    # sets up a fresh session ahead once a save of the list made the swap due (the swap note: the list
    # and the last lookups, in its rules); at a quiet moment it gets the call so far as turns ending on
    # the agent (turnComplete false: it waits for the caller) and takes over. The caller starting to
    # speak before the switch keeps the old one. The old socket is closed only after the switch; its
    # receive loop then sees another current socket and goes on without recovery.
    replace('    def _setup_event(self, resume_handle=None):\n', '''    def _pharmacy_swap_loop(self):
        """The planned swap. The fresh session is set up ahead (a spare: nothing is billed before a turn) and
        taken at the first quiet moment, so the switch itself is one send. Line stand 2026-11-29: set up at
        the quiet moment, its ~0.5 s setup lost 7 of 7 tries to a caller who answered within a second."""
        quiet_since = None
        prepared_at = 0.0
        try:
            while True:
                time.sleep(0.1)
                with self.state_lock:
                    if self.closed or self.hangup_started:
                        return
                    # Not "the reply has finished playing": the line's reply is the station's own voice of text the
                    # session already finished (turnComplete, with its usageMetadata in the same message), so the old
                    # session has nothing left to send while it plays. Pharmacy 443's call e92a3909 (2026-12-15):
                    # 35 spares, one swap in 8 minutes — the caller answers at once or talks over the reply (24
                    # barge-ins), and the moment of silence after the reply never came. The line stand's quick and
                    # overlapping callers: 13 spares, no swap.
                    quiet = bool(self.ws is not None and not self.reconnecting and self._pharmacy_turn_settled_locked()
                                 and not self.provider_activity_open and not self.local_speech_active
                                 and not self.fresh_recovery_episode_active and not self.wrapup_sent
                                 and self.closing_response_seq is None)
                if not self.pharmacy_bridge.swap_wanted():
                    self._pharmacy_drop_spare()
                    quiet_since = None
                    continue
                quiet = quiet and self.pharmacy_bridge.swap_due()  # a lookup in flight only delays it
                try:
                    spare = getattr(self, "pharmacy_swap_spare", None)
                    now = time.monotonic()
                    # A lookup or a save since the spare was set up no longer throws it away: the swap gives it the
                    # note as it is then (_pharmacy_swap). Dictating, the caller's every phrase is a lookup — the
                    # spare went stale before the next quiet moment, and it took 0.5-1.3 s and a 2 s gap to get one.
                    if spare is not None and now - spare["at"] > ZEYTUN_SWAP_SPARE_SECONDS:
                        self._pharmacy_drop_spare()
                        spare = None
                    if spare is None:
                        quiet_since = None
                        if now - prepared_at >= ZEYTUN_SWAP_PREPARE_GAP_SECONDS:
                            prepared_at = now
                            self._pharmacy_prepare_spare()
                        continue
                    if not quiet:
                        quiet_since = None
                    elif quiet_since is None:
                        quiet_since = now
                    elif now - quiet_since >= ZEYTUN_SWAP_QUIET_SECONDS:
                        quiet_since = None
                        self._pharmacy_swap()
                except Exception as error:
                    self._pharmacy_drop_spare()
                    latency("zeytun_swap", self.call_id, status="failed", error_type=type(error).__name__)
        finally:
            self._pharmacy_drop_spare()

    def _pharmacy_drop_spare(self):
        spare = getattr(self, "pharmacy_swap_spare", None)
        self.pharmacy_swap_spare = None
        if spare is not None:
            try:
                spare["ws"].close()
            except Exception:
                pass

    def _pharmacy_prepare_spare(self):
        """Open and set up the fresh session with the swap note in its rules; the call stays where it is."""
        note = self.pharmacy_bridge.swap_note()
        with self.reconnect_lock:
            with self.state_lock:
                if self.ws is None or self.closed or self.hangup_started or self.reconnecting:
                    return False
                handle = (self.resumption_handle, self.resumption_handle_version, self.resumption_currently_available)
            previous_context = getattr(self, "pharmacy_swap_context", "")
            # Read by _setup_event; no other setup runs while reconnect_lock is held.
            self.pharmacy_swap_context = "\\n\\n" + note
            started = time.monotonic()
            ws = None
            try:
                deadline = started + ZEYTUN_SWAP_SETUP_SECONDS
                ws = self._open_gemini_websocket(deadline=deadline)
                self._await_setup(ws, resume_handle=None, deadline=deadline)
                with self.state_lock:
                    spare_handle = (self.resumption_handle, self.resumption_handle_version,
                                    self.resumption_currently_available)
            except Exception as error:
                if ws is not None:
                    try:
                        ws.close()
                    except Exception:
                        pass
                latency("zeytun_swap", self.call_id, status="spare_failed", error_type=type(error).__name__,
                        ms=round((time.monotonic() - started) * 1000))
                return False
            finally:
                # Until the switch the live session's rules and its resumption handle stay as they were.
                self.pharmacy_swap_context = previous_context
                with self.state_lock:
                    self.resumption_handle, self.resumption_handle_version, self.resumption_currently_available = handle
        self.pharmacy_swap_spare = {"ws": ws, "note": note, "at": time.monotonic(), "handle": spare_handle}
        latency("zeytun_swap", self.call_id, status="spare", ms=round((time.monotonic() - started) * 1000))
        return True

    def _pharmacy_turn_settled_locked(self):
        """The caller's last phrase is answered and no interrupted answer is still owed its boundary (state_lock held).
        Line stand 2026-11-29: a swap in the 0.3 s between the caller's activityEnd and the model's answer
        closed the session that was about to answer, and the call fell into recovery."""
        return not (self.response_active
                    or (self.latest_customer_item_id is not None and not self.customer_turn_complete)
                    or self.discarding_response or self.awaiting_post_interrupt_model_turn
                    or self.interrupt_boundary_pending or self.released_turn_complete_debt)

    def _pharmacy_swap_turns(self, state):
        """The call so far as conversation turns ending on the agent's own last words, or None. Line stand
        2026-11-29: a session given the call only in its rules took 6-11 s to its first answer (5 of 7
        swaps), while the caller went on talking; turns are read when they arrive. Ending on the agent
        leaves nothing to answer, so it waits for the caller (seeded with a caller turn last, it spoke)."""
        turns = []
        for turn in state.get("turns") or []:
            if turn.get("opaque"):
                continue
            text = " ".join(str(turn.get("text") or "").split())
            if not text:
                continue
            if turn["role"] == "agent":
                if turn.get("partial"):
                    text = text + " " + CONTEXT_RESTORE_CUTOFF_MARKER
                turns.append({"role": "model", "parts": [{"text": text}]})
            else:
                turns.append({"role": "user", "parts": [{"text": text}]})
        turns = self._normalise_restore_turns(turns)
        if not turns or turns[-1]["role"] != "model":
            return None
        return {"clientContent": {"turns": turns, "turnComplete": False}}

    def _pharmacy_swap(self):
        """Hand the call to the spare: the call so far as its turns, then the switch; False keeps the call."""
        spare = self.pharmacy_swap_spare
        with self.reconnect_lock:
            with self.state_lock:
                old = self.ws
                if spare is None or old is None or self.closed or self.hangup_started or self.reconnecting:
                    return False
            state = self._dialog_restore_state()
            seed = self._pharmacy_swap_turns(state)
            if seed is None:
                # The agent's last words are not in the record yet — a reply counts from its first sound on the line:
                # no place to cut. Said once per spare: the watch asks again every 0.1 s.
                if not spare.get("no_cut"):
                    spare["no_cut"] = True
                    latency("zeytun_swap", self.call_id, status="no_cut")
                return False
            # The spare's rules hold the note as it was when it was set up. A lookup or a save since: the note as it
            # is now opens the turns, in the words the call's other app notes use, and stands in the rules of any
            # later session of the call.
            note = self.pharmacy_bridge.swap_note()
            fresh = note != spare["note"]
            if fresh:
                seed["clientContent"]["turns"][0]["parts"].insert(0, {"text": ZEYTUN_SWAP_NOTE_UPDATE + note + "]"})
            started = time.monotonic()
            seeded = False
            try:
                with self.gemini_event_lock:
                    with self.control_send_lock:
                        with self.state_lock:
                            if not self._pharmacy_swap_quiet_locked(old):
                                raise EOFError("caller turn began before the swap")
                        spare["ws"].send_json(seed)
                        seeded = True
                        with self.state_lock:
                            if not self._pharmacy_swap_quiet_locked(old):
                                raise EOFError("caller turn began during the swap")
                            self.pharmacy_swap_context = "\\n\\n" + note
                            # Its own resumption handle: a later drop resumes the new session.
                            (self.resumption_handle, self.resumption_handle_version,
                             self.resumption_currently_available) = spare["handle"]
                            self.gemini_ws_epoch += 1
                            self.ws = spare["ws"]
                            self.pharmacy_swap_spare = None
            except Exception as error:
                if seeded:
                    self._pharmacy_drop_spare()  # it holds the call's turns now: never seed it twice
                latency("zeytun_swap", self.call_id, status="kept", error_type=type(error).__name__,
                        ms=round((time.monotonic() - started) * 1000))
                return False
        try:
            old.close()
        except Exception:
            pass
        swaps = self.pharmacy_bridge.swap_done()
        latency("zeytun_swap", self.call_id, status="ok", n=swaps, turns=len(state.get("turns") or []),
                note="turn" if fresh else "rules", ms=round((time.monotonic() - started) * 1000))
        return True

    def _pharmacy_swap_quiet_locked(self, old):
        return not (self.closed or self.hangup_started or self.ws is not old or self.reconnecting
                    or not self._pharmacy_turn_settled_locked() or self.provider_activity_open
                    or self.local_speech_active or self.pending_gemini_input)

    def _setup_event(self, resume_handle=None):
''')
    # The old socket's receive loop, after a swap: another socket is current, so this is no failure.
    replace('''            except Exception as error:
                if self.closed or self.hangup_started:
                    break
                # The raw RFC6455 adapter raises an exact EOFError when TCP
''', '''            except Exception as error:
                if self.closed or self.hangup_started:
                    break
                with self.state_lock:
                    swapped_away = self.pharmacy_preview and self.ws is not None and self.ws is not active_ws
                if swapped_away:
                    continue
                # The raw RFC6455 adapter raises an exact EOFError when TCP
''')
    # Owner, 2026-11-04 (task 6 of docs/zeytun-line-recognition-plan.md):
    # a second ear. Each caller phrase, activityStart to activityEnd, goes to
    # the CRM as the 8 kHz audio the provider gets before its resample (no
    # lookback); the CRM transcribes it itself and searches with that text
    # too. The bridge copies and sends it (utterance_audio/utterance_edge),
    # off this thread, once the CRM's session asks for it ("utterance": true);
    # ZEYTUN_UTTERANCE_ENABLED=0 switches it off at the station.
    replace("            self._resume_progress_after_speech()\n\n        pcm16, self.gemini_input_resample_state = audioop.ratecv(\n",
            "            self._resume_progress_after_speech()\n\n"
            "        if self.pharmacy_preview:\n"
            "            self.pharmacy_bridge.utterance_audio(payload)\n"
            "        pcm16, self.gemini_input_resample_state = audioop.ratecv(\n")
    replace("""                if self.provider_activity_open:
                    self.provider_activity_open = False
                    activity_open = False
        if activity_open is not None and not GEMINI_LIVE_PROVIDER_VAD:
""", """                if self.provider_activity_open:
                    self.provider_activity_open = False
                    activity_open = False
        if self.pharmacy_preview and activity_open is not None and not GEMINI_LIVE_PROVIDER_VAD:
            self.pharmacy_bridge.utterance_edge(activity_open, payload)
        if activity_open is not None and not GEMINI_LIVE_PROVIDER_VAD:
""")
    # A turn the resumed session closes is the end of that caller phrase.
    replace('''                    self._send_gemini_event(replacement, {"realtimeInput": {"activityEnd": {}}})
''', '''                    self._send_gemini_event(replacement, {"realtimeInput": {"activityEnd": {}}})
                    self.pharmacy_bridge.utterance_edge(False)
''')
    # Owner, 2026-10-28: the station resends an order the CRM did not answer.
    # Started with the service, so what a previous run left is sent before
    # the first call after a restart.
    replace('    logging.info("Fanum Voice Core listening on %s:%s",HOST,PORT)\n',
            '    if os.environ.get("ZEYTUN_INBOUND_PILOT_ENABLED") == "1":\n'
            '        zeytun_order_spool(CRM_RUNTIME_URL, CRM_RUNTIME_TOKEN, latency)\n'
            '    logging.info("Fanum Voice Core listening on %s:%s",HOST,PORT)\n')
    # Owner, 2026-11-11 («почему расходов 0?»): a pharmacy leg's result carries what the
    # leg spent on Live and speech (the bridge's call_usage), for the CRM's spend report.
    # The CRM accepts `usage` since the PR that added this; every other call sends none.
    replace('    demo_prompt_applied=False,\n):\n',
            '    demo_prompt_applied=False,\n    usage=None,\n):\n')
    replace('''    if recovery_attempts is not None:
        payload["recoveryAttempts"] = max(0, min(100, int(recovery_attempts)))
''', '''    if recovery_attempts is not None:
        payload["recoveryAttempts"] = max(0, min(100, int(recovery_attempts)))
    if isinstance(usage, dict) and usage:
        payload["usage"] = usage
''')
    replace('''                demo_prompt_applied=getattr(session, "is_demo_call", False) is True,
            )
''', '''                demo_prompt_applied=getattr(session, "is_demo_call", False) is True,
                usage=zeytun_leg_usage(session),
            )
''')
    replace("class GeminiLiveSession(RealtimeSession):", '''def zeytun_leg_usage(session):
    """A pharmacy leg's spend for its result. For every other call only whose key its
    conversation ran on, when that was the CRM's token (2026-11-23), else None. Never a raise."""
    try:
        bridge = getattr(session, "pharmacy_bridge", None)
        if getattr(session, "pharmacy_preview", False) is True:
            return bridge.call_usage()
        return bridge.auth_usage() if bridge is not None else None
    except Exception:
        return None


class GeminiLiveSession(RealtimeSession):''')
    # Owner, 2027-01-01: gemini-live-1 for the calls the CRM lists (ZEYTUN_NEW_LIVE_MODEL). Each step below is taken
    # only while _pharmacy_new_model() is true; every other call goes through the lines it always did.
    replace("    def _pharmacy_live_chain(self):\n", '''    def _pharmacy_new_model(self):
        bridge = getattr(self, "pharmacy_bridge", None)
        try:
            return self.pharmacy_preview and bridge is not None and bridge.new_live_model() is True
        except Exception:
            return False

    def _pharmacy_fall_back(self, reason):
        """The new model failed this call: the older one holds it to the end."""
        self.pharmacy_bridge.fall_back()
        with self.state_lock:
            # The new model's own handle: the older one would refuse it.
            self.resumption_handle = None
            self.resumption_currently_available = False
        latency("zeytun_live_model", self.call_id, status="fallback", reason=str(reason))

    def _pharmacy_expect_provider(self, opened):
        """After a caller's phrase the model says something within a moment, if only an empty turnComplete."""
        if not self._pharmacy_new_model():
            return
        with self.state_lock:
            expected = self.pharmacy_expect = None if opened else (self.ws, time.monotonic())
        if expected is None:
            return
        timer = threading.Timer(3.5, self._pharmacy_stalled, args=(expected,))
        timer.daemon = True
        timer.start()

    def _pharmacy_heard_provider(self, event):
        if event.get(ZeytunSpeechRelay.MARK):
            return
        self.pharmacy_provider_at = time.monotonic()
        said = event.get("serverContent") or {}
        if event.get("toolCall") or said.get("inputTranscription") or said.get("outputTranscription"):
            self.pharmacy_unanswered = 0

    def _pharmacy_stalled(self, expected):
        with self.state_lock:
            if (self.pharmacy_expect is not expected or self.closed or self.hangup_started or self.reconnecting
                    or self.ws is not expected[0] or self.pharmacy_provider_at > expected[1]):
                return
            self.pharmacy_expect = None
            self.pharmacy_unanswered += 1
            unanswered, epoch = self.pharmacy_unanswered, self.gemini_ws_epoch
        loud = getattr(self.pharmacy_bridge, "last_phrase_rms", 0)
        if unanswered < 2:
            # The model passes over a click or a noise and says nothing at all about it: only a loud phrase is asked again.
            latency("zeytun_stall", self.call_id, status="asked" if loud >= 600 else "passed", rms=loud)
            if loud >= 600:
                self._send_pharmacy_result(expected[0], epoch, {"clientContent": {"turns": [{"role": "user", "parts": [{"text":
                    "Station note, never read it aloud: the caller said something you did not catch. In a few "
                    "Azerbaijani words ask them to say it again."}]}], "turnComplete": True}})
            return
        latency("zeytun_stall", self.call_id, status="rebuild")
        try:
            self._fresh_recover_gemini("ProviderStalled", expected[0])
        except Exception as error:
            latency("zeytun_stall", self.call_id, status="failed", error_type=type(error).__name__)

    def _pharmacy_live_chain(self):
''')
    replace("        self.pharmacy_resumes = []\n", "        self.pharmacy_resumes = []\n        self.pharmacy_expect = None\n"
            "        self.pharmacy_provider_at = 0.0\n        self.pharmacy_unanswered = 0\n")
    replace('            "model": "models/" + GEMINI_LIVE_MODEL,\n            "generationConfig": {\n',
            '            "model": "models/" + (ZEYTUN_NEW_LIVE_MODEL if self._pharmacy_new_model() else GEMINI_LIVE_MODEL),\n            "generationConfig": {\n')
    # A dropped session of the new model goes to the older one at once: its handle is not resumed.
    replace("        if self._pharmacy_live_chain_refused(error_type):\n", "        if self._pharmacy_new_model() or self._pharmacy_live_chain_refused(error_type):\n")
    # Its language is named once, in the rules: a note before every phrase kept it silent.
    replace('{"text": self.instruction + getattr(self, "pharmacy_swap_context", "")}',
            '{"text": self.instruction + getattr(self, "pharmacy_swap_context", "") + (\n'
            '                "\\nRESPOND IN AZERBAIJANI. YOU MUST RESPOND UNMISTAKABLY IN AZERBAIJANI unless the caller asks for another language."\n'
            '                if self._pharmacy_new_model() else "")}')
    replace("                ws.send_json(lean_note or self._language_turn_event())\n",
            "                if not self._pharmacy_new_model():\n                    ws.send_json(lean_note or self._language_turn_event())\n")
    replace("            self.pharmacy_bridge.utterance_edge(activity_open, payload)\n",
            "            self.pharmacy_bridge.utterance_edge(activity_open, payload)\n            self._pharmacy_expect_provider(activity_open)\n")
    replace("                return\n            post_hangup = self.hangup_started\n        if post_hangup:\n",
            "                return\n            self._pharmacy_heard_provider(event)\n            post_hangup = self.hangup_started\n        if post_hangup:\n")
    replace("        self._announce_recovery()\n        connect_setup_budget = max(\n",
            "        self._announce_recovery()\n        if self._pharmacy_new_model():\n            self._pharmacy_fall_back(error_type)\n"
            "        connect_setup_budget = max(\n")
    # The outage may be on as the call starts: three seconds for the new model's session, then the older one's.
    replace('''            ws = self._pharmacy_take_early(early) or self._open_gemini_websocket()
            try:
                self._await_setup(ws)
            except Exception:
''', '''            ws = self._pharmacy_take_early(early) or self._open_gemini_websocket()
            try:
                if self._pharmacy_new_model():
                    self._await_setup(ws, timeout_seconds=3.0)
                    latency("zeytun_live_model", self.call_id, status="open", model=ZEYTUN_NEW_LIVE_MODEL)
                else:
                    self._await_setup(ws)
            except Exception as setup_error:
                new_model = self._pharmacy_new_model()
                if new_model:
                    self._pharmacy_fall_back(type(setup_error).__name__)
''')
    replace('''                if not (self._pharmacy_live_chain_refused("setup") or self._pharmacy_live_token_refused()):
''', '''                if not (new_model or self._pharmacy_live_chain_refused("setup") or self._pharmacy_live_token_refused()):
''')
    ast.parse(text)
    return text.encode("utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    result = build(Path(args.source).read_bytes(), Path(__file__).with_name("fanum-zeytun-inbound.py").read_text())
    # Refuse to overwrite an existing artifact or the source.
    with os.fdopen(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as output:
        output.write(result)
    print("source_sha256=" + EXPECTED_SOURCE)
    print("artifact_sha256=" + hashlib.sha256(result).hexdigest())


if __name__ == "__main__":
    main()
