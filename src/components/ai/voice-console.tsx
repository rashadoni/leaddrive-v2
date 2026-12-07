"use client"

import { SpeechRelay } from "@/lib/ai/voice/speech-relay"
import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { FunctionCall, FunctionResponse, LiveServerMessage, Session as GeminiLiveSession } from "@google/genai"
import { addLiveUsage, EMPTY_LIVE_USAGE, type LiveUsageTotals } from "@/lib/ai/voice/live-usage"
import { usePathname, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Mic } from "lucide-react"
import { Button } from "@/components/ui/button"
import { VoiceInlineStatus } from "@/components/ai/voice-inline-status"
import {
  VoiceReceiptSurface,
  VOICE_RECEIPT_CHANGED_EVENT,
} from "@/components/ai/voice-receipt-surface"
import { isVoiceProposeToolName, type VoiceProposeToolName } from "@/lib/ai/voice/propose-tools"
import {
  createVoiceToolBudget,
  voiceToolBudgetMessage,
  VOICE_TOOL_BUDGET,
  type VoiceToolBudget,
} from "@/lib/ai/voice/tool-budget"
import { VOICE_TOOL_NAMES, type VoiceToolName } from "@/lib/ai/voice/read-tools"
import {
  createConfirmationGate,
  VOICE_RECEIPT_COMMAND_EVENT,
  VOICE_RECEIPT_OUTCOME_EVENT,
  VOICE_RECEIPT_STATE_EVENT,
  VOICE_RECORD_CHANGED_EVENT,
  VOICE_DRAFT_SHOWN,
  VOICE_DRAFT_SHOWN_BUTTON_ONLY,
  voiceProposalNeedsButton,
  voiceDraftUnchangedNote,
  voiceOutcomeMessage,
  type ConfirmationGate,
  type VoiceReceiptCommandDetail,
  type VoiceReceiptOutcomeDetail,
  type VoiceReceiptStateDetail,
  type VoiceRecordChangedDetail,
} from "@/lib/ai/voice/voice-confirmation"
import { voiceResultHref } from "@/lib/ai/voice/receipt-commit"
import {
  diagnoseMicrophoneFailure,
  microphoneMessageKey,
  readMicrophoneEnvironment,
  type MicrophoneProblem,
} from "@/lib/ai/voice/microphone-diagnosis"
import {
  microphoneProcessingTrace,
  readMicrophoneProcessingSnapshot,
} from "@/lib/ai/voice/microphone-processing"
import {
  DEFAULT_VOICE_AUDIO_MODE,
  isVoiceAudioMode,
  type VoiceAudioMode,
} from "@/lib/ai/voice/audio-policy"
import {
  audioCanStartWithoutGesture,
  clearConsoleResume,
  continuationInstruction,
  rememberLine,
  withPendingTurn,
  saveConsoleResume,
  takeConsoleResume,
  type ConsoleResumeLine,
} from "@/lib/ai/voice/console-resume"
import {
  isVoiceSection,
  voiceSectionFromLocation,
  voiceSectionNavItem,
  voiceSectionPathFiltered,
  VOICE_SECTIONS,
  VOICE_SECTION_KEYS,
} from "@/lib/ai/voice/sections"
import { SECTION_FILTERS } from "@/lib/ai/voice/section-registry"
import { recordFromPath, recordRoute } from "@/lib/ai/voice/record-types"
import { buildSectionInfo } from "@/lib/ai/voice/section-info"
import {
  base64Pcm16ToFloat32,
  geminiAudioParts,
  geminiFunctionCalls,
  geminiFunctionResponse,
  geminiInputTranscript,
  geminiVoiceActivity,
  GEMINI_CAPTURE_WORKLET_URL,
  GEMINI_INPUT_SAMPLE_RATE,
  GEMINI_OUTPUT_SAMPLE_RATE,
  GEMINI_PLAYBACK_WORKLET_URL,
  pcm16ToBase64,
} from "@/lib/ai/voice/gemini-live-browser"
import { navItemPathname } from "@/lib/nav-items"

/**
 * Gemini-only browser voice console.
 *
 * Audio travels directly between the authenticated browser and Gemini Live by
 * WebSocket. LeadDrive's backend mints a one-use constrained token; its
 * long-lived Gemini key never reaches the browser. CRM tools still execute in
 * this tab with the user's same-origin cookie, so RBAC/RLS remain authoritative.
 */

const GREETED_ON_KEY = "ld.voice.greetedOn"

/**
 * Первый запуск помощника за день в этом браузере? Отмечает день сразу.
 * Хранилище недоступно (приватное окно) — здороваться, как раньше.
 */
export function shouldGreetToday(now: Date = new Date(), storage: Pick<Storage, "getItem" | "setItem"> | null = safeLocalStorage()): boolean {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
  if (!storage) return true
  try {
    if (storage.getItem(GREETED_ON_KEY) === today) return false
    storage.setItem(GREETED_ON_KEY, today)
  } catch {
    return true
  }
  return true
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage
  } catch {
    return null
  }
}

/**
 * Открытый телефонный заказ: «поменяй количество во второй строке» — о нём.
 * Карточка заказа не читается голосом (record-types.ts), поэтому не через
 * recordFromPath; сервер всё равно перечитывает заказ под организацией.
 */
function phoneOrderOnScreen(pathname: string): string | null {
  const match = /^\/orders\/([A-Za-z0-9_-]{6,64})$/.exec(pathname)
  return match ? match[1] : null
}

/** IANA-пояс браузера; пусто, если браузер его не называет. */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

/**
 * Что ассистент говорит пользователю, когда черновик подготовить не удалось.
 *
 * Голый код отказа модель пересказывает как придётся: владелец 2026-11-05
 * услышал «какой-то процесс занят» и, по его словам, не понял ни сам, ни за
 * клиента. Поэтому на каждый известный код — готовая инструкция человеческим
 * языком, а не имя константы.
 */
function proposeRefusalMessage(code: unknown, status: number, reason?: unknown): string {
  if (code === "ACTIVE_EXECUTION_IN_PROGRESS") {
    return "BUSY: предыдущее действие сейчас сохраняется в CRM. Скажи пользователю коротко: «секунду, сохраняю предыдущее» — и повтори подготовку после того, как он снова заговорит. Не придумывай других причин."
  }
  if (code === "RATE_LIMITED") {
    return "RATE_LIMITED: слишком много черновиков подряд. Скажи пользователю, что нужно немного подождать, и предложи продолжить через минуту."
  }
  if (code === "VOICE_WRITES_DISABLED") {
    return "DISABLED: запись голосом сейчас выключена в настройках. Скажи это прямо и предложи сделать то же на экране."
  }
  if (code === "TARGET_NOT_FOUND") {
    return "NOT_FOUND: записи, которую нужно изменить, не видно. Переспроси, какую именно запись менять, и не придумывай другую."
  }
  // Причину отказа пишет сервер своими словами (propose-resolve.ts), не
  // текстом записи: без неё модель гадала, почему «не вышло».
  const why = code === "INVALID_PROPOSAL" && typeof reason === "string" && reason ? ` Причина: ${reason.slice(0, 300)}.` : ""
  return `REJECTED (${code ?? status}): подготовить не удалось, в CRM ничего не сохранено.${why} Скажи пользователю своими словами, ЧТО именно не получилось подготовить, и попроси повторить или уточнить. Не называй коды ошибок и не говори про «процессы».`
}

const UNAVAILABLE =
  "DATA_UNAVAILABLE: нет связи с CRM. Скажи, что данных сейчас нет, и не называй никаких цифр."
const TOOL_TIMEOUT_MS = 15_000
const START_TIMEOUT_MS = 20_000
const SETTLE_TIMEOUT_MS = 8_000
const FIRST_RESPONSE_TIMEOUT_MS = 18_000
const RESPONSE_PROGRESS_TIMEOUT_MS = 30_000
const RESPONSE_STALL_GRACE_MS = 12_000
const MAX_UTTERANCE_MS = 45_000
// How long after the provider says the user stopped speaking the assistant may
// stay quiet before the console stops waiting for it.
//
// Gemini 3.8 Live may decide that speech was not meant for it and say nothing
// at all - no audio, no tool call, no turnComplete. That is the model working
// as designed, and on a live session (2026-10-08) it happened on half of the
// side-talk tried: once in total silence, once after a fragment of an answer.
// The utterance watchdog below was written for a model that always answers, so
// it read that silence as a hung provider and ended the conversation 90 s
// later with "no response". Ten seconds is far beyond a real answer's start
// (under one second in every measured turn) and short enough that the orb is
// back to listening before the user wonders what it is doing.
const ASSISTANT_SILENCE_GRACE_MS = 10_000
const IDLE_STOP_MS = 60_000
const IDLE_CHECK_MS = 5_000
const MIC_SILENCE_WARN_MS = 10_000
const TRANSCRIPT_PREVIEW_LIMIT = 180
const MAX_RECONNECT_ATTEMPTS = 2
const PLAYBACK_BUFFER_SECONDS = 30
/** Собственный звук модели, отложенный на случай сбоя озвучки, — не больше. */
const NATIVE_TURN_AUDIO_MAX_PARTS = 4_000
const GO_AWAY_SAFETY_MARGIN_MS = 500
const LIVE_CONNECT_TIMEOUT_MS = 15_000

const AUDIO_MODE_STORAGE_KEY = "leaddrive:voice-audio-mode"

/**
 * Where the user is, remembered per device rather than per account: the same
 * person is at a desk on their laptop and in a café on their phone, and the
 * microphone differs with them.
 */
function readStoredAudioMode(): VoiceAudioMode {
  if (typeof window === "undefined") return DEFAULT_VOICE_AUDIO_MODE
  try {
    const stored = window.localStorage.getItem(AUDIO_MODE_STORAGE_KEY)
    return isVoiceAudioMode(stored) ? stored : DEFAULT_VOICE_AUDIO_MODE
  } catch {
    // Private window or blocked site data.
    return DEFAULT_VOICE_AUDIO_MODE
  }
}

const TRACE_ARG_KEYS: Readonly<Record<string, readonly string[]>> = {
  navigate_to_section: ["section", "filter"],
  find_record: ["type", "query"],
  open_record: ["type", "id"],
  get_current_screen: [],
  voice_gemini_error: ["code"],
  voice_transcription: ["status"],
  voice_audio_settings: [],
  voice_audio_event: ["event"],
}

function traceArgumentKeys(tool: string, args: unknown): string[] {
  const allowed = TRACE_ARG_KEYS[tool] ?? []
  if (!args || typeof args !== "object" || Array.isArray(args)) return []
  return allowed.filter((key) => Object.prototype.hasOwnProperty.call(args, key))
}

