// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const gemini = vi.hoisted(() => ({
  callbacks: null as null | {
    onmessage: (message: unknown) => void
    onerror: () => void
    onclose: () => void
  },
  constructorArgs: [] as unknown[],
  connectArgs: [] as unknown[],
  connectBarrier: null as Promise<void> | null,
  session: {
    sendRealtimeInput: vi.fn(),
    sendToolResponse: vi.fn(),
    close: vi.fn(),
  },
}))

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    live = {
      connect: vi.fn(async (input: { callbacks: typeof gemini.callbacks }) => {
        gemini.connectArgs.push(input)
        gemini.callbacks = input.callbacks
        if (gemini.connectBarrier) await gemini.connectBarrier
        return gemini.session
      }),
    }
    constructor(input: unknown) { gemini.constructorArgs.push(input) }
  },
  // The console now imports the audio policy, which names these enums. They
  // are string enums, so the real values are the strings themselves.
  ActivityHandling: {
    START_OF_ACTIVITY_INTERRUPTS: "START_OF_ACTIVITY_INTERRUPTS",
    NO_INTERRUPTION: "NO_INTERRUPTION",
  },
  StartSensitivity: { START_SENSITIVITY_LOW: "START_SENSITIVITY_LOW" },
  EndSensitivity: { END_SENSITIVITY_LOW: "END_SENSITIVITY_LOW" },
  TurnCoverage: { TURN_INCLUDES_ONLY_ACTIVITY: "TURN_INCLUDES_ONLY_ACTIVITY" },
}))

vi.mock("next/navigation", () => ({
  usePathname: () => "/leads",
  useRouter: () => ({ push: vi.fn() }),
}))

const labels: Record<string, string> = {
  idle: "Ready",
  listening: "Listening",
  hearing: "I can hear you…",
  processing: "Preparing an answer…",
  speaking: "Speaking",
  connecting: "Connecting…",
  start: "Start talking",
  stop: "Stop",
  startFailed: "Start failed",
  connectionLost: "Connection stopped. Click to start again.",
  noResponse: "Response timeout. Click to start again.",
  micDenied: "Mic blocked",
  micSilent: "No sound is reaching us",
  crmUnreachable: "Lost the link to CRM data",
  budgetExhausted: "No budget",
  transcriptionUnavailable: "Caption unavailable",
  idleStopped: "Stopped after a minute of silence",
  sessionLimit: "The conversation reached its time limit",
}

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => Object.assign(
    (key: string, values?: { text?: string }) => key === "heard"
      ? `Heard: ${values?.text ?? ""}`
      : labels[key] ?? key,
    { has: () => false },
  ),
  // The console now also renders the receipt surface, which formats dates.
  useFormatter: () => ({ dateTime: (value: Date) => value.toISOString() }),
}))

import { VoiceConsole } from "@/components/ai/voice-console"

class FakeTrack {
  stop = vi.fn()
  getSettings() {
    return {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 48_000,
      channelCount: 1,
    }
  }
  getCapabilities() {
    return {
      echoCancellation: [true, false],
      noiseSuppression: [true, false],
      autoGainControl: [true, false],
    }
  }
}

class FakeStream {
  track = new FakeTrack()
  getTracks() { return [this.track] }
  getAudioTracks() { return [this.track] }
}

class FakePort {
  onmessage: ((event: MessageEvent) => void) | null = null
  sent: Array<{ message: unknown; transfer?: Transferable[] }> = []
  postMessage(message: unknown, transfer?: Transferable[]) { this.sent.push({ message, transfer }) }
  emit(data: unknown) { this.onmessage?.(new MessageEvent("message", { data })) }
}

class FakeWorkletNode {
  static nodes = new Map<string, FakeWorkletNode>()
  port = new FakePort()
  options: AudioWorkletNodeOptions | undefined
  constructor(_context: AudioContext, name: string, options?: AudioWorkletNodeOptions) {
    this.options = options
    FakeWorkletNode.nodes.set(name, this)
  }
  connect() { return this }
  disconnect() {}
}

class FakeAnalyser {
  fftSize = 512
  frequencyBinCount = 256
  getByteTimeDomainData(buffer: Uint8Array) { buffer.fill(140) }
}