function durationMilliseconds(duration: string | undefined): number | null {
  if (!duration) return null
  const match = duration.match(/^(\d+(?:\.\d+)?)s$/)
  if (!match) return null
  const milliseconds = Number(match[1]) * 1_000
  return Number.isFinite(milliseconds) ? milliseconds : null
}

type Variant = "page" | "orb"
type VoiceUiPhase = "listening" | "user_speaking" | "processing" | "responding"

type SessionInfo = {
  voiceSessionId: string
  maxSessionSeconds: number
  /** The server's per-conversation tool-call ceiling. */
  maxToolCalls?: number
  heartbeatIntervalSeconds: number
  remainingSeconds: number
  firstName?: string
  allowedSections: string[]
  /** Ответы озвучивает сервер голосом линии (console-speech.ts). */
  speechRelay?: boolean
}

type TokenInfo = {
  token: string
  expiresAt: string
  model: string
  apiVersion: string
  connectionId: string
}

type AudioPipeline = {
  captureContext: AudioContext
  playbackContext: AudioContext
  captureNode: AudioWorkletNode
  playbackNode: AudioWorkletNode
  source: MediaStreamAudioSourceNode
  silentGain: GainNode
}

async function settleVoiceSession(
  session: SessionInfo,
  startedAtMs: number,
  reason: string,
  usage?: LiveUsageTotals,
): Promise<void> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), SETTLE_TIMEOUT_MS)
  try {
    await fetch("/api/v1/ai/voice/session/end", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voiceSessionId: session.voiceSessionId,
        elapsedSeconds: Math.max(0, Math.ceil((Date.now() - startedAtMs) / 1000)),
        reason,
        // What Google counted, turn by turn: the server prices the conversation by it.
        // Sent with no turns too: a conversation the model never answered in cost
        // its listening alone, not the per-minute estimate of a lost count.
        ...(usage ? { usage } : {}),
      }),
      keepalive: true,
      signal: controller.signal,
    }).catch(() => {})
  } finally {
    clearTimeout(timeout)
  }
}

/** Хранилище вкладки, если браузер его даёт (приватное окно может не дать). */
function tabStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** С чем продолжить разговор на новом соединении. */
type Continuation = Readonly<{ why: "reload" | "mode_change"; lines: readonly ConsoleResumeLine[] }>

function voiceLanguage(locale: string): "en" | "ru" | "az" {
  const base = locale.split("-")[0]?.toLowerCase()
  return base === "en" || base === "ru" || base === "az" ? base : "az"
}

async function withDeadline<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), START_TIMEOUT_MS)
  try {
    return await task(controller.signal)
  } finally {
    window.clearTimeout(timeout)
  }
}

function ConsoleInner({
  variant,
  autoStart,
  showFloatingOrb,
  orbPortalTarget,
}: {
  variant: Variant
  autoStart: boolean
  showFloatingOrb: boolean
  orbPortalTarget: HTMLElement | null
}) {
  const t = useTranslations("voice")
  const tNavLabel = useTranslations("nav")
  const tNav = useTranslations("navDesc")
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()

  const [session, setSession] = useState<SessionInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [active, setActive] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [phase, setPhase] = useState<VoiceUiPhase>("listening")
  const [signalActive, setSignalActive] = useState(false)
  const [lastTranscript, setLastTranscript] = useState<string | null>(null)
  const [transcriptionWarning, setTranscriptionWarning] = useState(false)
  const [micSilent, setMicSilent] = useState(false)
  const [audioMode, setAudioMode] = useState<VoiceAudioMode>(DEFAULT_VOICE_AUDIO_MODE)
  // Страница перезагрузилась посреди разговора, а звук без нажатия браузер не
  // включает: кнопка в шапке ждёт «Продолжить».
  const [awaitingTap, setAwaitingTap] = useState(false)
  // The token mint reads the ref, not the state: it runs inside the start
  // sequence, where a state value captured at render time would be stale.
  const modeRef = useRef<VoiceAudioMode>(DEFAULT_VOICE_AUDIO_MODE)
  // The browser may decline the noise processing we ask for; we already read
  // that back, and until now only wrote it to telemetry.
  const [noiseSuppressionOff, setNoiseSuppressionOff] = useState(false)

  // Read after mount: the stored value must not diverge between the server
  // render and the first client render.
  useEffect(() => {
    const stored = readStoredAudioMode()
    setAudioMode(stored)
    modeRef.current = stored
  }, [])

  const chooseAudioMode = useCallback((next: VoiceAudioMode) => {
    setAudioMode(next)
    modeRef.current = next
    try {
      window.localStorage.setItem(AUDIO_MODE_STORAGE_KEY, next)
    } catch {
      // The choice still applies to this session.
    }
  }, [])

  const sessionRef = useRef<SessionInfo | null>(null)
  // The receipt panel is positioned from the orb's own box, wherever the shell
  // has put it (header slot or floating corner).
  const orbControlRef = useRef<HTMLDivElement>(null)
  const liveSessionRef = useRef<GeminiLiveSession | null>(null)
  const credentialRef = useRef<TokenInfo | null>(null)
  const resumptionHandleRef = useRef<string | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const reconnectingRef = useRef(false)
  const pendingReconnectRef = useRef<{
    cause: string
    failedSession: GeminiLiveSession
    generation: number
  } | null>(null)
  const pendingReconnectTimerRef = useRef<number | null>(null)
  const lostSpeechDuringReconnectRef = useRef(false)
  const reconnectGeminiRef = useRef<(
    cause: string,
    failedSession: GeminiLiveSession,
    generation: number,
  ) => void>(() => {})
  const tryDeferredReconnectRef = useRef<() => void>(() => {})
  const streamRef = useRef<MediaStream | null>(null)
  const audioPipelineRef = useRef<AudioPipeline | null>(null)
  // Голос линии: озвучка ответов сервером. Пока она говорит, собственный звук
  // модели в этом ходе не играет, а копится — на случай сбоя озвучки.
  const speechRelayRef = useRef<SpeechRelay | null>(null)
  const nativeTurnAudioRef = useRef<Float32Array[]>([])
  // Последние реплики разговора — для продолжения после перезагрузки и после
  // смены режима. Живут только в памяти вкладки и в её sessionStorage.
  const resumeLinesRef = useRef<ConsoleResumeLine[]>([])
  const assistantTurnTextRef = useRef("")
  /** Слова человека с прошлой закрытой реплики — для пересказа после разрыва. */
  const userTurnTextRef = useRef("")
  const pendingContinuationRef = useRef<Continuation | null>(null)
  // «Хватит»: остаток этого ответа не звучит, до конца хода.
  const silencedTurnRef = useRef(false)
  // Когда человек договорил (по счёту Google) — от этого меряется первый звук.
  const userEndedAtRef = useRef<number | null>(null)
  const nativeVoiceThisTurnRef = useRef(false)
  const micMeterRef = useRef<{ context: AudioContext; timer: number; source: MediaStreamAudioSourceNode } | null>(null)
  const generationRef = useRef(0)
  const startedAtRef = useRef(0)
  /** Gemini Live's usageMetadata of this conversation's turns, added up (live-usage.ts). */
  const liveUsageRef = useRef<LiveUsageTotals>(EMPTY_LIVE_USAGE)
  const lastActivityRef = useRef(0)
  const failureStreakRef = useRef(0)
  // Ceilings on how much the model may do in one breath. Counted here because
  // this is where a runaway loop actually runs.
  const toolBudgetRef = useRef<VoiceToolBudget>(createVoiceToolBudget())
  const confirmedSpeechActiveRef = useRef(false)
  const responseWatchdogRef = useRef<number | null>(null)
  const utteranceWatchdogRef = useRef<number | null>(null)
  const assistantSilenceTimerRef = useRef<number | null>(null)
  const nudgedRef = useRef(false)
  const transcriptDraftRef = useRef("")
  const handledToolCallsRef = useRef(new Set<string>())
  const inFlightToolCallsRef = useRef(new Set<string>())
  const pendingToolResponsesRef = useRef(new Map<string, FunctionResponse>())
  const cancelledToolCallsRef = useRef(new Set<string>())
  const flushPendingToolResponsesRef = useRef<(generation: number) => void>(() => {})
  const playbackActiveRef = useRef(false)
  // Hears the user's own "да" to a receipt on screen. Decided here, from the
  // microphone transcript — never by the model (see voice-confirmation.ts).
  const confirmationGateRef = useRef<ConfirmationGate>(createConfirmationGate())
  const generationInProgressRef = useRef(false)
  const executeToolRef = useRef<(name: string, args: unknown, toolCallId?: string) => Promise<string>>(async () => UNAVAILABLE)

  const trace = useCallback((tool: string, args: unknown, outcome: string) => {
    const current = sessionRef.current
    if (!current) return
    void fetch("/api/v1/ai/voice/trace", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voiceSessionId: current.voiceSessionId,
        tool,
        args: { keys: traceArgumentKeys(tool, args) },
        outcome,
      }),
      keepalive: true,
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!active) return
    trace("voice_audio_event", { event: phase }, `phase_${phase}`)
  }, [active, phase, trace])

  // Сколько человек ждал первого звука после своей фразы — главная цифра
  // жалобы «отвечает поздно». В журнал идёт только число, до 100 мс.
  const markFirstAudio = useCallback(() => {
    const endedAt = userEndedAtRef.current
    if (endedAt === null) return
    userEndedAtRef.current = null
    const waited = Math.max(0, Math.min(60_000, Math.round((Date.now() - endedAt) / 100) * 100))
    trace("voice_audio_event", { event: "first_audio" }, `first_audio_ms_${waited}`)
  }, [trace])

  const callTool = useCallback(async (tool: VoiceToolName, filter: unknown): Promise<string> => {
    const current = sessionRef.current
    if (!current) return UNAVAILABLE
    const generation = generationRef.current
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS)
    try {
      const response = await fetch("/api/v1/ai/voice/read", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceSessionId: current.voiceSessionId, tool, filter: filter ?? {} }),
        signal: controller.signal,
      })
      if (!response.ok) {
        // Only a server failure means the CRM is out of reach. A 4xx is the
        // CRM answering — wrong arguments, a section this role cannot read,
        // the conversation's tool budget spent — and counting it here ended
        // the whole conversation after two model mistakes, with the message
        // "lost the link to CRM data". The owner saw it as the microphone
        // switching off when the assistant moved to another section, because
        // that is exactly when it reads a page it has not seen yet.
        if (response.status >= 500) {
          if (generationRef.current === generation) failureStreakRef.current += 1
          return UNAVAILABLE
        }
        const refusal = await response.json().catch(() => null) as { error?: string } | null
        if (response.status === 409) return voiceToolBudgetMessage("session_exhausted")
        return `REFUSED (${response.status}): ${refusal?.error ?? "the request was rejected"}. The CRM is reachable — correct the request or tell the user plainly what is not available.`
      }
      const body = await response.json()
      if (generationRef.current !== generation) return UNAVAILABLE
      failureStreakRef.current = 0
      return JSON.stringify(body.data)
    } catch {
      if (generationRef.current === generation) failureStreakRef.current += 1
      return UNAVAILABLE
    } finally {
      window.clearTimeout(timeout)
    }
  }, [])

  const navigate = useCallback((args: unknown): string => {
    const input = (args ?? {}) as { section?: unknown; filter?: unknown }
    if (!isVoiceSection(input.section)) {
      trace("navigate_to_section", input, "unknown_section")
      return `UNKNOWN_SECTION: доступны только ${VOICE_SECTION_KEYS.join(", ")}. Скажи, что такого раздела нет.`
    }
    if (!(sessionRef.current?.allowedSections ?? []).includes(input.section)) {
      trace("navigate_to_section", input, "not_permitted")
      return "NOT_PERMITTED_FOR_ROLE: этот раздел недоступен вашей роли или организации. Скажи об этом и не открывай другой раздел вместо него."
    }
    const filter = typeof input.filter === "string" ? input.filter : undefined
    const query = filter && (filter === "overdue" || filter === "unassigned" || filter === "open")
      ? SECTION_FILTERS[input.section]?.[filter]
      : undefined
    const destination = voiceSectionPathFiltered(input.section, query)
    trace("navigate_to_section", { section: input.section, filter }, "ok")
    if (typeof window !== "undefined" && destination.includes("?") && navItemPathname(destination) === pathname) {
      window.history.pushState(window.history.state, "", destination)
      window.dispatchEvent(new PopStateEvent("popstate"))
    } else {
      router.push(destination)
    }
    if (filter && !query) {
      return `OK: открыт раздел ${input.section}, но отфильтровать его нельзя. Обязательно скажи, что показал раздел целиком, а не только «${filter}».`
    }
    return `OK: открыт раздел ${input.section}${query ? " с фильтром" : ""}. Продолжай говорить — экран уже переключён.`
  }, [pathname, router, trace])

  const currentScreen = useCallback((): string => {
    const here = pathname || "/"
    const search = typeof window === "undefined" ? "" : window.location.search
    const sectionKey = voiceSectionFromLocation(here, search)
    if (!sectionKey) return JSON.stringify({ path: here, section: null, note: "Раздел не опознан — скажи адрес страницы." })
    if (!(sessionRef.current?.allowedSections ?? []).includes(sectionKey)) {
      return JSON.stringify({ path: here, section: null, note: "NOT_PERMITTED_FOR_ROLE: текущий раздел недоступен голосовому помощнику." })
    }
    const navKey = voiceSectionNavItem(sectionKey)?.tKey ?? sectionKey
    const info = buildSectionInfo(sectionKey, { summary: tNav.has(navKey) ? tNav(navKey) : undefined })
    return JSON.stringify({
      ...info,
      onRecordPage: here !== navItemPathname(VOICE_SECTIONS[sectionKey]),
      label: tNavLabel.has(navKey) ? tNavLabel(navKey) : sectionKey,
    })
  }, [pathname, tNav, tNavLabel])

  const openRecord = useCallback((args: unknown): string => {
    const input = (args ?? {}) as { type?: unknown; id?: unknown }
    const id = typeof input.id === "string" ? input.id : ""
    const path = /^[A-Za-z0-9_-]{6,64}$/.test(id) ? recordRoute(String(input.type), id) : null
    if (!path) {
      trace("open_record", input, "bad_record")
      return "BAD_RECORD: не понял, что открыть. Уточни у пользователя и найди запись заново."
    }
    trace("open_record", { type: input.type }, "ok")
    router.push(path)
    return "OK: запись открыта на экране. Расскажи о ней и продолжай."
  }, [router, trace])

  /**
   * A proposal from the model becomes a receipt on screen — and nothing else.
   *
   * The model's arguments are forwarded verbatim; the server resolves every
   * name inside the caller's tenant. The one thing the client contributes is
   * `screen`, read from the browser's own location, which is how "change the
   * phone" knows which lead is meant without the model naming an id.
   *
   * The string returned here goes back to the model as the tool result, so it
   * says plainly that nothing has been saved — otherwise the assistant
   * announces a task that does not exist yet.
   */
  const propose = useCallback(async (tool: VoiceProposeToolName, args: unknown, toolCallId?: string): Promise<string> => {
    const current = sessionRef.current
    if (!current) return "NO_SESSION: попроси пользователя снова включить микрофон."
    const record = recordFromPath(pathname || "/")
    // The same deadline every read call gets. Without it a hung proposal keeps
    // the tool response outstanding and the conversation waits on it.
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS)
    try {
      const response = await fetch("/api/v1/ai/voice/actions/propose", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          voiceSessionId: current.voiceSessionId,
          tool,
          args: (args ?? {}) as Record<string, unknown>,
          ...(toolCallId ? { providerToolCallId: toolCallId } : {}),
          ...(record
            ? { screen: { recordType: record.type, recordId: record.id } }
            : phoneOrderOnScreen(pathname || "/")
              ? { screen: { recordType: "phone_order", recordId: phoneOrderOnScreen(pathname || "/") } }
              : {}),
          // Часы человека: «встреча в 15:00» — по ним, если пояс не задан в CRM.
          ...(browserTimeZone() ? { timeZone: browserTimeZone() } : {}),
        }),
      })
      const body = await response.json().catch(() => null) as
        | {
          success?: boolean
          needsClarification?: boolean
          field?: string
          candidates?: string[]
          code?: string
          issues?: Array<{ message?: unknown }>
          data?: { unchangedFields?: string[] }
        }
        | null

      if (body?.needsClarification) {
        trace("propose", { tool, code: body.code }, "clarify")
        const options = (body.candidates ?? []).join(", ")
        return `NEEDS_CLARIFICATION (${body.code}): спроси пользователя, что имелось в виду в поле ${body.field}.${options ? ` Подходят: ${options}.` : " Совпадений нет."} Ничего не сохранено.`
      }
      if (!response.ok || body?.success !== true) {
        trace("propose", { tool, code: body?.code }, "rejected")
        return proposeRefusalMessage(body?.code, response.status, body?.issues?.[0]?.message)
      }

      trace("propose", { tool }, "ok")
      // The receipt surface owns its own data; tell it to re-read rather than
      // handing it a payload from here.
      window.dispatchEvent(new CustomEvent(VOICE_RECEIPT_CHANGED_EVENT))
      // Поправка, не изменившая ничего, — это единственное, чего модель о своём
      // же вызове знать не может: она слышала два разных слова. Сервер знает.
      // Уходит клиенту — только кнопкой (voice-confirmation.ts): модель
      // просит нажать, а не ждёт «да».
      const shown = voiceProposalNeedsButton(tool, args) ? VOICE_DRAFT_SHOWN_BUTTON_ONLY : VOICE_DRAFT_SHOWN
      const unchanged = body?.data?.unchangedFields
      if (unchanged && unchanged.length > 0) {
        trace("propose", { tool, fields: unchanged.length }, "unchanged")
        return `${shown}\n${voiceDraftUnchangedNote(unchanged)}`
      }
      return shown
    } catch {
      trace("propose", { tool }, "error")
      return "ERROR: не удалось подготовить черновик. Ничего не сохранено."
    } finally {
      window.clearTimeout(timeout)
    }
  }, [pathname, trace])

  const executeTool = useCallback(async (name: string, args: unknown, toolCallId?: string): Promise<string> => {
    // Navigation and screen context are free: they touch no data, cost nothing
    // and are how the assistant keeps up with the user rather than working.
    if (name === "navigate_to_section") return navigate(args)
    if (name === "get_current_screen") return currentScreen()
    if (name === "open_record") return openRecord(args)

    if (isVoiceProposeToolName(name)) {
      const verdict = toolBudgetRef.current.claim("propose")
      if (!verdict.ok) {
        trace("propose", { tool: name, code: verdict.reason }, "budget_exhausted")
        return voiceToolBudgetMessage(verdict.reason)
      }
      return propose(name, args, toolCallId)
    }

    if ((VOICE_TOOL_NAMES as readonly string[]).includes(name)) {
      const verdict = toolBudgetRef.current.claim("read")
      if (!verdict.ok) return voiceToolBudgetMessage(verdict.reason)
      return callTool(name as VoiceToolName, args)
    }
    return "UNKNOWN_TOOL: this tool is not available."
  }, [callTool, currentScreen, navigate, openRecord, propose, trace])
  executeToolRef.current = executeTool

  const clearResponseWatchdog = useCallback(() => {
    if (responseWatchdogRef.current !== null) window.clearTimeout(responseWatchdogRef.current)
    responseWatchdogRef.current = null
  }, [])

  const clearUtteranceWatchdog = useCallback(() => {
    if (utteranceWatchdogRef.current !== null) window.clearTimeout(utteranceWatchdogRef.current)
    utteranceWatchdogRef.current = null
  }, [])

  const clearAssistantSilenceTimer = useCallback(() => {
    if (assistantSilenceTimerRef.current !== null) window.clearTimeout(assistantSilenceTimerRef.current)
    assistantSilenceTimerRef.current = null
  }, [])

  const stopMicMeter = useCallback(() => {
    const meter = micMeterRef.current
    if (meter) {
      window.clearInterval(meter.timer)
      try { meter.source.disconnect() } catch { /* already disconnected */ }
      void meter.context.close().catch(() => {})
    }
    micMeterRef.current = null
    setMicSilent(false)
  }, [])

  const startMicMeter = useCallback((stream: MediaStream) => {
    stopMicMeter()
    try {
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const buffer = new Uint8Array(analyser.frequencyBinCount)
      let silentSince: number | null = null
      void context.resume().catch(() => {})
      const timer = window.setInterval(() => {
        if (context.state !== "running") return
        analyser.getByteTimeDomainData(buffer)
        if (buffer.some((sample) => sample !== 128)) {
          silentSince = null
          setMicSilent(false)
        } else if (silentSince === null) {
          silentSince = Date.now()
        } else if (Date.now() - silentSince >= MIC_SILENCE_WARN_MS) {
          setMicSilent(true)
        }
      }, 1_000)
      micMeterRef.current = { context, timer, source }
    } catch {
      // Meter failure removes only the warning; it never ends a conversation.
    }
  }, [stopMicMeter])

  const closeMedia = useCallback(() => {
    clearResponseWatchdog()
    clearUtteranceWatchdog()
    clearAssistantSilenceTimer()
    stopMicMeter()
    try { liveSessionRef.current?.sendRealtimeInput({ audioStreamEnd: true }) } catch { /* socket already closed */ }
    try { liveSessionRef.current?.close() } catch { /* socket already closed */ }
    liveSessionRef.current = null
    credentialRef.current = null
    resumptionHandleRef.current = null
    reconnectAttemptsRef.current = 0
    reconnectingRef.current = false
    pendingReconnectRef.current = null
    if (pendingReconnectTimerRef.current !== null) window.clearTimeout(pendingReconnectTimerRef.current)
    pendingReconnectTimerRef.current = null
    lostSpeechDuringReconnectRef.current = false
    speechRelayRef.current?.interrupt()
    speechRelayRef.current = null
    nativeTurnAudioRef.current = []
    nativeVoiceThisTurnRef.current = false
    const pipeline = audioPipelineRef.current
    audioPipelineRef.current = null
    if (pipeline) {
      try { pipeline.source.disconnect() } catch { /* already disconnected */ }
      try { pipeline.captureNode.disconnect() } catch { /* already disconnected */ }
      try { pipeline.playbackNode.disconnect() } catch { /* already disconnected */ }
      void pipeline.captureContext.close().catch(() => {})
      void pipeline.playbackContext.close().catch(() => {})
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    confirmedSpeechActiveRef.current = false
    nudgedRef.current = false
    transcriptDraftRef.current = ""
    handledToolCallsRef.current.clear()
    toolBudgetRef.current = createVoiceToolBudget()
    inFlightToolCallsRef.current.clear()
    pendingToolResponsesRef.current.clear()
    cancelledToolCallsRef.current.clear()
    playbackActiveRef.current = false
    confirmationGateRef.current = createConfirmationGate()
    generationInProgressRef.current = false
    setActive(false)
    setIsSpeaking(false)
    setSignalActive(false)
    setPhase("listening")
    setLastTranscript(null)
    setTranscriptionWarning(false)
  }, [clearAssistantSilenceTimer, clearResponseWatchdog, clearUtteranceWatchdog, stopMicMeter])

  const stop = useCallback(async (reason: string, stopNotice?: string) => {
    if (reason === "user") {
      clearConsoleResume(tabStorage())
      pendingContinuationRef.current = null
      setAwaitingTap(false)
    }
    const current = sessionRef.current
    const expectedGeneration = generationRef.current
    generationRef.current += 1
    sessionRef.current = null
    setSession(null)
    setStarting(false)
    closeMedia()
    if (stopNotice && generationRef.current === expectedGeneration + 1) setNotice(stopNotice)
    if (current) await settleVoiceSession(current, startedAtRef.current, reason, liveUsageRef.current)
  }, [closeMedia])

  const failConversation = useCallback(async (
    message: string,
    reason: string,
    traceCode?: string,
    expectedGeneration = generationRef.current,
  ) => {
    if (!sessionRef.current || generationRef.current !== expectedGeneration) return
    if (traceCode) trace("voice_gemini_error", { code: traceCode }, reason)
    const stopping = stop(reason)
    if (!sessionRef.current && generationRef.current === expectedGeneration + 1) setError(message)
    await stopping.catch(() => {})
  }, [stop, trace])

  const armResponseWatchdog = useCallback((delayMs = FIRST_RESPONSE_TIMEOUT_MS) => {
    clearResponseWatchdog()
    const generation = generationRef.current
    responseWatchdogRef.current = window.setTimeout(() => {
      responseWatchdogRef.current = null
      if (generationRef.current !== generation || !sessionRef.current) return
      if (!nudgedRef.current && liveSessionRef.current) {
        nudgedRef.current = true
        trace("voice_gemini_error", { code: "response_stalled" }, "nudging")
        liveSessionRef.current.sendRealtimeInput({ text: "Answer the user's latest request now, briefly." })
        setPhase("processing")
        armResponseWatchdog(RESPONSE_STALL_GRACE_MS)
        return
      }
      void failConversation(t("noResponse"), "response_timeout", "response_timeout", generation)
    }, delayMs)
  }, [clearResponseWatchdog, failConversation, t, trace])

  const armUtteranceWatchdog = useCallback(() => {
    clearUtteranceWatchdog()
    const generation = generationRef.current
    utteranceWatchdogRef.current = window.setTimeout(() => {
      if (generationRef.current === generation && confirmedSpeechActiveRef.current) {
        void failConversation(t("noResponse"), "speech_timeout", "speech_timeout", generation)
      }
    }, MAX_UTTERANCE_MS * 2)
  }, [clearUtteranceWatchdog, failConversation, t])

  /**
   * The user has stopped speaking, by the provider's own account. If the
   * assistant then says and does nothing, that was speech it chose not to
   * answer: go back to listening instead of waiting for a turn that will not
   * come. Nothing is sent to the model - a nudge here would make it answer a
   * sentence that was said to someone else.
   */
  const armAssistantSilenceTimer = useCallback(() => {
    clearAssistantSilenceTimer()
    const generation = generationRef.current
    assistantSilenceTimerRef.current = window.setTimeout(() => {
      assistantSilenceTimerRef.current = null
      if (generationRef.current !== generation || !sessionRef.current) return
      // Only speech the provider transcribed is waiting on anything. A cough
      // trips the detector too, and has nothing to clean up or report.
      if (!confirmedSpeechActiveRef.current) return
      // Still speaking or still working: it may yet get to these words, so
      // look again later. A turn that hangs has its own watchdog; this one is
      // only for an assistant that is idle and has nothing to say.
      if (playbackActiveRef.current || generationInProgressRef.current) {
        armAssistantSilenceTimer()
        return
      }
      trace("voice_audio_event", { event: "assistant_stayed_silent" }, "assistant_stayed_silent")
      confirmedSpeechActiveRef.current = false
      clearUtteranceWatchdog()
      confirmationGateRef.current.userSpeechUnanswered()
      setPhase("listening")
    }, ASSISTANT_SILENCE_GRACE_MS)
  }, [clearAssistantSilenceTimer, clearUtteranceWatchdog, trace])

  const runToolCalls = useCallback(async (
    calls: FunctionCall[],
    generation: number,
  ) => {
    const pending = calls.filter((call) => {
      const id = call.id ?? ""
      if (
        !id
        || handledToolCallsRef.current.has(id)
        || inFlightToolCallsRef.current.has(id)
        || pendingToolResponsesRef.current.has(id)
      ) return false
      inFlightToolCallsRef.current.add(id)
      return true
    })
    if (pending.length === 0) return
    clearResponseWatchdog()
    setPhase("processing")
    lastActivityRef.current = Date.now()
    const responses = await Promise.all(pending.map(async (call) => {
      const id = call.id ?? ""
      try {
        if (cancelledToolCallsRef.current.has(id)) return null
        const output = await executeToolRef.current(call.name ?? "", call.args ?? {}, id || undefined)
        if (cancelledToolCallsRef.current.has(id) || generationRef.current !== generation) return null
        return geminiFunctionResponse(call, output)
      } finally {
        inFlightToolCallsRef.current.delete(id)
      }
    }))
    if (generationRef.current !== generation || !sessionRef.current) return
    const activeResponses = responses.filter((response) => response !== null)
    for (const response of activeResponses) {
      if (response.id) pendingToolResponsesRef.current.set(response.id, response)
    }
    flushPendingToolResponsesRef.current(generation)
    tryDeferredReconnectRef.current()
  }, [clearResponseWatchdog])

  const flushPendingToolResponses = useCallback((generation: number) => {
    if (generationRef.current !== generation || !sessionRef.current || reconnectingRef.current) return
    const live = liveSessionRef.current
    if (!live) return
    const entries = [...pendingToolResponsesRef.current.entries()].filter(
      ([id]) => !cancelledToolCallsRef.current.has(id),
    )
    if (entries.length === 0) return
    try {
      live.sendToolResponse({ functionResponses: entries.map(([, response]) => response) })
    } catch {
      return
    }
    for (const [id] of entries) {
      pendingToolResponsesRef.current.delete(id)
      handledToolCallsRef.current.add(id)
    }
    armResponseWatchdog(RESPONSE_PROGRESS_TIMEOUT_MS)
  }, [armResponseWatchdog])
  flushPendingToolResponsesRef.current = flushPendingToolResponses

  const handleGeminiMessage = useCallback((
    message: LiveServerMessage,
    live: GeminiLiveSession,
    generation: number,
  ) => {
    if (generationRef.current !== generation || liveSessionRef.current !== live) return
    lastActivityRef.current = Date.now()
    if (message.usageMetadata) liveUsageRef.current = addLiveUsage(liveUsageRef.current, message.usageMetadata)

    // Any new model generation or function call invalidates an older
    // checkpoint locally, even if a resumable:false update is lost with an
    // abrupt socket close. Only a true handle delivered in this or a later
    // event may be used for reconnect.
    if (message.serverContent?.modelTurn || (message.toolCall?.functionCalls?.length ?? 0) > 0) {
      resumptionHandleRef.current = null
      generationInProgressRef.current = true
    }

    const resumption = message.sessionResumptionUpdate
    if (resumption?.resumable === true && resumption.newHandle) {
      resumptionHandleRef.current = resumption.newHandle
      tryDeferredReconnectRef.current()
    } else if (resumption?.resumable === false) {
      resumptionHandleRef.current = null
    }

    const cancellationIds = message.toolCallCancellation?.ids ?? []
    cancellationIds.forEach((id) => {
      cancelledToolCallsRef.current.add(id)
      pendingToolResponsesRef.current.delete(id)
    })

    const transcript = geminiInputTranscript(message)
    if (transcript) {
      const wasConfirmedSpeech = confirmedSpeechActiveRef.current
      confirmationGateRef.current.userSpeech(transcript.text, Date.now())
      transcriptDraftRef.current = `${transcriptDraftRef.current}${transcript.text}`.slice(-TRANSCRIPT_PREVIEW_LIMIT)
      userTurnTextRef.current = `${userTurnTextRef.current}${transcript.text}`.slice(-1_000)
      setTranscriptionWarning(false)
      if (transcript.finished) {
        if (wasConfirmedSpeech) {
          trace("voice_audio_event", { event: "provider_speech_finished" }, "provider_speech_finished")
        }
        confirmedSpeechActiveRef.current = false
        clearUtteranceWatchdog()
        const text = transcriptDraftRef.current.trim()
        setLastTranscript(text ? text.slice(0, TRANSCRIPT_PREVIEW_LIMIT) : null)
        resumeLinesRef.current = rememberLine(resumeLinesRef.current, "user", userTurnTextRef.current)
        userTurnTextRef.current = ""
        transcriptDraftRef.current = ""
        if (lostSpeechDuringReconnectRef.current && !reconnectingRef.current && liveSessionRef.current) {
          lostSpeechDuringReconnectRef.current = false
          liveSessionRef.current.sendRealtimeInput({
            text: "The connection briefly interrupted the user's speech. Apologize in the current language and ask them to repeat only their last sentence.",
          })
        }
        if (!playbackActiveRef.current) {
          setPhase("processing")
          armResponseWatchdog()
        }
      } else {
        if (!wasConfirmedSpeech) {
          trace("voice_audio_event", { event: "provider_speech_started" }, "provider_speech_started")
        }
        confirmedSpeechActiveRef.current = true
        armUtteranceWatchdog()
        setLastTranscript(null)
        if (!playbackActiveRef.current) setPhase("user_speaking")
      }
    }

    // The assistant doing anything at all - speaking, calling a tool, ending
    // or abandoning a turn - means it is not silently ignoring the user.
    if (
      message.serverContent?.modelTurn
      || (message.toolCall?.functionCalls?.length ?? 0) > 0
      || message.serverContent?.interrupted
      || message.serverContent?.generationComplete
      || message.serverContent?.turnComplete
    ) {
      clearAssistantSilenceTimer()
    }
    const voiceActivity = geminiVoiceActivity(message)
    if (voiceActivity === "start") {
      clearAssistantSilenceTimer()
    } else if (voiceActivity === "end") {
      userEndedAtRef.current = Date.now()
      armAssistantSilenceTimer()
      // The user is done; what the orb shows until the assistant reacts is
      // "thinking", not "still hearing you".
      if (!playbackActiveRef.current && confirmedSpeechActiveRef.current) setPhase("processing")
    }

    if (message.serverContent?.interrupted) {
      trace("voice_audio_event", { event: "provider_interrupted" }, "provider_interrupted")
      resumeLinesRef.current = withPendingTurn(resumeLinesRef.current, assistantTurnTextRef.current, userTurnTextRef.current)
      assistantTurnTextRef.current = ""
      userTurnTextRef.current = ""
      silencedTurnRef.current = false
      audioPipelineRef.current?.playbackNode.port.postMessage({ type: "interrupt", generation })
      speechRelayRef.current?.interrupt()
      nativeTurnAudioRef.current = []
      nativeVoiceThisTurnRef.current = false
      playbackActiveRef.current = false
      confirmationGateRef.current.setAssistantSpeaking(false, Date.now())
      generationInProgressRef.current = false
      setIsSpeaking(false)
      if (transcript?.finished) {
        confirmedSpeechActiveRef.current = false
        clearUtteranceWatchdog()
        setPhase("processing")
        armResponseWatchdog()
      } else {
        confirmedSpeechActiveRef.current = true
        armUtteranceWatchdog()
        setLastTranscript(null)
        setPhase("user_speaking")
        clearResponseWatchdog()
      }
    }

    let decodedParts: Float32Array[]
    try {
      decodedParts = geminiAudioParts(message).map((part) => base64Pcm16ToFloat32(part.data))
    } catch {
      void failConversation(
        t("connectionLost"),
        "invalid_audio_payload",
        "invalid_audio_payload",
        generation,
      )
      return
    }
    // Текст ответа — озвучке голосом линии, пока она этот ход ведёт.
    const relay = speechRelayRef.current
    const relayed = Boolean(relay?.speaking) && !nativeVoiceThisTurnRef.current
    const spokenText = message.serverContent?.outputTranscription?.text
    if (spokenText) {
      // Помощник начал отвечать: сказанное человеком до этого — его реплика.
      if (!assistantTurnTextRef.current && userTurnTextRef.current.trim()) {
        resumeLinesRef.current = rememberLine(resumeLinesRef.current, "user", userTurnTextRef.current)
        userTurnTextRef.current = ""
      }
      assistantTurnTextRef.current = `${assistantTurnTextRef.current}${spokenText}`.slice(-1_000)
    }
    // «Хватит»: остаток ответа не звучит — ни озвучкой, ни голосом модели.
    if (silencedTurnRef.current) decodedParts = []
    if (relayed && spokenText && !silencedTurnRef.current) relay!.addText(spokenText)
    if (decodedParts.length > 0 && relayed) {
      // Модель отвечает, но звучит озвучка: собственный звук копится на случай
      // сбоя. Говорящим помощник станет с первым звуком озвучки (onAudio).
      confirmedSpeechActiveRef.current = false
      clearUtteranceWatchdog()
      generationInProgressRef.current = true
      nudgedRef.current = false
      setPhase("responding")
      armResponseWatchdog(RESPONSE_PROGRESS_TIMEOUT_MS)
      if (nativeTurnAudioRef.current.length < NATIVE_TURN_AUDIO_MAX_PARTS) {
        nativeTurnAudioRef.current.push(...decodedParts)
      }
    } else if (decodedParts.length > 0) {
      if (!playbackActiveRef.current) markFirstAudio()
      confirmedSpeechActiveRef.current = false
      clearUtteranceWatchdog()
      playbackActiveRef.current = true
      confirmationGateRef.current.setAssistantSpeaking(true, Date.now())
      generationInProgressRef.current = true
      nudgedRef.current = false
      setIsSpeaking(true)
      setPhase("responding")
      armResponseWatchdog(RESPONSE_PROGRESS_TIMEOUT_MS)
      for (const samples of decodedParts) {
        audioPipelineRef.current?.playbackNode.port.postMessage(
          { type: "audio", samples, generation },
          [samples.buffer],
        )
      }
    }

    const calls = geminiFunctionCalls(message)
    if (calls.length > 0) {
      confirmedSpeechActiveRef.current = false
      clearUtteranceWatchdog()
      generationInProgressRef.current = true
      void runToolCalls(calls, generation)
    }

    if (message.serverContent?.generationComplete) {
      speechRelayRef.current?.flush()
      generationInProgressRef.current = false
      tryDeferredReconnectRef.current()
    }

    if (message.serverContent?.turnComplete) {
      confirmedSpeechActiveRef.current = false
      clearUtteranceWatchdog()
      generationInProgressRef.current = false
      // The answer is finished, so the next one gets a fresh per-turn
      // allowance. The session and proposal counts deliberately carry over.
      toolBudgetRef.current.endTurn()
      // Договорить остаток ответа; следующий ход озвучка снова ведёт сама.
      speechRelayRef.current?.endTurn()
      resumeLinesRef.current = withPendingTurn(resumeLinesRef.current, assistantTurnTextRef.current, userTurnTextRef.current)
      assistantTurnTextRef.current = ""
      userTurnTextRef.current = ""
      silencedTurnRef.current = false
      nativeTurnAudioRef.current = []
      nativeVoiceThisTurnRef.current = false
      // The model has answered whatever the user just said, so that utterance
      // is complete: the provider never marks it finished itself.
      const decision = confirmationGateRef.current.assistantFinishedTurn(Date.now())
      if (decision.action !== "ignore") {
        trace("voice_audio_event", { event: `voice_${decision.action}` }, `voice_${decision.action}`)
        window.dispatchEvent(new CustomEvent<VoiceReceiptCommandDetail>(VOICE_RECEIPT_COMMAND_EVENT, {
          detail: { command: decision.action, receiptId: decision.receiptId },
        }))
      } else if (!["no_utterance", "no_receipt", "not_an_answer"].includes(decision.reason)) {
        // A yes or no was heard and deliberately not acted on. Worth a trace:
        // it is exactly what the owner will ask about after a test.
        trace("voice_audio_event", { event: "voice_answer_ignored" }, `voice_ignored_${decision.reason}`)
      }
      clearResponseWatchdog()
      nudgedRef.current = false
      setPhase("listening")
      tryDeferredReconnectRef.current()
    }

    if (message.goAway) {
      const remaining = durationMilliseconds(message.goAway.timeLeft)
      pendingReconnectRef.current = { cause: "go_away", failedSession: live, generation }
      if (pendingReconnectTimerRef.current !== null) window.clearTimeout(pendingReconnectTimerRef.current)
      pendingReconnectTimerRef.current = window.setTimeout(() => {
        pendingReconnectTimerRef.current = null
        const deferred = pendingReconnectRef.current
        if (!deferred) return
        if (
          resumptionHandleRef.current
          && !generationInProgressRef.current
          && inFlightToolCallsRef.current.size === 0
        ) {
          tryDeferredReconnectRef.current()
          return
        }
        pendingReconnectRef.current = null
        void failConversation(
          t("connectionLost"),
          "gemini_resumption_checkpoint_timeout",
          "go_away_checkpoint_timeout",
          deferred.generation,
        )
      }, Math.max(0, (remaining ?? TOOL_TIMEOUT_MS) - GO_AWAY_SAFETY_MARGIN_MS))
      tryDeferredReconnectRef.current()
    }
  }, [
    armAssistantSilenceTimer,
    armResponseWatchdog,
    armUtteranceWatchdog,
    clearAssistantSilenceTimer,
    clearResponseWatchdog,
    clearUtteranceWatchdog,
    failConversation,
    markFirstAudio,
    runToolCalls,
    t,
    trace,
  ])

  /**
   * Озвучка голосом линии для этого разговора. Звук идёт в тот же
   * проигрыватель, что и голос модели, поэтому перебивание, «доиграло» и
   * защита подтверждения голосом от эха работают как прежде.
   */
  const createSpeechRelay = useCallback((voiceSessionId: string) => {
    const post = (samples: Float32Array) => {
      audioPipelineRef.current?.playbackNode.port.postMessage(
        { type: "audio", samples, generation: generationRef.current },
        [samples.buffer],
      )
    }
    const speaking = () => {
      if (!playbackActiveRef.current) markFirstAudio()
      playbackActiveRef.current = true
      confirmationGateRef.current.setAssistantSpeaking(true, Date.now())
      setIsSpeaking(true)
    }
    return new SpeechRelay({
      voiceSessionId,
      play: post,
      onAudio: speaking,
      onFallback: (heardAny) => {
        // Озвучка не ответила: до конца хода — голос модели. Если голосом
        // линии в этом ходе ещё ничего не прозвучало, ход играется с начала.
        trace("voice_audio_event", { event: "speech_relay_fallback" }, heardAny ? "relay_fallback_mid" : "relay_fallback")
        nativeVoiceThisTurnRef.current = true
        const pending = nativeTurnAudioRef.current
        nativeTurnAudioRef.current = []
        if (!heardAny && pending.length > 0) {
          speaking()
          for (const samples of pending) post(samples)
        }
      },
    })
  }, [markFirstAudio, trace])

  const prepareAudio = useCallback(async (
    stream: MediaStream,
    generation: number,
  ): Promise<AudioPipeline> => {
    const captureContext = new AudioContext({ sampleRate: GEMINI_INPUT_SAMPLE_RATE })
    const playbackContext = new AudioContext({ sampleRate: GEMINI_OUTPUT_SAMPLE_RATE })
    await Promise.all([
      captureContext.audioWorklet.addModule(GEMINI_CAPTURE_WORKLET_URL),
      playbackContext.audioWorklet.addModule(GEMINI_PLAYBACK_WORKLET_URL),
    ])
    await Promise.all([captureContext.resume(), playbackContext.resume()])
    const source = captureContext.createMediaStreamSource(stream)
    const captureNode = new AudioWorkletNode(captureContext, "gemini-live-capture", {
      processorOptions: { targetSampleRate: GEMINI_INPUT_SAMPLE_RATE },
    })
    const playbackNode = new AudioWorkletNode(playbackContext, "gemini-live-playback", {
      processorOptions: {
        sourceSampleRate: GEMINI_OUTPUT_SAMPLE_RATE,
        maxBufferedSeconds: PLAYBACK_BUFFER_SECONDS,
        generation,
      },
    })
    const silentGain = captureContext.createGain()
    silentGain.gain.value = 0
    source.connect(captureNode)
    captureNode.connect(silentGain)
    silentGain.connect(captureContext.destination)
    playbackNode.connect(playbackContext.destination)

    captureNode.port.onmessage = (event) => {
      if (generationRef.current !== generation || !sessionRef.current) return
      if (event.data?.type === "audio" && event.data.samples instanceof Float32Array) {
        if (reconnectingRef.current) {
          if (confirmedSpeechActiveRef.current) lostSpeechDuringReconnectRef.current = true
          return
        }
        try {
          liveSessionRef.current?.sendRealtimeInput({
            audio: {
              data: pcm16ToBase64(event.data.samples),
              mimeType: `audio/pcm;rate=${GEMINI_INPUT_SAMPLE_RATE}`,
            },
          })
        } catch {
          // onerror/onclose owns terminal transport handling.
        }
      } else if (event.data?.type === "signal_activity") {
        // A local RMS threshold detects loud input, not speech. Music,
        // ringtones, and office noise may all reach this path, so it is only a
        // visual hint. Provider-confirmed transcript/interruption events own
        // turn state, watchdogs, and playback interruption.
        setSignalActive(event.data.active === true)
        trace(
          "voice_audio_event",
          { event: event.data.active === true ? "local_signal_started" : "local_signal_finished" },
          event.data.active === true ? "local_signal_started" : "local_signal_finished",
        )
      }
    }
    playbackNode.port.onmessage = (event) => {
      if (generationRef.current !== generation || event.data?.generation !== generation) return
      if (event.data?.type === "drained") {
        playbackActiveRef.current = false
        confirmationGateRef.current.setAssistantSpeaking(false, Date.now())
        setIsSpeaking(false)
        trace("voice_audio_event", { event: "playback_drained" }, "playback_drained")
      }
      if (event.data?.type === "overflow") {
        // The playback buffer grows with the answer, so this now means ten
        // minutes of speech never drained — a broken stream, not a long reply.
        // The tail is dropped; the conversation continues. Ending the call here
        // is exactly what cut a detailed analytics answer off mid-sentence.
        trace("voice_gemini_error", { code: "playback_overflow" }, "tail_dropped")
      }
    }
    playbackNode.port.postMessage({ type: "reset", generation })
    return { captureContext, playbackContext, captureNode, playbackNode, source, silentGain }
  }, [trace])

  const connectGemini = useCallback(async (
    credential: TokenInfo,
    generation: number,
    resumeHandle?: string,
  ): Promise<GeminiLiveSession> => {
    const { GoogleGenAI } = await import("@google/genai")
    const ai = new GoogleGenAI({
      apiKey: credential.token,
      httpOptions: { apiVersion: credential.apiVersion },
    })
    let connected: GeminiLiveSession | null = null
    let rejectBeforeSetup: ((reason: Error) => void) | null = null
    const failedBeforeSetup = new Promise<never>((_resolve, reject) => {
      rejectBeforeSetup = reject
    })
    const connectPromise = ai.live.connect({
      model: credential.model,
      config: { sessionResumption: resumeHandle ? { handle: resumeHandle } : {} },
      callbacks: {
        onopen: () => {},
        onmessage: (message) => {
          if (connected) handleGeminiMessage(message, connected, generation)
        },
        onerror: () => {
          if (connected) reconnectGeminiRef.current("socket_error", connected, generation)
          else rejectBeforeSetup?.(new Error("Gemini Live errored before setupComplete"))
        },
        onclose: () => {
          if (connected) reconnectGeminiRef.current("socket_closed", connected, generation)
          else rejectBeforeSetup?.(new Error("Gemini Live closed before setupComplete"))
        },
      },
    })
    // The SDK resolves only after setupComplete, but provider close/error does
    // not reject that promise. Race it explicitly and close a session that
    // resolves after our bounded timeout so no orphan socket survives.
    let timeoutId: number | null = null
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error("Gemini Live setupComplete timed out")),
        LIVE_CONNECT_TIMEOUT_MS,
      )
    })
    try {
      connected = await Promise.race([connectPromise, failedBeforeSetup, timedOut])
      return connected
    } catch (error) {
      void connectPromise.then((late) => late.close()).catch(() => {})
      throw error
    } finally {
      rejectBeforeSetup = null
      if (timeoutId !== null) window.clearTimeout(timeoutId)
    }
  }, [handleGeminiMessage])

  const reconnectGemini = useCallback((
    cause: string,
    failedSession: GeminiLiveSession,
    generation: number,
  ) => {
    if (
      generationRef.current !== generation
      || !sessionRef.current
      || liveSessionRef.current !== failedSession
      || reconnectingRef.current
    ) return
    const credential = credentialRef.current
    const handle = resumptionHandleRef.current
    if (
      !credential
      || !handle
      || generationInProgressRef.current
      || inFlightToolCallsRef.current.size > 0
      || reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS
    ) {
      void failConversation(t("connectionLost"), "gemini_reconnect_exhausted", cause, generation)
      return
    }
    reconnectingRef.current = true
    pendingReconnectRef.current = null
    if (pendingReconnectTimerRef.current !== null) window.clearTimeout(pendingReconnectTimerRef.current)
    pendingReconnectTimerRef.current = null
    reconnectAttemptsRef.current += 1
    if (confirmedSpeechActiveRef.current) lostSpeechDuringReconnectRef.current = true
    clearResponseWatchdog()
    if (!playbackActiveRef.current) {
      setPhase("processing")
    }
    void connectGemini(credential, generation, handle).then((resumed) => {
      if (generationRef.current !== generation || !sessionRef.current) {
        resumed.close()
        return
      }
      const previous = liveSessionRef.current
      liveSessionRef.current = resumed
      reconnectingRef.current = false
      reconnectAttemptsRef.current = 0
      lastActivityRef.current = Date.now()
      if (previous !== resumed) {
        try { previous?.close() } catch { /* old socket is already closing */ }
      }
      setActive(true)
      setPhase(confirmedSpeechActiveRef.current
        ? "user_speaking"
        : playbackActiveRef.current
          ? "responding"
          : "listening")
      flushPendingToolResponsesRef.current(generation)
      if (lostSpeechDuringReconnectRef.current && !confirmedSpeechActiveRef.current) {
        lostSpeechDuringReconnectRef.current = false
        resumed.sendRealtimeInput({
          text: "The connection briefly interrupted the user's speech. Apologize in the current language and ask them to repeat only their last sentence.",
        })
        setPhase("processing")
        armResponseWatchdog()
      }
    }).catch(() => {
      reconnectingRef.current = false
      if (generationRef.current !== generation || !sessionRef.current) return
      if (reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS) {
        window.setTimeout(() => reconnectGeminiRef.current(cause, failedSession, generation), 250)
        return
      }
      void failConversation(t("connectionLost"), "gemini_reconnect_failed", cause, generation)
    })
  }, [armResponseWatchdog, clearResponseWatchdog, connectGemini, failConversation, t])
  reconnectGeminiRef.current = reconnectGemini

  const tryDeferredReconnect = useCallback(() => {
    const deferred = pendingReconnectRef.current
    if (
      !deferred
      || !resumptionHandleRef.current
      || generationInProgressRef.current
      || inFlightToolCallsRef.current.size > 0
    ) return
    pendingReconnectRef.current = null
    if (pendingReconnectTimerRef.current !== null) window.clearTimeout(pendingReconnectTimerRef.current)
    pendingReconnectTimerRef.current = null
    reconnectGeminiRef.current(deferred.cause, deferred.failedSession, deferred.generation)
  }, [])
  tryDeferredReconnectRef.current = tryDeferredReconnect

  const start = useCallback(async (continuation?: Continuation) => {
    const generation = generationRef.current + 1
    generationRef.current = generation
    setError(null)
    setNotice(null)
    setStarting(true)
    // Set only where the microphone is actually asked for. The try below wraps
    // the whole start sequence - session row, provider token, websocket,
    // worklets - and any of those can fail for reasons that have nothing to do
    // with the microphone.
    let micProblem: MicrophoneProblem | null = null
    try {
      const started = await withDeadline(async (signal) => {
        const response = await fetch("/api/v1/ai/voice/session", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "x-locale": locale },
          body: "{}",
          signal,
        })
        const body = await response.json()
        if (!response.ok) throw Object.assign(new Error("session rejected"), { body })
        return (body as { data: SessionInfo }).data
      })
      if (generationRef.current !== generation) {
        void settleVoiceSession(started, Date.now(), "start_cancelled")
        return
      }
      sessionRef.current = started
      // The budget follows the server's own ceiling. A looser client budget
      // never fires: the server refuses first, and that refusal used to end
      // the conversation as "lost the link to CRM data".
      toolBudgetRef.current = createVoiceToolBudget(
        typeof started.maxToolCalls === "number" && started.maxToolCalls > 0
          ? { ...VOICE_TOOL_BUDGET, callsPerSession: Math.min(VOICE_TOOL_BUDGET.callsPerSession, started.maxToolCalls) }
          : VOICE_TOOL_BUDGET,
      )
      setSession(started)
      startedAtRef.current = Date.now()
      liveUsageRef.current = EMPTY_LIVE_USAGE
      lastActivityRef.current = Number.POSITIVE_INFINITY
      failureStreakRef.current = 0

      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
      } catch (caught) {
        // Diagnosed here rather than in the outer handler, because only here is
        // the microphone provably the thing that failed. The insecure-context
        // branch in particular has to see the failure of THIS call: on an
        // http:// page navigator.mediaDevices is absent, so the throw is a
        // TypeError with no error name to recognise, and applying that test to
        // any other failure reported a provider timeout as "this page is not
        // served over https".
        micProblem = diagnoseMicrophoneFailure(caught, await readMicrophoneEnvironment())
        throw caught
      }
      if (generationRef.current !== generation || sessionRef.current !== started) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      const microphoneTrack = stream.getAudioTracks()[0]
      if (microphoneTrack) {
        const processing = readMicrophoneProcessingSnapshot(microphoneTrack)
        trace("voice_audio_settings", {}, microphoneProcessingTrace(processing))
        // Only "off" earns the warning. "unknown" is the common answer from
        // browsers that do not report the setting back, and warning on it
        // would cry wolf on every Safari session.
        setNoiseSuppressionOff(processing.noiseSuppression.applied === "off")
      }
      startMicMeter(stream)

      const credential = await withDeadline(async (signal) => {
        const response = await fetch("/api/v1/ai/voice/session/token", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          // The mode is minted into the token, so it is fixed for the life of
          // this session: the browser cannot raise its own privileges later.
          body: JSON.stringify({ voiceSessionId: started.voiceSessionId, audioMode: modeRef.current }),
          signal,
        })
        const body = await response.json()
        if (!response.ok) throw new Error("Gemini token mint failed")
        return (body as { data: TokenInfo }).data
      })
      if (generationRef.current !== generation || sessionRef.current !== started) return

      credentialRef.current = credential
      resumptionHandleRef.current = null
      reconnectAttemptsRef.current = 0
      const connected = await connectGemini(credential, generation)
      if (generationRef.current !== generation || sessionRef.current !== started) {
        connected.close()
        return
      }
      liveSessionRef.current = connected
      await withDeadline(async (signal) => {
        const response = await fetch("/api/v1/ai/voice/session/connected", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            voiceSessionId: started.voiceSessionId,
            connectionId: credential.connectionId,
          }),
          signal,
        })
        if (!response.ok) throw new Error("Gemini connection confirmation failed")
      })
      const pipeline = await prepareAudio(stream, generation)
      if (generationRef.current !== generation || sessionRef.current !== started) {
        await Promise.all([pipeline.captureContext.close(), pipeline.playbackContext.close()])
        connected.close()
        return
      }
      audioPipelineRef.current = pipeline
      if (started.speechRelay) speechRelayRef.current = createSpeechRelay(started.voiceSessionId)
      lastActivityRef.current = Date.now()
      setActive(true)
      setPhase("processing")
      resumeLinesRef.current = continuation ? [...continuation.lines] : []
      assistantTurnTextRef.current = ""
      userTurnTextRef.current = ""
      silencedTurnRef.current = false
      if (continuation) {
        // Продолжение, а не новый разговор: модели — что говорили до разрыва,
        // человеку — строка, почему помощник сам ожил.
        connected.sendRealtimeInput({
          text: continuationInstruction(continuation.why, continuation.lines, voiceLanguage(locale)),
        })
        armResponseWatchdog()
        setNotice(continuation.why === "reload" ? t("resumedAfterReload") : t("modeChanged"))
        return
      }
      // Здороваться — раз в день, а не на каждом нажатии (владелец 2026-11-09:
      // «каждый раз после нажатия… начинает здороваться, это триггерит»).
      // Повторный запуск в тот же день сразу слушает.
      if (shouldGreetToday()) {
        connected.sendRealtimeInput({
          text: `Greet the user briefly in ${voiceLanguage(locale)}${started.firstName ? ` and address them as ${started.firstName}` : ""}.`,
        })
        armResponseWatchdog()
      } else {
        setPhase("listening")
      }
    } catch (caught) {
      if (generationRef.current !== generation) return
      const providerBody = (caught as { body?: { error?: unknown } } | null)?.body
      const stopPromise = stop("start_failed")
      if (generationRef.current === generation + 1 && !sessionRef.current) {
        const message = providerBody?.error === "Voice budget exhausted"
          ? t("budgetExhausted")
          : micProblem
            ? t(microphoneMessageKey(micProblem))
            : t("startFailed")
        setError(message)
        setStarting(false)
      }
      await stopPromise.catch(() => {})
    } finally {
      if (generationRef.current === generation) setStarting(false)
    }
  }, [armResponseWatchdog, connectGemini, createSpeechRelay, locale, prepareAudio, startMicMeter, stop, t, trace])

  useEffect(() => {
    if (!session) return
    const generation = generationRef.current
    const isCurrent = () => generationRef.current === generation && sessionRef.current?.voiceSessionId === session.voiceSessionId
    const heartbeat = window.setInterval(() => {
      if (!isCurrent()) return
      void fetch("/api/v1/ai/voice/session/heartbeat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceSessionId: session.voiceSessionId }),
      }).then((response) => {
        if (response.status === 409 && isCurrent()) void stop("server_closed", t("connectionLost"))
      }).catch(() => {})
      if (failureStreakRef.current >= 2 && isCurrent()) void stop("tool_failures", t("crmUnreachable"))
    }, session.heartbeatIntervalSeconds * 1000)
    const ceiling = window.setTimeout(() => {
      if (isCurrent()) void stop("max_duration", t("sessionLimit"))
    }, session.maxSessionSeconds * 1000)
    const idle = window.setInterval(() => {
      if (!isCurrent() || confirmedSpeechActiveRef.current) return
      if (Date.now() - lastActivityRef.current >= IDLE_STOP_MS) void stop("idle", t("idleStopped"))
    }, IDLE_CHECK_MS)
    return () => {
      window.clearInterval(heartbeat)
      window.clearTimeout(ceiling)
      window.clearInterval(idle)
    }
  }, [session, stop, t])

  // Owner, 2026-09-21: after a change or a creation the record opens, so the
  // user sees whether everything is right. On the record's own page it is
  // re-read instead — its data lives in the browser, a refresh would not reach it.
  const showResultRef = useRef<(detail: VoiceReceiptOutcomeDetail) => void>(() => {})
  useEffect(() => {
    showResultRef.current = (detail) => {
      const { entityType, entityId } = detail
      if (detail.kind !== "succeeded" || !entityId) return
      if (entityType !== "task" && entityType !== "lead" && entityType !== "deal" && entityType !== "phone_order") return
      const href = voiceResultHref(entityType, entityId)
      if (pathname === href) {
        window.dispatchEvent(new CustomEvent<VoiceRecordChangedDetail>(VOICE_RECORD_CHANGED_EVENT, {
          detail: { entityType, entityId },
        }))
      } else {
        router.push(href)
      }
    }
  }, [pathname, router])

  // Voice confirmation: the receipt surface says which draft is waiting for an
  // answer, and reports how it ended so the model can say it out loud.
  useEffect(() => {
    const onState = (event: Event) => {
      const detail = (event as CustomEvent<VoiceReceiptStateDetail>).detail
      confirmationGateRef.current.setPendingReceipt(detail?.receiptId ?? null, Date.now())
    }
    const onOutcome = (event: Event) => {
      const detail = (event as CustomEvent<VoiceReceiptOutcomeDetail>).detail
      if (detail) showResultRef.current(detail)
      const live = liveSessionRef.current
      if (!detail || !live || !sessionRef.current) return
      try { live.sendRealtimeInput({ text: voiceOutcomeMessage(detail) }) } catch { /* socket closing */ }
    }
    window.addEventListener(VOICE_RECEIPT_STATE_EVENT, onState)
    window.addEventListener(VOICE_RECEIPT_OUTCOME_EVENT, onOutcome)
    return () => {
      window.removeEventListener(VOICE_RECEIPT_STATE_EVENT, onState)
      window.removeEventListener(VOICE_RECEIPT_OUTCOME_EVENT, onOutcome)
    }
  }, [])

  const armedOnce = useRef(false)
  useEffect(() => {
    if (!autoStart || armedOnce.current) return
    armedOnce.current = true
    // Разговор, оборванный перезагрузкой этой вкладки, продолжается сам. Читает
    // запись только кнопка в шапке: консоль страницы /ai/voice не включается сама.
    const pending = variant === "orb" ? takeConsoleResume(tabStorage(), Date.now()) : null
    if (pending) {
      setAudioMode(pending.audioMode)
      modeRef.current = pending.audioMode
      const continuation: Continuation = { why: "reload", lines: pending.lines }
      if (audioCanStartWithoutGesture()) {
        void start(continuation)
      } else {
        pendingContinuationRef.current = continuation
        setAwaitingTap(true)
      }
      return
    }
    void start()
  }, [autoStart, start, variant])

  /** «Продолжить» после перезагрузки: нажатие и есть то, что разрешает звук. */
  const continueAfterReload = useCallback(() => {
    const continuation = pendingContinuationRef.current
    pendingContinuationRef.current = null
    setAwaitingTap(false)
    void start(continuation ?? undefined)
  }, [start])

  /**
   * Сменить, можно ли перебивать голосом, посреди разговора.
   *
   * Режим зашит в токен разговора (браузер не повышает себе права), поэтому
   * смена — это новое соединение. Человек этого не замечает: разговор
   * продолжается с последними репликами, как после перезагрузки.
   */
  const switchAudioMode = useCallback(async (next: VoiceAudioMode) => {
    chooseAudioMode(next)
    if (!sessionRef.current) return
    const lines = withPendingTurn(resumeLinesRef.current, assistantTurnTextRef.current, userTurnTextRef.current)
    await stop("mode_change").catch(() => {})
    void start({ why: "mode_change", lines })
  }, [chooseAudioMode, start, stop])

  /**
   * «Хватит» — оборвать ответ, не заканчивая разговор.
   *
   * Нужно прежде всего в режиме «не перебивать голосом»: там голос человека
   * ответ не останавливает. Остаток этого хода не звучит; модель договаривает
   * его про себя, и следующий ответ уже слышен.
   */
  const silenceAssistant = useCallback(() => {
    const generation = generationRef.current
    silencedTurnRef.current = true
    audioPipelineRef.current?.playbackNode.port.postMessage({ type: "interrupt", generation })
    speechRelayRef.current?.interrupt()
    nativeTurnAudioRef.current = []
    playbackActiveRef.current = false
    confirmationGateRef.current.setAssistantSpeaking(false, Date.now())
    setIsSpeaking(false)
    setPhase("listening")
    trace("voice_audio_event", { event: "user_silenced" }, "user_silenced")
  }, [trace])

  useEffect(() => {
    const tearDown = () => {
      generationRef.current += 1
      const current = sessionRef.current
      sessionRef.current = null
      closeMedia()
      if (!current) return
      const elapsedSeconds = Math.ceil((Date.now() - startedAtRef.current) / 1000)
      const accepted = navigator.sendBeacon?.(
        "/api/v1/ai/voice/session/end",
        new Blob([JSON.stringify({
          voiceSessionId: current.voiceSessionId,
          elapsedSeconds,
          reason: "page_unload",
          usage: liveUsageRef.current,
        })], { type: "application/json" }),
      )
      if (accepted !== true) void settleVoiceSession(current, startedAtRef.current, "page_unload", liveUsageRef.current)
    }
    // Страница уходит посреди разговора (перезагрузка, деплой, ссылка мимо
    // роутера) — запомнить, с чем продолжить. Только здесь, а не при снятии
    // компонента: снимается он при выходе из аккаунта, и там продолжать нельзя.
    const leavePage = () => {
      if (sessionRef.current) {
        const lines = withPendingTurn(resumeLinesRef.current, assistantTurnTextRef.current, userTurnTextRef.current)
        saveConsoleResume(tabStorage(), { savedAt: Date.now(), lines, audioMode: modeRef.current })
      }
      tearDown()
    }
    window.addEventListener("pagehide", leavePage)
    return () => {
      window.removeEventListener("pagehide", leavePage)
      tearDown()
    }
  }, [closeMedia])

  // Строка «продолжаю разговор» посреди живого разговора: видна несколько
  // секунд, потом под кнопкой снова только состояние.
  useEffect(() => {
    if (!active || !notice) return
    const timer = window.setTimeout(() => setNotice(null), 6_000)
    return () => window.clearTimeout(timer)
  }, [active, notice])

  const hearingSignal = phase === "user_speaking" || (phase === "listening" && signalActive)
  const label = awaitingTap
    ? t("resumeTap")
    : error
    ? error
    : starting
      ? t("connecting")
      : !active
        ? notice ?? t("idle")
        : isSpeaking
          ? t("speaking")
          : hearingSignal
            ? t("hearing")
            : phase === "processing" || phase === "responding"
              ? t("processing")
              : t("listening")

  if (variant === "orb") {
    const tone = error
      ? "bg-destructive shadow-destructive/40"
      : starting || awaitingTap
        ? "bg-amber-500 shadow-amber-500/40"
        : !active
          // Готов к разговору — цветом CRM, а не серым: серый кружок в шапке
          // владелец не замечал (2026-11-09: «сделай более заметной»).
          ? "bg-primary shadow-primary/30"
          : isSpeaking
            ? "bg-primary shadow-primary/50"
            : hearingSignal
              ? "bg-sky-500 shadow-sky-500/50"
              : phase === "processing" || phase === "responding"
                ? "bg-amber-500 shadow-amber-500/40"
                : "bg-emerald-500 shadow-emerald-500/50"
    const inline = Boolean(orbPortalTarget)
    // Пока идёт разговор, под кнопкой всегда есть две кнопки со словами — режим
    // перебивания и «Хватит», — поэтому строка под ней видна и без сообщения.
    const showInlineMessage = Boolean(
      error || notice || micSilent || transcriptionWarning || noiseSuppressionOff || active || awaitingTap,
    )
    const orbControl = (
      <div
        ref={orbControlRef}
        className={inline
          ? "relative flex shrink-0 flex-col items-center"
          : "fixed bottom-24 right-6 z-50 flex flex-col items-center gap-2"}
      >
        <button
          type="button"
          onClick={() => void (awaitingTap
            ? continueAfterReload()
            : starting || sessionRef.current ? stop("user") : start())}
          data-testid="voice-assistant-launcher"
          data-placement={inline ? "inline" : "floating"}
          aria-label={label}
          title={label}
          className={`relative flex items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${inline ? "h-9" : "h-14 w-14"}`}
        >
          {active && isSpeaking && <span className={`absolute inset-0 animate-ping rounded-full ${tone} opacity-40`} />}
          <span className={[
            "relative flex items-center justify-center rounded-full text-white shadow-lg transition-colors duration-300",
            // В шапке — кнопка со словом: значок без подписи не читается.
            inline ? "h-9 gap-1.5 px-3.5 text-sm font-semibold shadow-sm" : "h-14 w-14",
            tone,
            starting || awaitingTap ? "animate-pulse" : "",
          ].join(" ")}>
            <Mic className={inline ? "h-4 w-4" : "h-5 w-5"} />
            {inline && (
              <span data-testid="voice-assistant-launcher-label">
                {awaitingTap ? t("orbResume") : active || starting ? t("orbStop") : t("orbLabel")}
              </span>
            )}
          </span>
        </button>
        {(error || notice || active || micSilent || transcriptionWarning || noiseSuppressionOff || awaitingTap) && (() => {
          const tone = error ? "bg-destructive text-destructive-foreground" : "bg-background text-muted-foreground"
          const statusText = (
            <>
              <span className="block">{label}</span>
              {!error && active && notice && <span className="mt-0.5 block max-w-[15rem] text-foreground">{notice}</span>}
              {!error && lastTranscript && <span data-sentry-mask className="mt-0.5 block max-w-[15rem] truncate text-foreground">{t("heard", { text: lastTranscript })}</span>}
              {!error && micSilent && <span className="mt-0.5 block max-w-[15rem] text-amber-700 dark:text-amber-300">{t("micSilent")}</span>}
              {!error && noiseSuppressionOff && <span className="mt-0.5 block max-w-[15rem] text-amber-700 dark:text-amber-300">{t("noiseSuppressionOff")}</span>}
              {!error && transcriptionWarning && <span className="mt-0.5 block max-w-[15rem] text-amber-700 dark:text-amber-300">{t("transcriptionUnavailable")}</span>}
              {active && !error && (
                <span className="mt-1 flex flex-wrap items-center justify-center gap-1" data-testid="voice-orb-controls">
                  {isSpeaking && (
                    <button
                      type="button"
                      onClick={silenceAssistant}
                      data-testid="voice-silence-assistant"
                      className="rounded border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      {t("silenceAssistant")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void switchAudioMode(audioMode === "noisy" ? "auto" : "noisy")}
                    data-testid="voice-orb-audio-mode"
                    data-mode={audioMode}
                    className="rounded border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    {audioMode === "noisy" ? t("allowVoiceInterrupt") : t("blockVoiceInterrupt")}
                  </button>
                </span>
              )}
            </>
          )
          // In-flow placement: the visible line is portalled under the button
          // (see VoiceInlineStatus); a quiet "listening" state stays sr-only.
          if (inline && showInlineMessage) {
            return (
              <VoiceInlineStatus className={`w-64 max-w-[calc(100vw-2rem)] rounded-md px-2 py-1 text-center text-[11px] leading-tight shadow-sm ${tone}`}>
                {statusText}
              </VoiceInlineStatus>
            )
          }
          return (
            <span className={`${inline ? "sr-only" : "max-w-[16rem] rounded-md px-2 py-1 text-center text-[11px] leading-tight shadow-sm"} ${tone}`} aria-live="polite">
              {statusText}
            </span>
          )
        })()}
        <VoiceReceiptSurface
          voiceSessionId={session?.voiceSessionId ?? null}
          anchorRef={orbControlRef}
        />
      </div>
    )
    if (orbPortalTarget) return createPortal(orbControl, orbPortalTarget)
    if (!showFloatingOrb) return null
    return orbControl
  }

  return (
    <div className="flex flex-col items-center gap-6">
      <div className={[
        "flex h-32 w-32 items-center justify-center rounded-full border-4 transition-colors",
        active
          ? isSpeaking
            ? "border-primary bg-primary/10 animate-pulse"
            : hearingSignal
              ? "border-sky-500 bg-sky-500/10"
              : phase === "processing" || phase === "responding"
                ? "border-amber-500 bg-amber-500/10 animate-pulse"
                : "border-emerald-500 bg-emerald-500/10"
          : "border-muted bg-muted/30",
      ].join(" ")} aria-live="polite">
        <span className="text-sm font-medium">{label}</span>
      </div>
      {lastTranscript && active && <p data-sentry-mask className="max-w-md text-center text-sm text-muted-foreground">{t("heard", { text: lastTranscript })}</p>}
      {micSilent && active && <p className="max-w-md text-center text-xs text-amber-700 dark:text-amber-300">{t("micSilent")}</p>}
      {transcriptionWarning && active && <p className="max-w-md text-center text-xs text-amber-700 dark:text-amber-300">{t("transcriptionUnavailable")}</p>}
      {noiseSuppressionOff && active && <p className="max-w-md text-center text-xs text-amber-700 dark:text-amber-300">{t("noiseSuppressionOff")}</p>}

      <fieldset className="flex flex-col items-center gap-2" data-testid="voice-audio-mode">
        <legend className="sr-only">{t("audioMode.legend")}</legend>
        <div className="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label={t("audioMode.legend")}>
          {(["auto", "noisy"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={audioMode === mode}
              data-testid={`voice-audio-mode-${mode}`}
              onClick={() => chooseAudioMode(mode)}
              className={[
                "h-11 rounded-md px-4 text-sm font-medium outline-none transition-colors",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                audioMode === mode
                  ? "crm-choice-selected "
                  : "text-muted-foreground hover:text-foreground",
              ].join(" ")}
            >
              {t(`audioMode.${mode}`)}
            </button>
          ))}
        </div>
        <p className="max-w-md text-center text-xs text-muted-foreground">
          {t(`audioMode.${audioMode}Hint`)}
          {active ? ` ${t("audioMode.restartNeeded")}` : ""}
        </p>
      </fieldset>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!error && notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      <VoiceReceiptSurface voiceSessionId={session?.voiceSessionId ?? null} />
      {!active ? (
        <Button onClick={() => void (starting || sessionRef.current ? stop("user") : start())} size="lg">
          {starting || sessionRef.current ? t("stop") : t("start")}
        </Button>
      ) : (
        <Button onClick={() => void stop("user")} variant="secondary" size="lg">{t("stop")}</Button>
      )}
    </div>
  )
}

export function VoiceConsole({
  variant = "page",
  autoStart = false,
  showFloatingOrb = true,
  orbPortalTarget = null,
}: {
  variant?: Variant
  autoStart?: boolean
  showFloatingOrb?: boolean
  orbPortalTarget?: HTMLElement | null
}) {
  return (
    <ConsoleInner
      variant={variant}
      autoStart={autoStart}
      showFloatingOrb={showFloatingOrb}
      orbPortalTarget={orbPortalTarget}
    />
  )
}