class FakeAudioContext {
  state: AudioContextState = "running"
  destination = {}
  audioWorklet = { addModule: vi.fn(async () => {}) }
  createMediaStreamSource() { return { connect: () => {}, disconnect: () => {} } }
  createGain() { return { gain: { value: 1 }, connect: () => {} } }
  createAnalyser() { return new FakeAnalyser() }
  resume() { return Promise.resolve() }
  close() { return Promise.resolve() }
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } })
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe("VoiceConsole Gemini Live lifecycle", () => {
  let container: HTMLDivElement
  let root: Root
  let stream: FakeStream
  let toolReadBarrier: Promise<Response> | null
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    // Приветствие — раз в день в браузере; каждый тест — новый день.
    try { window.localStorage.removeItem("ld.voice.greetedOn") } catch { /* ignore */ }
    vi.useFakeTimers()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    stream = new FakeStream()
    toolReadBarrier = null
    gemini.callbacks = null
    gemini.constructorArgs.length = 0
    gemini.connectArgs.length = 0
    gemini.connectBarrier = null
    gemini.session.sendRealtimeInput.mockReset()
    gemini.session.sendToolResponse.mockReset()
    gemini.session.close.mockReset()
    FakeWorkletNode.nodes.clear()
    vi.stubGlobal("AudioContext", FakeAudioContext)
    vi.stubGlobal("AudioWorkletNode", FakeWorkletNode)
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    })
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: vi.fn(() => true) })
    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith("/api/v1/ai/voice/session")) {
        return json({ data: {
          voiceSessionId: "voice-session-1",
          maxSessionSeconds: 3_600,
          heartbeatIntervalSeconds: 15,
          remainingSeconds: 7_200,
          firstName: "Rashad",
          allowedSections: ["leads"],
        } })
      }
      if (url.endsWith("/session/token")) {
        return json({ data: {
          token: "ephemeral-only",
          expiresAt: "2026-08-14T11:02:00.000Z",
          model: "gemini-3.8-live",
          apiVersion: "v1beta",
          connectionId: "17de9868-8f83-4baf-85dc-5e6ac5eb3622",
        } })
      }
      if (url.endsWith("/session/end")) return json({ data: { billedSeconds: 1 } })
      if (url.endsWith("/session/heartbeat")) return json({ ok: true })
      if (url.endsWith("/voice/read")) return toolReadBarrier ?? json({ data: { total: 7 } })
      if (url.endsWith("/voice/trace")) return new Response(null, { status: 204 })
      return json({ data: {} })
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  async function start() {
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
      await flush()
    })
    expect(gemini.callbacks).not.toBeNull()
  }

  it("does not load the Gemini runtime until voice is started", async () => {
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: false }))
      await flush()
    })
    expect(gemini.constructorArgs).toHaveLength(0)
    expect(gemini.connectArgs).toHaveLength(0)
  })

  it("does not wire microphone capture until Gemini setup connects", async () => {
    let release!: () => void
    gemini.connectBarrier = new Promise<void>((resolve) => { release = resolve })
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(1)
    expect(FakeWorkletNode.nodes.size).toBe(0)
    await act(async () => {
      release()
      gemini.connectBarrier = null
      await flush()
    })
    expect(FakeWorkletNode.nodes.has("gemini-live-capture")).toBe(true)
  })

  it("fails the start promptly when Gemini closes before setupComplete", async () => {
    gemini.connectBarrier = new Promise<void>(() => {})
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
      await flush()
    })
    expect(gemini.callbacks).not.toBeNull()
    await act(async () => {
      gemini.callbacks!.onclose()
      await flush()
    })
    expect(container.textContent).toContain("Start failed")
    expect(FakeWorkletNode.nodes.size).toBe(0)
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))).toBe(true)
  })

  it("fails the start promptly when Gemini errors before setupComplete", async () => {
    gemini.connectBarrier = new Promise<void>(() => {})
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
      await flush()
    })
    await act(async () => {
      gemini.callbacks!.onerror()
      await flush()
    })
    expect(container.textContent).toContain("Start failed")
    expect(FakeWorkletNode.nodes.size).toBe(0)
  })

  it("times out a hung setup and closes a session that resolves late", async () => {
    let release!: () => void
    gemini.connectBarrier = new Promise<void>((resolve) => { release = resolve })
    await act(async () => {
      root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
      await flush()
    })
    await act(async () => {
      vi.advanceTimersByTime(15_000)
      await flush()
    })
    expect(container.textContent).toContain("Start failed")
    await act(async () => {
      release()
      gemini.connectBarrier = null
      await flush()
    })
    expect(gemini.session.close).toHaveBeenCalled()
  })

  it("uses only the server-issued ephemeral token and never calls the legacy connect endpoint", async () => {
    await start()
    expect(gemini.constructorArgs).toEqual([{ apiKey: "ephemeral-only", httpOptions: { apiVersion: "v1beta" } }])
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/token"))).toBe(true)
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/connect"))).toBe(false)
    expect(gemini.session.sendRealtimeInput).toHaveBeenCalledWith({
      text: "Greet the user briefly in en and address them as Rashad.",
    })
    expect(gemini.connectArgs[0]).toEqual(expect.objectContaining({
      config: { sessionResumption: {} },
    }))
    expect(container.textContent).toContain("Preparing an answer")
  })

  // The room is chosen before the token is minted, because the barge-in policy
  // is sealed into that token: the browser cannot loosen it mid-session.
  it("asks the server to mint the token for the room the user picked", async () => {
    try { window.localStorage.setItem("leaddrive:voice-audio-mode", "noisy") } catch { /* ignore */ }
    await start()
    const mint = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/session/token"))
    expect(JSON.parse(String((mint?.[1] as RequestInit).body))).toEqual({
      voiceSessionId: "voice-session-1",
      audioMode: "noisy",
    })
    try { window.localStorage.removeItem("leaddrive:voice-audio-mode") } catch { /* ignore */ }
  })

  it("defaults to the desk policy when nothing was chosen on this device", async () => {
    await start()
    const mint = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/session/token"))
    expect(JSON.parse(String((mint?.[1] as RequestInit).body))).toMatchObject({ audioMode: "auto" })
  })

  it("reports requested and applied microphone processing without device data", async () => {
    await start()
    const settingsTrace = fetchMock.mock.calls.map(([input, init]) => ({
      url: String(input),
      body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null,
    })).find(({ url, body }) => url.endsWith("/voice/trace") && body?.tool === "voice_audio_settings")

    expect(settingsTrace?.body).toEqual(expect.objectContaining({
      args: { keys: [] },
      outcome: "req_on.ec_1_y.ns_1_y.ag_1_y.sr_48000.ch_1",
    }))
    expect(JSON.stringify(settingsTrace)).not.toContain("deviceId")
  })

  it("streams 16 kHz microphone PCM directly into Gemini Live", async () => {
    await start()
    const capture = FakeWorkletNode.nodes.get("gemini-live-capture")!
    expect(capture.options?.processorOptions).toEqual({ targetSampleRate: 16_000 })
    act(() => capture.port.emit({ type: "audio", samples: new Float32Array([0, 0.5, -0.5]) }))
    expect(gemini.session.sendRealtimeInput).toHaveBeenCalledWith({
      audio: expect.objectContaining({ mimeType: "audio/pcm;rate=16000" }),
    })
  })

  it("plays every bundled audio part and immediately flushes playback on barge-in", async () => {
    await start()
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    expect(playback.options?.processorOptions).toEqual({
      sourceSampleRate: 24_000,
      maxBufferedSeconds: 30,
      generation: 1,
    })
    act(() => gemini.callbacks!.onmessage({
      serverContent: {
        modelTurn: { parts: [
          { inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } },
          { inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } },
        ] },
      },
    }))
    expect(playback.port.sent.filter(({ message }) => (message as { type?: string }).type === "audio")).toHaveLength(2)
    expect(container.textContent).toContain("Speaking")

    act(() => gemini.callbacks!.onmessage({ serverContent: { interrupted: true } }))
    expect(playback.port.sent.at(-1)?.message).toEqual({ type: "interrupt", generation: 1 })
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith("/voice/trace")
      && JSON.parse(String(init?.body)).outcome === "provider_interrupted",
    )).toBe(true)
  })

  // Голос линии (владелец 2026-11-09: «точь-в-точь, какой на звонке»):
  // ответ модели звучит озвучкой сервера, собственный звук модели — нет.
  describe("with the phone line's voice", () => {
    function relayedSession() {
      const base = fetchMock.getMockImplementation()!
      const spoken: string[] = []
      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (url.endsWith("/api/v1/ai/voice/session")) {
          return json({ data: {
            voiceSessionId: "voice-session-1",
            maxSessionSeconds: 3_600,
            heartbeatIntervalSeconds: 15,
            remainingSeconds: 7_200,
            firstName: "Rashad",
            allowedSections: ["leads"],
            speechRelay: true,
          } })
        }
        if (url.endsWith("/api/v1/ai/voice/speech")) {
          spoken.push(JSON.parse(String(init?.body)).text)
          return new Response(new Uint8Array([0, 0x40, 0, 0x40]), { status: 200 })
        }
        return base(input, init)
      })
      return spoken
    }

    const AUDIO = { inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }
    const audioSent = (port: FakePort) => port.sent.filter(({ message }) => (message as { type?: string }).type === "audio")

    it("speaks the model's answer in the line's voice, not the model's own", async () => {
      const spoken = relayedSession()
      await start()
      const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
      const before = audioSent(playback.port).length
      act(() => gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [AUDIO] }, outputTranscription: { text: "Bu gün üç sövdələşmə var. " } },
      }))
      // The model's own sound is held back, not played.
      expect(audioSent(playback.port)).toHaveLength(before)
      await act(async () => { await flush() })
      expect(spoken).toEqual(["Bu gün üç sövdələşmə var."])
      const relayed = audioSent(playback.port).slice(before)
      expect(relayed).toHaveLength(1)
      expect([...(relayed[0].message as { samples: Float32Array }).samples]).toEqual([0.5, 0.5])
      expect(container.textContent).toContain("Speaking")
    })

    it("plays the model's own voice for the turn when the line's voice fails", async () => {
      const base = fetchMock.getMockImplementation()!
      relayedSession()
      const relayedImpl = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input, init) => (String(input).endsWith("/api/v1/ai/voice/speech")
        ? new Response("{}", { status: 502 })
        : relayedImpl(input, init)))
      void base
      await start()
      const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
      const before = audioSent(playback.port).length
      act(() => gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [AUDIO, AUDIO] }, outputTranscription: { text: "Salam. " } },
      }))
      await act(async () => { await flush() })
      // Nothing was heard in the line's voice, so the turn plays from its start.
      expect(audioSent(playback.port).length - before).toBe(2)
      act(() => gemini.callbacks!.onmessage({ serverContent: { modelTurn: { parts: [AUDIO] } } }))
      expect(audioSent(playback.port).length - before).toBe(3)
    })
  })

  it("keeps queued playback when local loudness has not been confirmed as speech", async () => {
    await start()
    const capture = FakeWorkletNode.nodes.get("gemini-live-capture")!
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    act(() => gemini.callbacks!.onmessage({
      serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }] } },
    }))
    const interruptsBefore = playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    ).length

    act(() => capture.port.emit({ type: "signal_activity", active: true }))

    expect(playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    )).toHaveLength(interruptsBefore)
    expect(container.textContent).toContain("Speaking")
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith("/voice/trace")
      && JSON.parse(String(init?.body)).outcome === "local_signal_started",
    )).toBe(true)
  })

  it("moves turn state only after provider-confirmed speech", async () => {
    await start()
    act(() => gemini.callbacks!.onmessage({
      serverContent: { inputTranscription: { text: "hello", finished: false } },
    }))
    expect(container.textContent).toContain("I can hear you")

    act(() => gemini.callbacks!.onmessage({
      serverContent: { inputTranscription: { text: "", finished: true } },
    }))
    expect(container.textContent).toContain("Preparing an answer")
  })

  it("fails closed once without enqueueing malformed provider audio", async () => {
    await start()
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    await act(async () => {
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{
          inlineData: { data: "AA==", mimeType: "audio/pcm;rate=24000" },
        }] } },
      })
      await flush()
    })
    expect(playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "audio",
    )).toHaveLength(0)
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/session/end"))).toHaveLength(1)
    expect(container.textContent).toContain("Connection stopped")
  })

  it("keeps the conversation alive when playback drops a tail", async () => {
    // The buffer now grows with the answer, so an overflow no longer means "a
    // long reply" — it means ten minutes of speech never drained. Losing the
    // tail of one answer is not a reason to hang up on the user, and hanging up
    // is exactly what cut a detailed analytics answer off mid-sentence.
    await start()
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    await act(async () => {
      playback.port.emit({ type: "overflow", generation: 1 })
      await flush()
    })
    expect(container.textContent).not.toContain("Connection stopped")
    expect(stream.track.stop).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))).toBe(false)
  })

  // The owner's report: "when it moves to another section the microphone
  // switches off". Moving to a section is when the assistant reads a page it
  // has not seen, and every non-2xx used to count as a lost connection — two
  // of them ended the conversation as "lost the link to CRM data".
  describe("a refused read is not a lost connection", () => {
    async function readWith(status: number, body: unknown, id: string) {
      fetchMock.mockImplementationOnce(async () => json(body, status))
      await act(async () => {
        gemini.callbacks!.onmessage({
          toolCall: { functionCalls: [{ id, name: "get_leads_summary", args: {} }] },
        })
        await flush()
      })
    }

    function outputFor(id: string): string {
      const call = gemini.session.sendToolResponse.mock.calls
        .map(([arg]) => arg as { functionResponses: Array<{ id: string; response: { output: unknown } }> })
        .flatMap((arg) => arg.functionResponses)
        .find((response) => response.id === id)
      return JSON.stringify(call?.response.output ?? null)
    }

    it("keeps talking after several refused reads", async () => {
      await start()
      await readWith(400, { error: "Unknown filter" }, "bad-1")
      await readWith(400, { error: "Unknown filter" }, "bad-2")
      await readWith(403, { error: "Forbidden" }, "bad-3")

      // Past two heartbeats: the old failure streak would have stopped here.
      await act(async () => {
        vi.advanceTimersByTime(40_000)
        await flush()
      })

      expect(container.textContent).not.toContain("Lost the link to CRM data")
      expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))).toBe(false)
    })

    it("hands the refusal back to the model, so it can correct itself", async () => {
      await start()
      await readWith(400, { error: "Unknown filter" }, "bad-arg")
      const output = outputFor("bad-arg")
      expect(output).toContain("REFUSED (400)")
      expect(output).toContain("Unknown filter")
      expect(output).toContain("The CRM is reachable")
    })

    // The server's tool-call ceiling answers 409. That is the conversation's
    // budget being spent, and the user should hear so — not a dropped line.
    it("turns the server's tool ceiling into a spoken limit, not a hang-up", async () => {
      await start()
      await readWith(409, { error: "Session is not active or has reached its tool-call limit" }, "limit")
      expect(outputFor("limit")).toContain("TOOL_BUDGET_SESSION")
      expect(container.textContent).not.toContain("Lost the link to CRM data")
    })

    // The guard still has a job: a server that is actually failing.
    it("still stops when the CRM itself is failing", async () => {
      await start()
      await readWith(502, { error: "Bad gateway" }, "down-1")
      await readWith(503, { error: "Unavailable" }, "down-2")
      await act(async () => {
        vi.advanceTimersByTime(40_000)
        await flush()
      })
      expect(container.textContent).toContain("Lost the link to CRM data")
    })
  })

  it("returns browser navigation tool results through Gemini's function-response channel", async () => {
    await start()
    await act(async () => {
      gemini.callbacks!.onmessage({
        toolCall: { functionCalls: [{ id: "call-1", name: "get_current_screen", args: {} }] },
      })
      await flush()
    })
    expect(gemini.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [expect.objectContaining({
        id: "call-1",
        name: "get_current_screen",
        response: { output: expect.objectContaining({ section: "leads" }) },
      })],
    })
  })

  it("does not send a tool response cancelled while the tool is running", async () => {
    await start()
    await act(async () => {
      gemini.callbacks!.onmessage({
        toolCall: { functionCalls: [{ id: "cancel-me", name: "get_current_screen", args: {} }] },
      })
      gemini.callbacks!.onmessage({ toolCallCancellation: { ids: ["cancel-me"] } })
      await flush()
    })
    expect(gemini.session.sendToolResponse).not.toHaveBeenCalled()
  })

  it("settles and exposes retry state when the Gemini socket closes unexpectedly", async () => {
    await start()
    await act(async () => {
      gemini.callbacks!.onclose()
      await flush()
    })
    expect(container.textContent).toContain("Connection stopped")
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))).toBe(true)
    expect(stream.track.stop).toHaveBeenCalled()
  })

  it("resumes with the latest handle when Gemini sends GoAway", async () => {
    await start()
    act(() => gemini.callbacks!.onmessage({
      sessionResumptionUpdate: { resumable: true, newHandle: "resume-once" },
    }))
    await act(async () => {
      gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } })
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(2)
    expect(gemini.connectArgs[1]).toEqual(expect.objectContaining({
      config: { sessionResumption: { handle: "resume-once" } },
    }))
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))).toBe(false)
  })

  it("preserves already queued provider audio across a planned GoAway", async () => {
    await start()
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    act(() => {
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }] } },
      })
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "resume-audio" },
      })
    })
    const interruptsBefore = playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    ).length

    await act(async () => {
      gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } })
      await flush()
    })

    expect(playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    )).toHaveLength(interruptsBefore)
    expect(container.textContent).toContain("Speaking")
  })

  it("preserves already queued provider audio across an emergency socket error", async () => {
    await start()
    const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
    act(() => {
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }] } },
      })
      gemini.callbacks!.onmessage({ serverContent: { generationComplete: true } })
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "resume-error" },
      })
    })
    const interruptsBefore = playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    ).length

    await act(async () => {
      gemini.callbacks!.onerror()
      await flush()
    })

    expect(gemini.connectArgs).toHaveLength(2)
    expect(playback.port.sent.filter(
      ({ message }) => (message as { type?: string }).type === "interrupt",
    )).toHaveLength(interruptsBefore)
    expect(container.textContent).toContain("Speaking")
  })

  it("never resumes an emergency close with a checkpoint older than model generation", async () => {
    await start()
    act(() => {
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "stale-before-audio" },
      })
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{
          inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" },
        }] } },
      })
    })
    await act(async () => {
      gemini.callbacks!.onclose()
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(1)
    expect(container.textContent).toContain("Connection stopped")
  })

  it("allows emergency reconnect only after a fresh post-generation checkpoint", async () => {
    await start()
    act(() => {
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "stale-before-audio" },
      })
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{
          inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" },
        }] } },
      })
      gemini.callbacks!.onmessage({ serverContent: { generationComplete: true } })
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "fresh-after-audio" },
      })
    })
    await act(async () => {
      gemini.callbacks!.onclose()
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(2)
    expect(gemini.connectArgs[1]).toEqual(expect.objectContaining({
      config: { sessionResumption: { handle: "fresh-after-audio" } },
    }))
  })

  it("defers planned GoAway until an in-flight CRM tool response is sent once", async () => {
    await start()
    let releaseRead!: (response: Response) => void
    toolReadBarrier = new Promise<Response>((resolve) => { releaseRead = resolve })
    act(() => {
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "resume-tool" },
      })
      gemini.callbacks!.onmessage({ sessionResumptionUpdate: { resumable: false } })
      gemini.callbacks!.onmessage({
        toolCall: { functionCalls: [{ id: "tool-during-goaway", name: "get_leads_summary", args: {} }] },
      })
      gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } })
    })
    expect(gemini.connectArgs).toHaveLength(1)

    await act(async () => {
      releaseRead(json({ data: { total: 7 } }))
      toolReadBarrier = null
      await flush()
    })

    expect(gemini.session.sendToolResponse).toHaveBeenCalledTimes(1)
    expect(gemini.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [expect.objectContaining({ id: "tool-during-goaway" })],
    })
    expect(gemini.connectArgs).toHaveLength(1)
    await act(async () => {
      gemini.callbacks!.onmessage({ serverContent: { generationComplete: true } })
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "resume-tool-fresh" },
      })
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(2)
  })

  it("sends no raw navigation values in the browser trace payload", async () => {
    await start()
    await act(async () => {
      gemini.callbacks!.onmessage({
        toolCall: { functionCalls: [{
          id: "nav-private",
          name: "navigate_to_section",
          args: { section: "leads", filter: "open", query: "customer private query" },
        }] },
      })
      await flush()
    })
    const traceCall = fetchMock.mock.calls.find(([input, init]) => {
      if (!String(input).endsWith("/voice/trace")) return false
      return JSON.parse(String(init?.body)).tool === "navigate_to_section"
    })
    const traceBody = JSON.parse(String(traceCall?.[1]?.body))
    expect(traceBody.args).toEqual({ keys: ["section", "filter"] })
    expect(JSON.stringify(traceBody)).not.toContain("customer private query")
  })

  it("clears a stale handle when Gemini says the session is not resumable", async () => {
    await start()
    act(() => {
      gemini.callbacks!.onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: "stale" } })
      gemini.callbacks!.onmessage({ sessionResumptionUpdate: { resumable: false } })
    })
    await act(async () => {
      gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } })
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(1)
    expect(container.textContent).not.toContain("Connection stopped")
    await act(async () => {
      vi.advanceTimersByTime(4_500)
      await flush()
    })
    expect(container.textContent).toContain("Connection stopped")
  })

  it("waits for a fresh resumable checkpoint after GoAway mid-generation", async () => {
    await start()
    act(() => {
      gemini.callbacks!.onmessage({
        serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }] } },
      })
      gemini.callbacks!.onmessage({ sessionResumptionUpdate: { resumable: false } })
      gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } })
    })
    expect(gemini.connectArgs).toHaveLength(1)

    await act(async () => {
      gemini.callbacks!.onmessage({ serverContent: { generationComplete: true } })
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(1)

    await act(async () => {
      gemini.callbacks!.onmessage({
        sessionResumptionUpdate: { resumable: true, newHandle: "fresh-after-generation" },
      })
      await flush()
    })
    expect(gemini.connectArgs).toHaveLength(2)
    expect(gemini.connectArgs[1]).toEqual(expect.objectContaining({
      config: { sessionResumption: { handle: "fresh-after-generation" } },
    }))
  })

  it("drops speech from a failed socket and asks for only the interrupted sentence again", async () => {
    await start()
    const capture = FakeWorkletNode.nodes.get("gemini-live-capture")!
    act(() => {
      gemini.callbacks!.onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: "resume-speech" } })
      gemini.callbacks!.onmessage({
        serverContent: { inputTranscription: { text: "part", finished: false } },
      })
    })
    let release!: () => void
    gemini.connectBarrier = new Promise<void>((resolve) => { release = resolve })
    act(() => gemini.callbacks!.onmessage({ goAway: { timeLeft: "5s" } }))
    const before = gemini.session.sendRealtimeInput.mock.calls.length
    act(() => capture.port.emit({ type: "audio", samples: new Float32Array([0.5, 0.5]) }))
    expect(gemini.session.sendRealtimeInput.mock.calls).toHaveLength(before)

    await act(async () => {
      release()
      gemini.connectBarrier = null
      await flush()
    })
    act(() => gemini.callbacks!.onmessage({
      serverContent: { inputTranscription: { text: "", finished: true } },
    }))
    expect(gemini.session.sendRealtimeInput).toHaveBeenLastCalledWith({
      text: expect.stringContaining("ask them to repeat only their last sentence"),
    })
  })

  // Gemini 3.8 Live may decide speech was not meant for it and answer with
  // nothing at all. Shapes below are the ones a live session sent on
  // 2026-10-08, including `type` where the SDK's typings say
  // `voiceActivityType`.
  describe("an assistant that chooses not to answer", () => {
    const SPEECH = { serverContent: { inputTranscription: { text: "Мам, я перезвоню вечером", finished: false } } }
    const STOPPED_SPEAKING = { voiceActivity: { type: "ACTIVITY_END", audioOffset: "6.120s" } }
    const AUDIO = { serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }] } } }

    const ended = () => fetchMock.mock.calls.some(([input]) => String(input).endsWith("/session/end"))
    const traced = (outcome: string) => fetchMock.mock.calls.filter(([input, init]) =>
      String(input).endsWith("/voice/trace") && JSON.parse(String(init?.body)).outcome === outcome,
    ).length
    const saidToModel = () => gemini.session.sendRealtimeInput.mock.calls
      .map(([input]) => (input as { text?: string }).text)
      .filter(Boolean)
    const advance = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms)
        await flush()
      })
    }
    /** A session past its greeting: the assistant has spoken and is listening. */
    async function listening() {
      await start()
      act(() => {
        gemini.callbacks!.onmessage(AUDIO)
        gemini.callbacks!.onmessage({ serverContent: { turnComplete: true } })
        FakeWorkletNode.nodes.get("gemini-live-playback")!.port.emit({ type: "drained", generation: 1 })
      })
      expect(container.textContent).toContain("Listening")
    }

    it("goes back to listening instead of calling it a failure", async () => {
      await listening()
      act(() => gemini.callbacks!.onmessage(SPEECH))
      expect(container.textContent).toContain("I can hear you")

      act(() => gemini.callbacks!.onmessage(STOPPED_SPEAKING))
      // The user is done: the orb is thinking, not still hearing them.
      expect(container.textContent).toContain("Preparing an answer")

      await advance(9_900)
      expect(container.textContent).toContain("Preparing an answer")
      await advance(200)
      expect(container.textContent).toContain("Listening")
      expect(traced("assistant_stayed_silent")).toBe(1)

      // Nobody speaks again. That is an idle session, and it ends the way one
      // does - not with the "Response timeout" this used to end in at 90 s.
      await advance(40_000)
      expect(ended()).toBe(false)
      await advance(60_000)
      expect(container.textContent).toContain("Stopped after a minute of silence")
      expect(container.textContent).not.toContain("Response timeout")
    })

    it("says nothing to the model about it", async () => {
      // A nudge would make it answer a sentence said to someone else.
      await listening()
      const before = saidToModel().length
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await advance(45_000)
      expect(saidToModel()).toHaveLength(before)
    })

    it("reads the signal under the name the SDK documents too", async () => {
      await listening()
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage({ voiceActivity: { voiceActivityType: "ACTIVITY_END" } })
      })
      await advance(10_100)
      expect(container.textContent).toContain("Listening")
      expect(traced("assistant_stayed_silent")).toBe(1)
    })

    it("still ends a conversation whose speech never ends and is never answered", async () => {
      // No end-of-speech signal: the old guard is still the only one, and it
      // still fires. This is also what proves the tests above can see a kill.
      await listening()
      act(() => gemini.callbacks!.onmessage(SPEECH))
      await advance(89_000)
      expect(ended()).toBe(false)
      await advance(2_000)
      expect(container.textContent).toContain("Response timeout")
      expect(ended()).toBe(true)
    })

    it("stands down the moment the assistant starts to answer", async () => {
      await listening()
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await advance(4_000)
      act(() => gemini.callbacks!.onmessage(AUDIO))
      expect(container.textContent).toContain("Speaking")
      await advance(20_000)
      expect(container.textContent).toContain("Speaking")
      expect(traced("assistant_stayed_silent")).toBe(0)
    })

    it("does not mistake a tool call in progress for silence", async () => {
      await listening()
      toolReadBarrier = new Promise<Response>(() => {})
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await act(async () => {
        gemini.callbacks!.onmessage({ toolCall: { functionCalls: [{ id: "slow-read", name: "get_leads_summary", args: {} }] } })
        await flush()
      })
      await advance(15_000)
      expect(container.textContent).toContain("Preparing an answer")
      expect(traced("assistant_stayed_silent")).toBe(0)
    })

    it("does not call it silence while a tool the assistant asked for is still running", async () => {
      // The user adds something while the CRM is still answering. The
      // assistant is not ignoring them - it has not got its data yet.
      await listening()
      toolReadBarrier = new Promise<Response>(() => {})
      await act(async () => {
        gemini.callbacks!.onmessage({ toolCall: { functionCalls: [{ id: "slow-read", name: "get_leads_summary", args: {} }] } })
        await flush()
      })
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await advance(15_000)
      expect(traced("assistant_stayed_silent")).toBe(0)
      expect(container.textContent).not.toContain("Listening")
    })

    it("waits for the assistant to finish what it is saying before calling it silence", async () => {
      // Noisy-room mode: speech cannot interrupt, so the user's words arrive
      // while an answer is still playing and are dealt with after it.
      await listening()
      const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
      act(() => {
        gemini.callbacks!.onmessage(AUDIO)
        gemini.callbacks!.onmessage({ serverContent: { turnComplete: true } })
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await advance(25_000)
      expect(container.textContent).toContain("Speaking")
      expect(traced("assistant_stayed_silent")).toBe(0)

      act(() => playback.port.emit({ type: "drained", generation: 1 }))
      await advance(10_100)
      expect(traced("assistant_stayed_silent")).toBe(1)
      expect(container.textContent).toContain("Listening")
    })

    it("starts over when the user speaks again before the wait is out", async () => {
      await listening()
      act(() => {
        gemini.callbacks!.onmessage(SPEECH)
        gemini.callbacks!.onmessage(STOPPED_SPEAKING)
      })
      await advance(8_000)
      act(() => {
        gemini.callbacks!.onmessage({ voiceActivity: { type: "ACTIVITY_START", audioOffset: "14.000s" } })
        gemini.callbacks!.onmessage({ serverContent: { inputTranscription: { text: " Сколько лидов?", finished: false } } })
      })
      // The first wait would have run out here, mid-sentence.
      await advance(4_000)
      expect(traced("assistant_stayed_silent")).toBe(0)
      expect(container.textContent).toContain("I can hear you")
    })

    it("ignores a noise the provider heard but never transcribed", async () => {
      await listening()
      act(() => {
        gemini.callbacks!.onmessage({ voiceActivity: { type: "ACTIVITY_START", audioOffset: "2.000s" } })
        gemini.callbacks!.onmessage({ voiceActivity: { type: "ACTIVITY_END", audioOffset: "2.400s" } })
      })
      await advance(30_000)
      expect(traced("assistant_stayed_silent")).toBe(0)
      expect(container.textContent).toContain("Listening")
    })
  })

  // 2026-12-07, показ клиенту: деплой посреди разговора и ссылка мимо роутера
  // перезагружали страницу, и помощник умирал — «надо заново включать».
  describe("across a page reload", () => {
    const AUDIO = { inlineData: { data: "AAA=", mimeType: "audio/pcm;rate=24000" } }
    const RESUME_KEY = "leaddrive:voice-resume"
    const texts = () => gemini.session.sendRealtimeInput.mock.calls
      .map(([input]) => (input as { text?: string }).text)
      .filter((text): text is string => typeof text === "string")
    const traced = (outcome: string | RegExp) => fetchMock.mock.calls.filter(([input, init]) => {
      if (!String(input).endsWith("/voice/trace")) return false
      const value = JSON.parse(String(init?.body)).outcome as string
      return typeof outcome === "string" ? value === outcome : outcome.test(value)
    })

    beforeEach(() => { window.sessionStorage.clear() })

    it("remembers what was said, though the model never says a phrase is finished", async () => {
      await start()
      act(() => {
        gemini.callbacks!.onmessage({ serverContent: { inputTranscription: { text: "lidləri " } } })
        gemini.callbacks!.onmessage({ serverContent: { inputTranscription: { text: "göstər" } } })
        gemini.callbacks!.onmessage({ serverContent: { outputTranscription: { text: "3 lid var." } } })
        gemini.callbacks!.onmessage({ serverContent: { turnComplete: true } })
        gemini.callbacks!.onmessage({ serverContent: { inputTranscription: { text: "birincini aç" } } })
      })

      act(() => { window.dispatchEvent(new Event("pagehide")) })

      const record = JSON.parse(window.sessionStorage.getItem(RESUME_KEY)!)
      expect(record.lines).toEqual([
        { who: "user", text: "lidləri göstər" },
        { who: "assistant", text: "3 lid var." },
        { who: "user", text: "birincini aç" },
      ])
      expect(record.audioMode).toBe("auto")
      const beacon = vi.mocked(navigator.sendBeacon).mock.calls.at(-1)!
      expect(JSON.parse(await (beacon[1] as Blob).text()).reason).toBe("page_unload")
    })

    it("does not offer to continue after the person stopped the conversation", async () => {
      await start()
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=voice-assistant-launcher]")!.click()
        await flush()
      })
      act(() => { window.dispatchEvent(new Event("pagehide")) })
      expect(window.sessionStorage.getItem(RESUME_KEY)).toBeNull()
    })

    it("comes back by itself and tells the model what was said instead of greeting", async () => {
      window.sessionStorage.setItem(RESUME_KEY, JSON.stringify({
        savedAt: Date.now(),
        lines: [{ who: "user", text: "lidləri göstər" }, { who: "assistant", text: "3 lid var." }],
        audioMode: "noisy",
      }))
      await start()

      const sent = texts()
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain("page in the user's browser reloaded")
      expect(sent[0]).toContain("User: lidləri göstər\nAssistant: 3 lid var.")
      expect(sent[0]).not.toContain("Greet the user")
      expect(container.textContent).toContain("resumedAfterReload")
      // The mode the conversation had is the mode it goes on with.
      expect(container.querySelector("[data-testid=voice-orb-audio-mode]")?.getAttribute("data-mode")).toBe("noisy")
      // Once: the next page load starts a fresh conversation.
      expect(window.sessionStorage.getItem(RESUME_KEY)).toBeNull()
    })

    it("waits for a tap when the browser will not play sound without one", async () => {
      class SuspendedAudioContext extends FakeAudioContext {
        state: AudioContextState = "suspended"
      }
      vi.stubGlobal("AudioContext", SuspendedAudioContext)
      window.sessionStorage.setItem(RESUME_KEY, JSON.stringify({ savedAt: Date.now(), lines: [], audioMode: "auto" }))
      await act(async () => {
        root.render(createElement(VoiceConsole, { variant: "orb", autoStart: true }))
        await flush()
      })
      expect(gemini.connectArgs).toHaveLength(0)
      expect(container.textContent).toContain("resumeTap")

      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=voice-assistant-launcher]")!.click()
        await flush()
      })
      expect(gemini.connectArgs).toHaveLength(1)
      expect(texts()[0]).toContain("page in the user's browser reloaded")
    })

    it("lets the person stop an answer with a worded button, and plays the next one", async () => {
      await start()
      const playback = FakeWorkletNode.nodes.get("gemini-live-playback")!
      const audio = () => playback.port.sent.filter(({ message }) => (message as { type?: string }).type === "audio").length
      act(() => gemini.callbacks!.onmessage({ serverContent: { modelTurn: { parts: [AUDIO] } } }))
      expect(audio()).toBe(1)

      act(() => container.querySelector<HTMLButtonElement>("[data-testid=voice-silence-assistant]")!.click())
      expect(playback.port.sent.at(-1)?.message).toEqual({ type: "interrupt", generation: 1 })
      expect(traced("user_silenced")).toHaveLength(1)

      // The rest of the silenced answer stays silent…
      act(() => gemini.callbacks!.onmessage({ serverContent: { modelTurn: { parts: [AUDIO] } } }))
      expect(audio()).toBe(1)
      // …and the next answer is heard.
      act(() => gemini.callbacks!.onmessage({ serverContent: { turnComplete: true } }))
      act(() => gemini.callbacks!.onmessage({ serverContent: { modelTurn: { parts: [AUDIO] } } }))
      expect(audio()).toBe(2)
    })

    it("measures the wait from the end of the person's phrase to the first sound", async () => {
      await start()
      act(() => gemini.callbacks!.onmessage({ voiceActivity: { type: "ACTIVITY_END" } }))
      act(() => { vi.advanceTimersByTime(1_240) })
      act(() => gemini.callbacks!.onmessage({ serverContent: { modelTurn: { parts: [AUDIO] } } }))
      expect(traced(/^first_audio_ms_/).map(([, init]) => JSON.parse(String(init?.body)).outcome)).toEqual(["first_audio_ms_1200"])
    })
  })
})
