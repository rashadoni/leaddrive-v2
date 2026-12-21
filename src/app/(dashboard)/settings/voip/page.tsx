"use client"

import Link from "next/link"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { VoiceNumbersList } from "@/components/voip/voice-numbers-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import {
  ArrowRight, CheckCircle, ChevronDown, Copy, Download, Lightbulb, Loader2, MessageCircle, RefreshCw, RotateCcw, Save, Search,
  TestTube, X, XCircle,
} from "lucide-react"
import { PageDescription } from "@/components/page-description"
import { HelpButton } from "@/components/help/help-button"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { VoiceCallingHours } from "@/components/voip/voice-calling-hours"
import { DEFAULT_VOICE_AGENT_PROMPT } from "@/lib/voice-agent/default-prompt"
import { phoneAgentTextFits } from "@/lib/voice-agent/phone-agent/prompt"
import {
  DEFAULT_INBOUND_GREETING,
  DEFAULT_OUTBOUND_GREETING,
  DEFAULT_RINGS_BEFORE_AI,
  INBOUND_ANSWER_MODES,
  MAX_INBOUND_GREETING_LENGTH,
  MAX_INBOUND_RULES_LENGTH,
  MAX_OUTBOUND_GREETING_LENGTH,
  MAX_RINGS_BEFORE_AI,
  MIN_RINGS_BEFORE_AI,
  clampRingsBeforeAi,
  deriveVoiceAgentMode,
  type InboundAnswerMode,
} from "@/lib/voip/inbound-answer"
import { VoipTileIcon } from "./voip-tile-icon"
import {
  CONNECTION_KEYS, VOIP_WALL_ROWS, changedVoipKeys, foldVoipText, voipTilesFor,
  type VoipValues, type VoipWallCategory, type VoipWallTile,
} from "./voip-wall"

type Provider = "twilio" | "threecx" | "asterisk" | "custom-sip"
type SipTransport = "udp" | "tcp" | "tls" | "wss"
type VoiceAgentMode = "inbound" | "outbound" | "both"

const RING_CHOICES = Array.from(
  { length: MAX_RINGS_BEFORE_AI - MIN_RINGS_BEFORE_AI + 1 },
  (_, index) => MIN_RINGS_BEFORE_AI + index,
)

type ChannelSettings = {
  provider?: Provider
  recordCalls?: boolean
  accountSid?: string
  authToken?: string
  twilioNumber?: string
  serverUrl?: string
  extension?: string
  clientId?: string
  apiKey?: string
  webhookSecret?: string
  ariHost?: string
  ariPort?: number | string
  username?: string
  password?: string
  context?: string
  callerExtension?: string
  sipServer?: string
  sipPort?: number | string
  sipDomain?: string
  transport?: SipTransport
  secret?: string
  voiceAgentEnabled?: boolean
  manualLeadAiCallsEnabled?: boolean
  voiceQueueEnabled?: boolean
  voiceAgentMode?: VoiceAgentMode
  voiceAgentPrompt?: string
  voiceAgentKnowledge?: string
  inboundAnswerMode?: InboundAnswerMode
  inboundAiAfterRings?: number
  voiceAgentInboundGreeting?: string
  voiceAgentOutboundGreeting?: string
  voiceAgentInboundRules?: string
  aiCallLeadsEnabled?: boolean
  phoneBookingEnabled?: boolean
  operatorCallAnalysis?: boolean
}

type ChannelConfig = {
  id: string
  isActive?: boolean
  phoneNumber?: string
  settings?: ChannelSettings
  orderLine?: { opening?: string } | null
}

type ChannelsResponse = {
  success?: boolean
  data?: ChannelConfig | null
  error?: string
}

type ThreeCxSetupResponse = {
  success?: boolean
  data?: {
    ready?: boolean
    lookupUrl?: string | null
    journalUrl?: string | null
  }
}

/**
 * 32 hex chars from the Web Crypto RNG. The 3CX lookup/journal endpoints are
 * public (the PBX carries no session) and gated on this value alone, so it has
 * to be long enough to stand on its own.
 */
function generateIntegrationSecret(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")
}

/** What a stored configuration shows on the page; an empty page — no configuration yet — is the same defaults. */
function valuesOfConfig(config: ChannelConfig | null): VoipValues {
  const s = config?.settings || {}
  const p = s.provider || "twilio"
  return {
    provider: p,
    accountSid: p === "twilio" ? s.accountSid || "" : "",
    authToken: p === "twilio" ? s.authToken || "" : "",
    twilioNumber: p === "twilio" ? s.twilioNumber || config?.phoneNumber || "" : "",
    serverUrl: p === "threecx" ? s.serverUrl || "" : "",
    extension: p === "threecx" ? s.extension || "" : "",
    clientId: p === "threecx" ? s.clientId || "" : "",
    apiKey: p === "threecx" ? s.apiKey || "" : "",
    webhookSecret: p === "threecx" ? s.webhookSecret || "" : "",
    ariHost: p === "asterisk" ? s.ariHost || "" : "",
    ariPort: p === "asterisk" ? String(s.ariPort || 8088) : "8088",
    ariUsername: p === "asterisk" ? s.username || "" : "",
    ariPassword: p === "asterisk" ? s.password || "" : "",
    ariContext: p === "asterisk" ? s.context || "from-internal" : "from-internal",
    callerExtension: p === "asterisk" ? s.callerExtension || "" : "",
    sipServer: p === "custom-sip" ? s.sipServer || "" : "",
    sipPort: p === "custom-sip" ? String(s.sipPort || 5060) : "5060",
    sipDomain: p === "custom-sip" ? s.sipDomain || "" : "",
    sipTransport: p === "custom-sip" ? s.transport || "wss" : "wss",
    sipUsername: p === "custom-sip" ? s.username || "" : "",
    sipSecret: p === "custom-sip" ? s.secret || "" : "",
    isActive: Boolean(config?.isActive),
    voiceAgentEnabled: s.voiceAgentEnabled === true,
    inboundAnswerMode: (INBOUND_ANSWER_MODES as readonly string[]).includes(s.inboundAnswerMode ?? "") ? s.inboundAnswerMode as InboundAnswerMode : "human",
    inboundAiAfterRings: clampRingsBeforeAi(s.inboundAiAfterRings),
    inboundGreeting: s.voiceAgentInboundGreeting || "",
    inboundRules: s.voiceAgentInboundRules || "",
    voiceAgentPrompt: s.voiceAgentPrompt || DEFAULT_VOICE_AGENT_PROMPT,
    voiceAgentKnowledge: s.voiceAgentKnowledge || "",
    manualLeadAiCallsEnabled: s.manualLeadAiCallsEnabled === true,
    outboundGreeting: s.voiceAgentOutboundGreeting || "",
    voiceQueueEnabled: s.voiceQueueEnabled === true,
    aiCallLeads: s.aiCallLeadsEnabled === true,
    phoneBooking: s.phoneBookingEnabled === true,
    recordCalls: s.recordCalls || false,
    operatorCallAnalysis: s.operatorCallAnalysis === true,
  }
}

function CopyableUrl({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard blocked — the value stays selectable in the input */
    }
  }

  return (
    <div className="grid gap-1">
      <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" onFocus={e => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1" onClick={copy}>
          {copied ? <CheckCircle className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copyLabel}
        </Button>
      </div>
    </div>
  )
}

export default function VoipSettingsPage() {
  const t = useTranslations("voipSettings")
  useAutoTour("voip")

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)

  const [configId, setConfigId] = useState<string | null>(null)
  const [provider, setProvider] = useState<Provider>("twilio")
  const [recordCalls, setRecordCalls] = useState(false)
  const [isActive, setIsActive] = useState(false)
  const [voiceAgentEnabled, setVoiceAgentEnabled] = useState(false)
  const [manualLeadAiCallsEnabled, setManualLeadAiCallsEnabled] = useState(false)
  const [voiceQueueEnabled, setVoiceQueueEnabled] = useState(false)
  const [inboundAnswerMode, setInboundAnswerMode] = useState<InboundAnswerMode>("human")
  const [inboundAiAfterRings, setInboundAiAfterRings] = useState(DEFAULT_RINGS_BEFORE_AI)
  const [aiCallLeads, setAiCallLeads] = useState(false)
  const [phoneBooking, setPhoneBooking] = useState(false)
  const [operatorCallAnalysis, setOperatorCallAnalysis] = useState(false)
  const [inboundGreeting, setInboundGreeting] = useState("")
  const [inboundRules, setInboundRules] = useState("")
  const [outboundGreeting, setOutboundGreeting] = useState("")
  /** The phone order line stands on this channel: it speaks its own texts, not this page's. */
  const [orderLine, setOrderLine] = useState<{ opening: string } | null>(null)
  const [voiceAgentPrompt, setVoiceAgentPrompt] = useState(DEFAULT_VOICE_AGENT_PROMPT)
  const [voiceAgentKnowledge, setVoiceAgentKnowledge] = useState("")

  // Twilio fields
  const [accountSid, setAccountSid] = useState("")
  const [authToken, setAuthToken] = useState("")
  const [twilioNumber, setTwilioNumber] = useState("")

  // 3CX fields
  const [serverUrl, setServerUrl] = useState("")
  const [extension, setExtension] = useState("")
  const [clientId, setClientId] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [webhookSecret, setWebhookSecret] = useState("")
  const [threeCxUrls, setThreeCxUrls] = useState<{ lookupUrl: string; journalUrl: string } | null>(null)

  // Asterisk fields
  const [ariHost, setAriHost] = useState("")
  const [ariPort, setAriPort] = useState("8088")
  const [ariUsername, setAriUsername] = useState("")
  const [ariPassword, setAriPassword] = useState("")
  const [ariContext, setAriContext] = useState("from-internal")
  const [callerExtension, setCallerExtension] = useState("")

  // Custom SIP fields
  const [sipServer, setSipServer] = useState("")
  const [sipPort, setSipPort] = useState("5060")
  const [sipDomain, setSipDomain] = useState("")
  const [sipTransport, setSipTransport] = useState<SipTransport>("wss")
  const [sipUsername, setSipUsername] = useState("")
  const [sipSecret, setSipSecret] = useState("")

  /** What was loaded or last saved: a tile whose values differ from it is marked, and «Cancel» goes back to it. */
  const [baseline, setBaseline] = useState<VoipValues>(() => valuesOfConfig(null))

  const showValues = useCallback((v: VoipValues) => {
    setProvider(v.provider as Provider)
    setRecordCalls(v.recordCalls)
    setIsActive(v.isActive)
    setVoiceAgentEnabled(v.voiceAgentEnabled)
    setManualLeadAiCallsEnabled(v.manualLeadAiCallsEnabled)
    setVoiceQueueEnabled(v.voiceQueueEnabled)
    setInboundAnswerMode(v.inboundAnswerMode as InboundAnswerMode)
    setInboundAiAfterRings(v.inboundAiAfterRings)
    setAiCallLeads(v.aiCallLeads)
    setPhoneBooking(v.phoneBooking)
    setOperatorCallAnalysis(v.operatorCallAnalysis)
    setInboundGreeting(v.inboundGreeting)
    setInboundRules(v.inboundRules)
    setOutboundGreeting(v.outboundGreeting)
    setVoiceAgentPrompt(v.voiceAgentPrompt)
    setVoiceAgentKnowledge(v.voiceAgentKnowledge)
    setAccountSid(v.accountSid)
    setAuthToken(v.authToken)
    setTwilioNumber(v.twilioNumber)
    setServerUrl(v.serverUrl)
    setExtension(v.extension)
    setClientId(v.clientId)
    setApiKey(v.apiKey)
    setWebhookSecret(v.webhookSecret)
    setAriHost(v.ariHost)
    setAriPort(v.ariPort)
    setAriUsername(v.ariUsername)
    setAriPassword(v.ariPassword)
    setAriContext(v.ariContext)
    setCallerExtension(v.callerExtension)
    setSipServer(v.sipServer)
    setSipPort(v.sipPort)
    setSipDomain(v.sipDomain)
    setSipTransport(v.sipTransport as SipTransport)
    setSipUsername(v.sipUsername)
    setSipSecret(v.sipSecret)
  }, [])

  const loadConfig = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/v1/voip/config", { cache: "no-store" })
      const data = await res.json() as ChannelsResponse
      const config = data.success ? data.data ?? null : null
      if (config) {
        setConfigId(config.id)
        setOrderLine(typeof config.orderLine?.opening === "string" ? { opening: config.orderLine.opening } : null)
        const loaded = valuesOfConfig(config)
        showValues(loaded)
        setBaseline(loaded)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [showValues])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  // The lookup/journal URLs embed the saved secret, so they are built server-side
  // and only exist once the config has been persisted.
  const loadThreeCxUrls = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/calls/threecx/setup")
      const data = await res.json() as ThreeCxSetupResponse
      const info = data.success ? data.data : null
      setThreeCxUrls(
        info?.ready && info.lookupUrl && info.journalUrl
          ? { lookupUrl: info.lookupUrl, journalUrl: info.journalUrl }
          : null,
      )
    } catch {
      setThreeCxUrls(null)
    }
  }, [])

  useEffect(() => {
    if (provider === "threecx" && configId) {
      loadThreeCxUrls()
    } else {
      setThreeCxUrls(null)
    }
  }, [provider, configId, loadThreeCxUrls])

  const voiceAgentPromptMissing = voiceAgentEnabled && !voiceAgentPrompt.trim()
  // On the order line's channel only an outgoing call reads these texts. A missing one is still asked for.
  const showAgentTexts = !orderLine || manualLeadAiCallsEnabled || inboundAnswerMode === "human" || voiceAgentPromptMissing
  // The server refuses the same text (phoneAgentTextFits): said here, before the save fails.
  const phoneBookingTextTooLong = !phoneAgentTextFits({
    provider: "asterisk", voiceAgentEnabled: true, inboundAnswerMode,
    voiceAgentPrompt: voiceAgentPrompt.trim(), voiceAgentKnowledge: voiceAgentKnowledge.trim(),
    voiceAgentInboundRules: inboundRules.trim(),
  })

  const current: VoipValues = {
    provider, accountSid, authToken, twilioNumber, serverUrl, extension, clientId, apiKey, webhookSecret,
    ariHost, ariPort, ariUsername, ariPassword, ariContext, callerExtension,
    sipServer, sipPort, sipDomain, sipTransport, sipUsername, sipSecret,
    isActive, voiceAgentEnabled, inboundAnswerMode, inboundAiAfterRings, inboundGreeting, inboundRules,
    voiceAgentPrompt, voiceAgentKnowledge,
    manualLeadAiCallsEnabled,
    outboundGreeting, voiceQueueEnabled, aiCallLeads, phoneBooking, recordCalls, operatorCallAnalysis,
  }
  const changedKeys = changedVoipKeys(current, baseline)
  const dirty = changedKeys.length > 0

  // Closing the tab with unsaved settings: the browser's own question.
  useEffect(() => {
    if (!dirty) return
    const ask = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [dirty])

  const buildSettings = () => {
    const outboundAiEnabled = manualLeadAiCallsEnabled && provider === "asterisk" && voiceAgentEnabled
    // Only the station line can hand a ringing call to the AI.
    const effectiveInboundAnswerMode: InboundAnswerMode =
      provider === "asterisk" && voiceAgentEnabled ? inboundAnswerMode : "human"
    const common = {
      recordCalls,
      voiceAgentEnabled,
      manualLeadAiCallsEnabled: outboundAiEnabled,
      voiceQueueEnabled: voiceQueueEnabled && outboundAiEnabled,
      // Derived, not chosen: the page shows one inbound control and the
      // outbound switches, and this legacy field must agree with both.
      voiceAgentMode: deriveVoiceAgentMode({
        inboundAnswerMode: effectiveInboundAnswerMode,
        outboundAiEnabled,
      }),
      inboundAnswerMode: effectiveInboundAnswerMode,
      inboundAiAfterRings,
      voiceAgentInboundGreeting: inboundGreeting.trim(),
      voiceAgentInboundRules: inboundRules.trim(),
      voiceAgentOutboundGreeting: outboundGreeting.trim(),
      aiCallLeadsEnabled: aiCallLeads,
      // Only a call the AI answers itself can be booked by it.
      phoneBookingEnabled: phoneBooking && effectiveInboundAnswerMode !== "human",
      // Only calls taken in the browser softphone of the station line are recorded as two tracks.
      operatorCallAnalysis: operatorCallAnalysis && provider === "asterisk",
      voiceAgentPrompt: voiceAgentPrompt.trim(),
      voiceAgentKnowledge: voiceAgentKnowledge.trim(),
    }
    switch (provider) {
      case "twilio":
        return { provider: "twilio", accountSid, authToken, twilioNumber, ...common }
      case "threecx":
        return { provider: "threecx", serverUrl, extension, clientId, apiKey, webhookSecret, ...common }
      case "asterisk":
        return {
          provider: "asterisk",
          ariHost,
          ariPort: parseInt(ariPort) || 8088,
          username: ariUsername,
          password: ariPassword,
          context: ariContext,
          callerExtension,
          ...common,
        }
      case "custom-sip":
        return {
          provider: "custom-sip",
          sipServer,
          sipPort: parseInt(sipPort) || 5060,
          sipDomain,
          transport: sipTransport,
          username: sipUsername,
          secret: sipSecret,
          ...common,
        }
    }
  }

  const providerConfigName: Record<Provider, string> = {
    twilio: "Twilio VoIP",
    threecx: "3CX VoIP",
    asterisk: "Asterisk VoIP",
    "custom-sip": "Custom SIP",
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const payload = {
        ...(configId ? { id: configId } : {}),
        configName: providerConfigName[provider],
        phoneNumber: provider === "twilio" ? twilioNumber : "",
        isActive,
        settings: buildSettings(),
      }

      const res = await fetch("/api/v1/voip/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json() as ChannelsResponse
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`)
      if (data.data?.id) setConfigId(data.data.id)
      setBaseline(current)
      setTestResult({ success: true, message: t("configSaved") })
      if (provider === "threecx") await loadThreeCxUrls()
    } catch (e) {
      console.error(e)
      setTestResult({ success: false, message: (e as Error).message || t("testFailed") })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch("/api/v1/calls/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerConfigId: configId }),
      })
      const data = await res.json()
      setTestResult({
        success: data.success,
        message: data.success ? t("testSuccess") : (data.message || data.error || t("testFailed")),
      })
    } catch {
      setTestResult({ success: false, message: t("testFailed") })
    } finally {
      setTesting(false)
    }
  }

  // ----- The wall -----
  const [openTile, setOpenTile] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const panelRefs = useRef<Record<string, HTMLElement | null>>({})
  const tileRefs = useRef<Record<string, HTMLElement | null>>({})
  // A link may name a tile: «?open=operatorAnalysis».
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("open")
    if (asked) setOpenTile(asked)
  }, [])
  // The panel's little arrow points at the tile it belongs to.
  useLayoutEffect(() => {
    if (!openTile) return
    const panel = panelRefs.current[openTile]
    const tile = tileRefs.current[openTile]
    if (!panel || !tile) return
    const box = tile.getBoundingClientRect()
    panel.style.setProperty("--caret", `${Math.max(24, box.left + box.width / 2 - panel.getBoundingClientRect().left)}px`)
    panel.scrollIntoView?.({ behavior: "smooth", block: "nearest" })
  }, [openTile, loading])

  if (loading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
  }

  const providerDescriptions: Record<Provider, string> = {
    twilio: t("twilioDesc"),
    threecx: t("threecxDesc"),
    asterisk: t("asteriskDesc"),
    "custom-sip": t("customSipDesc"),
  }
  const providerLabel: Record<Provider, string> = {
    twilio: t("twilio"),
    threecx: t("threecx"),
    asterisk: t("asterisk"),
    "custom-sip": t("customSip"),
  }

  // Whether the AI answers incoming calls here: what the greeting, a lead and a booking from a call depend on.
  const aiAnswers = provider === "asterisk" && voiceAgentEnabled && inboundAnswerMode !== "human"
  const connectionFilled = provider === "twilio" ? Boolean(accountSid.trim() && authToken.trim())
    : provider === "threecx" ? Boolean(serverUrl.trim() && apiKey.trim())
      : provider === "asterisk" ? Boolean(ariHost.trim() && ariUsername.trim())
        : Boolean(sipServer.trim() && sipUsername.trim())
  // The station's incoming calls reach the CRM by themselves: the ARI address is only for calls the CRM places.
  // Owner, 2026-12-21, on Zeytun's «Doldurulmayıb» beside a working line: say what works and what is missing.
  const incomingOnly = provider === "asterisk" && !connectionFilled && isActive && (orderLine !== null || aiAnswers)

  const setVoiceAgent = (enabled: boolean) => {
    setVoiceAgentEnabled(enabled)
    if (enabled && !voiceAgentPrompt.trim()) setVoiceAgentPrompt(DEFAULT_VOICE_AGENT_PROMPT)
    if (!enabled) setVoiceQueueEnabled(false)
  }
  const setManualLeadAiCalls = (enabled: boolean) => {
    setManualLeadAiCallsEnabled(enabled)
    if (!enabled) setVoiceQueueEnabled(false)
  }

  /** A tile's own switch: what it shows and what it changes, or null when it cannot be turned here and now. */
  const tileSwitch = (tile: VoipWallTile): { on: boolean; set: (on: boolean) => void } | null => {
    switch (tile.switchKey) {
      case "isActive": return { on: isActive, set: setIsActive }
      case "voiceAgentEnabled": return { on: voiceAgentEnabled, set: setVoiceAgent }
      case "manualLeadAiCallsEnabled": return voiceAgentEnabled ? { on: manualLeadAiCallsEnabled, set: setManualLeadAiCalls } : null
      case "aiCallLeads": return aiAnswers && !orderLine ? { on: aiCallLeads, set: setAiCallLeads } : null
      case "phoneBooking": return aiAnswers && !orderLine ? { on: phoneBooking, set: setPhoneBooking } : null
      case "recordCalls": return { on: recordCalls, set: setRecordCalls }
      case "operatorCallAnalysis": return { on: operatorCallAnalysis, set: setOperatorCallAnalysis }
      default: return null
    }
  }

  type TileState = { text: string; tone: "on" | "value" | "off" }
  const onOff = (on: boolean): TileState => (on ? { text: t("wall.s.on"), tone: "on" } : { text: t("wall.s.off"), tone: "off" })
  /** What is set now, under the tile's name. */
  const tileState = (tile: VoipWallTile): TileState => {
    switch (tile.id) {
      case "provider": return { text: providerLabel[provider], tone: "value" }
      case "connection":
        if (connectionFilled) return { text: t("wall.s.connectionFilled"), tone: "on" }
        return incomingOnly ? { text: t("wall.s.connectionIncomingOnly"), tone: "value" } : { text: t("wall.s.connectionEmpty"), tone: "off" }
      case "numbers": return { text: t("wall.s.numbers"), tone: "off" }
      case "hours": return { text: t("wall.s.hours"), tone: "off" }
      case "active": return isActive ? { text: t("wall.s.working"), tone: "on" } : { text: t("wall.s.notWorking"), tone: "off" }
      case "whatsapp": return { text: t("wall.s.whatsapp"), tone: "off" }
      case "aiOperator": return onOff(voiceAgentEnabled)
      case "whoAnswers": {
        if (!voiceAgentEnabled || inboundAnswerMode === "human") return { text: t("wall.s.answersPerson"), tone: "value" }
        if (inboundAnswerMode === "ai") return { text: t("wall.s.answersAi"), tone: "on" }
        return { text: t("wall.s.answersPersonThenAi", { count: inboundAiAfterRings }), tone: "on" }
      }
      case "greeting":
        if (!aiAnswers) return { text: t("wall.s.needsAi"), tone: "off" }
        if (orderLine) return { text: t("wall.s.lineOwn"), tone: "value" }
        return inboundGreeting.trim() ? { text: t("wall.s.greetingOwn"), tone: "value" } : { text: t("wall.s.greetingStandard"), tone: "value" }
      case "knowledge":
        if (!voiceAgentEnabled) return { text: t("wall.s.off"), tone: "off" }
        return voiceAgentKnowledge.trim() ? { text: t("wall.s.knowledgeOwn"), tone: "value" } : { text: t("wall.s.knowledgeEmpty"), tone: "off" }
      case "aiCalls":
        if (!voiceAgentEnabled) return { text: t("wall.s.needsAiOperator"), tone: "off" }
        if (manualLeadAiCallsEnabled && voiceQueueEnabled) return { text: t("wall.s.aiCallsQueue"), tone: "on" }
        return onOff(manualLeadAiCallsEnabled)
      case "aiLeads": case "phoneBooking":
        if (!aiAnswers) return { text: t("wall.s.needsAi"), tone: "off" }
        if (orderLine) return { text: t("wall.s.lineOwn"), tone: "off" }
        return onOff(tile.id === "aiLeads" ? aiCallLeads : phoneBooking)
      case "recordCalls": return onOff(recordCalls)
      case "operatorAnalysis": return onOff(operatorCallAnalysis)
    }
    return { text: "", tone: "off" }
  }

  /** What follows from the setting, in a sentence: the «Now» box of an opened tile. */
  const tileNow = (tile: VoipWallTile): string => {
    const turned = (on: boolean) => t(`wall.n.${tile.id}.${on ? "on" : "off"}`)
    switch (tile.id) {
      case "connection": if (incomingOnly) return t("wall.n.connection.incomingOnly"); break
      case "active": return turned(isActive)
      case "aiOperator": return turned(voiceAgentEnabled)
      case "whoAnswers":
        if (!voiceAgentEnabled || inboundAnswerMode === "human") return t("wall.n.whoAnswers.person")
        return inboundAnswerMode === "ai" ? t("wall.n.whoAnswers.ai") : t("wall.n.whoAnswers.personThenAi", { count: inboundAiAfterRings })
      case "aiCalls":
        if (!voiceAgentEnabled || !manualLeadAiCallsEnabled) return t("wall.n.aiCalls.off")
        return voiceQueueEnabled ? t("wall.n.aiCalls.onQueue") : t("wall.n.aiCalls.on")
      case "aiLeads": if (aiAnswers && !orderLine) return turned(aiCallLeads); break
      case "phoneBooking": if (aiAnswers && !orderLine) return turned(phoneBooking); break
      case "recordCalls": return turned(recordCalls)
      case "operatorAnalysis": return turned(operatorCallAnalysis)
    }
    return tileState(tile).text
  }

  const tiles = voipTilesFor(provider)
  const folded = foldVoipText(query.trim())
  const matches = (tile: VoipWallTile) =>
    !folded || foldVoipText(`${t(`wall.t.${tile.id}`)} ${t(`wall.w.${tile.id}`)} ${t(`wall.cats.${tile.category}`)}`).includes(folded)
  const tileMark = (tile: VoipWallTile): "mistake" | "unsaved" | null => {
    if (tile.id === "knowledge" && voiceAgentPromptMissing) return "mistake"
    if (tile.id === "phoneBooking" && phoneBooking && aiAnswers && !orderLine && phoneBookingTextTooLong) return "mistake"
    if (tile.keys.some((key) => changedKeys.includes(key))) return "unsaved"
    return null
  }

  /** A note in a panel: why a setting is not here now, and what makes it so. */
  const note = (text: ReactNode, testId?: string) => (
    <p className="rounded-2xl border border-dashed border-border bg-muted/40 p-4 text-sm leading-relaxed text-muted-foreground" data-testid={testId}>{text}</p>
  )
  const toWhoAnswers = (
    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setOpenTile("whoAnswers")}>
      {t("wall.goWhoAnswers")}<ArrowRight className="ml-1 h-4 w-4" />
    </Button>
  )

  const orderLineCard = orderLine ? (
    <section className="space-y-2 rounded-lg border border-primary/40 bg-card p-3" data-testid="voip-order-line">
      <h3 className="text-sm font-medium">{t("orderLineTitle")}</h3>
      <p className="text-sm" lang="az">«{orderLine.opening}»</p>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("orderLineHint")}</p>
      <Button asChild size="sm">
        <Link href="/orders/speech">{t("orderLineEdit")}<ArrowRight className="ml-1 h-4 w-4" /></Link>
      </Button>
    </section>
  ) : null

  const renderPanelBody = (tile: VoipWallTile): ReactNode => {
    switch (tile.id) {
      case "provider":
        return (
          <div className="space-y-3">
            <Select
              value={provider}
              onChange={(e) => {
                const nextProvider = e.target.value as Provider
                setProvider(nextProvider)
                if (nextProvider !== "asterisk") setVoiceQueueEnabled(false)
                setTestResult(null)
              }}
              className="w-full sm:w-[300px]"
              aria-label={t("provider")}
            >
              <option value="twilio">{t("twilio")}</option>
              <option value="threecx">{t("threecx")}</option>
              <option value="asterisk">{t("asterisk")}</option>
              <option value="custom-sip">{t("customSip")}</option>
            </Select>
            <p className="text-sm text-muted-foreground">{providerDescriptions[provider]}</p>
            <p className="text-xs text-muted-foreground">{t("supportedProvidersHint")}</p>
          </div>
        )
      case "connection":
        return (
          <div className="space-y-4">
            <p className="text-sm font-semibold">{providerConfigName[provider]}</p>

            {/* Twilio fields */}
            {provider === "twilio" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("accountSid")}</Label>
                    <Input value={accountSid} onChange={e => setAccountSid(e.target.value)} placeholder="AC..." />
                    <p className="text-xs text-muted-foreground">{t("accountSidHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("authToken")}</Label>
                    <Input type="password" value={authToken} onChange={e => setAuthToken(e.target.value)} placeholder="Your Twilio Auth Token" />
                    <p className="text-xs text-muted-foreground">{t("authTokenHint")}</p>
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label>{t("twilioNumber")}</Label>
                  <Input value={twilioNumber} onChange={e => setTwilioNumber(e.target.value)} placeholder="+1234567890" />
                  <p className="text-xs text-muted-foreground">{t("twilioNumberHint")}</p>
                </div>
              </>
            )}

            {/* 3CX fields */}
            {provider === "threecx" && (
              <>
                <div className="grid gap-2">
                  <Label>{t("serverUrl")}</Label>
                  <Input value={serverUrl} onChange={e => setServerUrl(e.target.value)} placeholder="https://mycompany.3cx.eu" />
                  <p className="text-xs text-muted-foreground">{t("serverUrlHint")}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("extension")}</Label>
                    <Input value={extension} onChange={e => setExtension(e.target.value)} placeholder="101" />
                    <p className="text-xs text-muted-foreground">{t("extensionHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("threecxClientId")}</Label>
                    <Input value={clientId} onChange={e => setClientId(e.target.value)} placeholder="leaddrivecrm" />
                    <p className="text-xs text-muted-foreground">{t("threecxClientIdHint")}</p>
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label>{t("apiKey")}</Label>
                  <Input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="3CX API Key" />
                  <p className="text-xs text-muted-foreground">{t("apiKeyHint")}</p>
                </div>

                {/* Inbound side: 3CX pushes call events through a CRM template, so the
                    PBX needs a shared secret plus the generated XML. */}
                <div className="space-y-3 rounded-lg border p-4">
                  <div>
                    <Label>{t("threecxIntegrationTitle")}</Label>
                    <p className="text-xs text-muted-foreground">{t("threecxIntegrationHint")}</p>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={webhookSecret}
                      onChange={e => setWebhookSecret(e.target.value)}
                      placeholder={t("threecxSecretPlaceholder")}
                      className="font-mono"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="shrink-0 gap-2"
                      onClick={() => setWebhookSecret(generateIntegrationSecret())}
                    >
                      <RefreshCw className="h-4 w-4" />
                      {t("threecxGenerateSecret")}
                    </Button>
                  </div>

                  {threeCxUrls ? (
                    <div className="space-y-2">
                      <CopyableUrl label={t("threecxLookupUrl")} value={threeCxUrls.lookupUrl} copyLabel={t("copy")} />
                      <CopyableUrl label={t("threecxJournalUrl")} value={threeCxUrls.journalUrl} copyLabel={t("copy")} />
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t("threecxUrlsPending")}</p>
                  )}

                  {threeCxUrls ? (
                    <Button asChild variant="secondary" className="gap-2">
                      <a href="/api/v1/calls/threecx/template">
                        <Download className="h-4 w-4" />
                        {t("threecxDownloadTemplate")}
                      </a>
                    </Button>
                  ) : (
                    <Button variant="secondary" className="gap-2" disabled>
                      <Download className="h-4 w-4" />
                      {t("threecxDownloadTemplate")}
                    </Button>
                  )}

                  <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                    <li>{t("threecxStep1")}</li>
                    <li>{t("threecxStep2")}</li>
                    <li>{t("threecxStep3")}</li>
                  </ol>
                </div>
              </>
            )}

            {/* Asterisk fields */}
            {provider === "asterisk" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("ariHost")}</Label>
                    <Input value={ariHost} onChange={e => setAriHost(e.target.value)} placeholder="192.168.1.10" />
                    <p className="text-xs text-muted-foreground">{t("ariHostHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("ariPort")}</Label>
                    <Input value={ariPort} onChange={e => setAriPort(e.target.value)} placeholder="8088" />
                    <p className="text-xs text-muted-foreground">{t("ariPortHint")}</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("username")}</Label>
                    <Input value={ariUsername} onChange={e => setAriUsername(e.target.value)} placeholder="ari_user" />
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("password")}</Label>
                    <Input type="password" value={ariPassword} onChange={e => setAriPassword(e.target.value)} />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("context")}</Label>
                    <Input value={ariContext} onChange={e => setAriContext(e.target.value)} placeholder="from-internal" />
                    <p className="text-xs text-muted-foreground">{t("contextHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("callerExtension")}</Label>
                    <Input value={callerExtension} onChange={e => setCallerExtension(e.target.value)} placeholder="100" />
                    <p className="text-xs text-muted-foreground">{t("callerExtensionHint")}</p>
                  </div>
                </div>
              </>
            )}

            {/* Custom SIP fields */}
            {provider === "custom-sip" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("sipServer")}</Label>
                    <Input value={sipServer} onChange={e => setSipServer(e.target.value)} placeholder="sip.example.com" />
                    <p className="text-xs text-muted-foreground">{t("sipServerHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("sipPort")}</Label>
                    <Input value={sipPort} onChange={e => setSipPort(e.target.value)} placeholder="5060" />
                    <p className="text-xs text-muted-foreground">{t("sipPortHint")}</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("sipDomain")}</Label>
                    <Input value={sipDomain} onChange={e => setSipDomain(e.target.value)} placeholder="example.com" />
                    <p className="text-xs text-muted-foreground">{t("sipDomainHint")}</p>
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("transport")}</Label>
                    <Select
                      value={sipTransport}
                      onChange={(e) => setSipTransport(e.target.value as SipTransport)}
                    >
                      <option value="wss">WSS (WebSocket Secure)</option>
                      <option value="tls">TLS</option>
                      <option value="tcp">TCP</option>
                      <option value="udp">UDP</option>
                    </Select>
                    <p className="text-xs text-muted-foreground">{t("transportHint")}</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>{t("username")}</Label>
                    <Input value={sipUsername} onChange={e => setSipUsername(e.target.value)} placeholder="sip_user" />
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("secret")}</Label>
                    <Input type="password" value={sipSecret} onChange={e => setSipSecret(e.target.value)} />
                  </div>
                </div>
              </>
            )}

            {/* The check asks the saved settings: what is typed here and not saved is not what it checks. */}
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 p-3">
              <Button type="button" variant="outline" onClick={handleTest} disabled={testing || !configId}>
                {testing ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <TestTube className="h-4 w-4 mr-1" />}
                {testing ? t("testing") : t("testConnection")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {!configId ? t("wall.testNeedsSave") : CONNECTION_KEYS.some((key) => changedKeys.includes(key)) || changedKeys.includes("provider") ? t("wall.testSavedOnly") : t("wall.testHint")}
              </span>
            </div>
          </div>
        )
      case "numbers":
        return <VoiceNumbersList />
      case "hours":
        return <VoiceCallingHours />
      case "active":
        return (
          <div className="flex items-center gap-3 rounded-2xl bg-muted/50 p-4">
            <Switch id="voip-active" checked={isActive} onCheckedChange={setIsActive} />
            <div>
              <Label htmlFor="voip-active">{t("enableVoip")}</Label>
              <p className="text-xs text-muted-foreground">{t("enableVoipHint")}</p>
            </div>
          </div>
        )
      case "whatsapp":
        return (
          <div className="flex flex-col gap-4 rounded-2xl bg-muted/50 p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("whatsappCallingNoticeTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("whatsappCallingNoticeBody")}</p>
            </div>
            <Button asChild variant="secondary" className="shrink-0 gap-2 border bg-background">
              <Link href="/settings/channels/connect/whatsapp-business-calls">
                <MessageCircle className="h-4 w-4" />
                {t("whatsappCallingNoticeAction")}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        )
      case "aiOperator":
        // AI voice-agent settings are additive. With the switch off every call remains a normal CRM call.
        return (
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-muted/50 p-4">
            <div>
              <Label htmlFor="voice-agent-enabled" className="text-base">
                {t("voiceAgentTitle")}
              </Label>
              <p className="text-xs text-muted-foreground">{t("voiceAgentDisabledHint")}</p>
            </div>
            <Switch
              id="voice-agent-enabled"
              checked={voiceAgentEnabled}
              onCheckedChange={setVoiceAgent}
              aria-label={t("voiceAgentTitle")}
            />
          </div>
        )
      case "whoAnswers":
        return (
          <div className="space-y-3 rounded-2xl bg-muted/50 p-4">
            <div className="grid gap-2">
              <Label htmlFor="inbound-answer-mode" className="text-sm font-medium">
                {t("inboundAnswerLabel")}
              </Label>
              <Select
                id="inbound-answer-mode"
                value={voiceAgentEnabled ? inboundAnswerMode : "human"}
                onChange={event => {
                  const mode = event.target.value as InboundAnswerMode
                  setInboundAnswerMode(mode)
                  // Choosing the AI is the decision to use it: no second
                  // switch has to be found and turned on for it to work.
                  if (mode !== "human" && !voiceAgentEnabled) {
                    setVoiceAgentEnabled(true)
                    if (!voiceAgentPrompt.trim()) setVoiceAgentPrompt(DEFAULT_VOICE_AGENT_PROMPT)
                  }
                }}
              >
                <option value="human">{t("inboundAnswerHuman")}</option>
                <option value="ai">{t("inboundAnswerAi")}</option>
                <option value="human_then_ai">{t("inboundAnswerHumanThenAi")}</option>
              </Select>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("inboundAnswerHint")}
              </p>
            </div>

            {voiceAgentEnabled && inboundAnswerMode === "human_then_ai" && (
              <div className="grid gap-2">
                <Label htmlFor="inbound-ai-after-rings" className="text-sm font-medium">
                  {t("inboundRingsLabel")}
                </Label>
                <Select
                  id="inbound-ai-after-rings"
                  value={String(inboundAiAfterRings)}
                  onChange={event => setInboundAiAfterRings(clampRingsBeforeAi(Number(event.target.value)))}
                >
                  {RING_CHOICES.map(count => (
                    <option key={count} value={count}>{t("inboundRingsOption", { count })}</option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        )
      case "greeting":
        // Calls of the phone order line read neither the greeting nor the switches below.
        if (!aiAnswers) return <div>{note(t("wall.needsAiNote"))}{toWhoAnswers}</div>
        if (orderLine) return orderLineCard
        return (
          <section aria-labelledby="inbound-conversation-title" className="space-y-4 rounded-2xl bg-muted/50 p-4">
            <div className="space-y-1">
              <h3 id="inbound-conversation-title" className="text-sm font-medium">{t("inboundConversationTitle")}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("inboundConversationHint")}</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inbound-greeting" className="text-sm font-medium">
                {t("inboundGreetingLabel")}
              </Label>
              <Textarea
                id="inbound-greeting"
                value={inboundGreeting}
                onChange={event => setInboundGreeting(event.target.value)}
                rows={3}
                maxLength={MAX_INBOUND_GREETING_LENGTH}
                placeholder={DEFAULT_INBOUND_GREETING}
                aria-describedby="inbound-greeting-hint"
              />
              <p id="inbound-greeting-hint" className="text-xs leading-relaxed text-muted-foreground">
                {t("inboundGreetingHint")}
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inbound-conversation-rules" className="text-sm font-medium">{t("inboundRulesLabel")}</Label>
              <Textarea
                id="inbound-conversation-rules"
                value={inboundRules}
                onChange={event => setInboundRules(event.target.value)}
                rows={5}
                maxLength={MAX_INBOUND_RULES_LENGTH}
                placeholder={t("inboundRulesPlaceholder")}
                aria-describedby="inbound-rules-hint inbound-rules-count"
              />
              <p id="inbound-rules-hint" className="text-xs leading-relaxed text-muted-foreground">{t("inboundRulesHint")}</p>
              <p id="inbound-rules-count" className="text-xs text-muted-foreground">
                {t("inboundRulesCount", { count: inboundRules.length, max: MAX_INBOUND_RULES_LENGTH })}
              </p>
            </div>
          </section>
        )
      case "knowledge":
        return (
          <div className="space-y-4">
            {showAgentTexts ? <div className="grid gap-2">
              <Label htmlFor="voice-agent-prompt">{t("voiceAgentRules")}</Label>
              <Textarea
                id="voice-agent-prompt"
                value={voiceAgentPrompt}
                onChange={event => setVoiceAgentPrompt(event.target.value)}
                disabled={!voiceAgentEnabled}
                rows={14}
                maxLength={20_000}
                required={voiceAgentEnabled}
                aria-invalid={voiceAgentPromptMissing}
                aria-describedby={voiceAgentPromptMissing
                  ? "voice-agent-prompt-hint voice-agent-prompt-error"
                  : "voice-agent-prompt-hint"}
              />
              <p id="voice-agent-prompt-hint" className="text-xs text-muted-foreground">
                {t("voiceAgentRulesHint")}
              </p>
              {voiceAgentPromptMissing && (
                <p id="voice-agent-prompt-error" role="alert" className="text-xs text-destructive">
                  {t("voiceAgentRulesRequired")}
                </p>
              )}
            </div> : (
              <div data-testid="voip-line-texts">
                {note(t("wall.lineTextsNote"))}
                <Button asChild size="sm" variant="outline" className="mt-3">
                  <Link href="/orders/speech">{t("orderLineEdit")}<ArrowRight className="ml-1 h-4 w-4" /></Link>
                </Button>
              </div>
            )}

            {showAgentTexts && <div className="grid gap-2">
              <Label htmlFor="voice-agent-knowledge">{t("voiceAgentKnowledge")}</Label>
              <Textarea
                id="voice-agent-knowledge"
                value={voiceAgentKnowledge}
                onChange={event => setVoiceAgentKnowledge(event.target.value)}
                disabled={!voiceAgentEnabled}
                rows={14}
                maxLength={100_000}
                placeholder={t("voiceAgentKnowledgePlaceholder")}
              />
              <p className="text-xs text-muted-foreground">{t("voiceAgentKnowledgeHint")}</p>
            </div>}

            <section
              className="space-y-3 rounded-lg border border-dashed px-3 py-3"
              aria-labelledby="voice-agent-system-policy-title"
            >
              <Label id="voice-agent-system-policy-title" className="text-sm font-medium">
                {t("voiceAgentSystemPolicyTitle")}
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("voiceAgentSystemPolicyDescription")}
              </p>
              <ul className="list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-muted-foreground">
                <li>{t("voiceAgentSystemPolicyContext")}</li>
                <li>{t("voiceAgentSystemPolicyInterruption")}</li>
                <li>{t("voiceAgentSystemPolicyUnknowns")}</li>
                <li>{t("voiceAgentSystemPolicyIntroduction")}</li>
                <li>{t("voiceAgentSystemPolicyDelivery")}</li>
                <li>{t("voiceAgentSystemPolicyQuestions")}</li>
              </ul>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("voiceAgentSystemPolicyBoundary")}
              </p>
            </section>
          </div>
        )
      case "aiCalls":
        return (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-4 rounded-2xl bg-muted/50 p-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="manual-lead-ai-calls" className="text-sm font-medium">
                  {t("manualLeadAiCallsEnabled")}
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("manualLeadAiCallsEnabledHint")}
                </p>
              </div>
              <Switch
                id="manual-lead-ai-calls"
                checked={manualLeadAiCallsEnabled}
                onCheckedChange={setManualLeadAiCalls}
                disabled={!voiceAgentEnabled || provider !== "asterisk"}
                aria-label={t("manualLeadAiCallsEnabled")}
              />
            </div>
            {!voiceAgentEnabled && note(t("wall.needsAiOperatorNote"))}

            {manualLeadAiCallsEnabled && voiceAgentEnabled && provider === "asterisk" && (
              <div className="grid gap-2 rounded-lg border p-3">
                <Label htmlFor="outbound-greeting" className="text-sm font-medium">{t("outboundGreetingLabel")}</Label>
                <Textarea
                  id="outbound-greeting"
                  value={outboundGreeting}
                  onChange={event => setOutboundGreeting(event.target.value)}
                  rows={3}
                  maxLength={MAX_OUTBOUND_GREETING_LENGTH}
                  placeholder={DEFAULT_OUTBOUND_GREETING}
                  aria-describedby="outbound-greeting-hint"
                />
                <p id="outbound-greeting-hint" className="text-xs leading-relaxed text-muted-foreground">{t("outboundGreetingHint")}</p>
              </div>
            )}

            <div className="flex items-start justify-between gap-4 rounded-2xl bg-muted/50 p-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="voice-call-queue-enabled" className="text-sm font-medium">
                  {t("voiceQueueEnabled")}
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("voiceQueueEnabledHint")}
                </p>
              </div>
              <Switch
                id="voice-call-queue-enabled"
                checked={voiceQueueEnabled}
                onCheckedChange={setVoiceQueueEnabled}
                disabled={!manualLeadAiCallsEnabled || !voiceAgentEnabled || provider !== "asterisk"}
                aria-label={t("voiceQueueEnabled")}
              />
            </div>
          </div>
        )
      case "aiLeads":
        if (!aiAnswers) return <div>{note(t("wall.needsAiNote"))}{toWhoAnswers}</div>
        if (orderLine) return note(t("wall.lineOwnNote"))
        return (
          <div className="flex items-start justify-between gap-4 rounded-2xl bg-muted/50 p-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="ai-call-leads" className="text-sm font-medium">
                {t("aiCallLeadsLabel")}
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("aiCallLeadsHint")}</p>
            </div>
            <Switch
              id="ai-call-leads"
              checked={aiCallLeads}
              onCheckedChange={setAiCallLeads}
              aria-label={t("aiCallLeadsLabel")}
            />
          </div>
        )
      case "phoneBooking":
        if (!aiAnswers) return <div>{note(t("wall.needsAiNote"))}{toWhoAnswers}</div>
        if (orderLine) return note(t("wall.lineOwnNote"))
        return (
          <div className="space-y-2 rounded-2xl bg-muted/50 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="phone-booking" className="text-sm font-medium">
                  {t("phoneBookingLabel")}
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">{t("phoneBookingHint")}</p>
              </div>
              <Switch
                id="phone-booking"
                checked={phoneBooking}
                onCheckedChange={setPhoneBooking}
                aria-label={t("phoneBookingLabel")}
              />
            </div>
            {phoneBooking && phoneBookingTextTooLong && (
              <p role="alert" className="text-xs font-medium leading-relaxed text-destructive">{t("phoneBookingTooLong")}</p>
            )}
          </div>
        )
      case "recordCalls":
        return (
          <div className="flex items-center gap-3 rounded-2xl bg-muted/50 p-4">
            <Switch id="voip-record-calls" checked={recordCalls} onCheckedChange={setRecordCalls} />
            <div>
              <Label htmlFor="voip-record-calls">{t("recordCalls")}</Label>
              <p className="text-xs text-muted-foreground">{t("recordCallsHint")}</p>
            </div>
          </div>
        )
      case "operatorAnalysis":
        return (
          <div className="flex items-start justify-between gap-4 rounded-2xl bg-muted/50 p-4" data-testid="operator-call-analysis">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="operator-call-analysis" className="text-sm font-medium">
                {t("operatorCallAnalysisLabel")}
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("operatorCallAnalysisHint")}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("operatorCallAnalysisNotice")}</p>
            </div>
            <Switch
              id="operator-call-analysis"
              checked={operatorCallAnalysis}
              onCheckedChange={setOperatorCallAnalysis}
              aria-label={t("operatorCallAnalysisLabel")}
            />
          </div>
        )
    }
    return null
  }

  const renderTile = (tile: VoipWallTile) => {
    const state = tileState(tile)
    const quick = tileSwitch(tile)
    const open = openTile === tile.id
    const mark = tileMark(tile)
    const dim = Boolean(folded) && !matches(tile)
    return (
      <div
        key={tile.id}
        ref={(node) => { tileRefs.current[tile.id] = node }}
        data-wall-tile={tile.id}
        data-open={open ? "true" : "false"}
        className={`relative flex min-h-[78px] items-center gap-2 rounded-2xl border-2 pr-3 transition-all duration-200 ${open ? "border-primary bg-card ring-4 ring-primary/15" : "border-transparent bg-muted/60 hover:-translate-y-0.5 hover:border-border hover:bg-card hover:shadow-md"} ${dim ? "opacity-35" : ""}`}
      >
        <button
          type="button"
          data-crm-color-role="toggle"
          aria-expanded={open}
          aria-controls={`voip-settings-panel-${tile.id}`}
          onClick={() => setOpenTile(open ? null : tile.id)}
          className="group/tile flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl py-2.5 pl-2 text-left"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-white shadow-[0_1px_2px_rgb(10_37_64/0.1),0_8px_16px_-8px_rgb(10_37_64/0.35)] transition-transform duration-300 group-hover/tile:-rotate-2 group-hover/tile:scale-105">
            <VoipTileIcon name={tile.icon} size={34} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold leading-snug text-foreground [overflow-wrap:anywhere]">{t(`wall.t.${tile.id}`)}</span>
            <span data-testid={`voip-tile-state-${tile.id}`} className={`mt-1 flex max-w-full items-start gap-1.5 text-xs font-semibold leading-snug ${state.tone === "on" ? "text-emerald-700 dark:text-emerald-400" : state.tone === "value" ? "text-orange-700 dark:text-orange-400" : "text-muted-foreground"}`}>
              <span aria-hidden="true" className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${state.tone === "on" ? "bg-emerald-500" : state.tone === "value" ? "bg-orange-500" : "bg-muted-foreground/40"}`} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{state.text}</span>
            </span>
          </span>
          {quick ? null : <ChevronDown aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 transition-transform duration-300 ${open ? "rotate-180 text-primary" : "text-muted-foreground"}`} />}
        </button>
        {quick ? (
          <button
            data-crm-color-role="toggle"
            type="button"
            role="switch"
            data-tile-switch={tile.switchKey}
            aria-checked={quick.on}
            aria-label={t(`wall.t.${tile.id}`)}
            onClick={() => quick.set(!quick.on)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${quick.on ? "bg-primary" : "bg-muted-foreground/30"}`}
          >
            <span className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${quick.on ? "translate-x-[22px]" : "translate-x-[3px]"}`} />
          </button>
        ) : null}
        {mark ? (
          <Hint text={t(mark === "mistake" ? "wall.markMistake" : "wall.markChanged")}><span
            data-testid={`voip-tile-mark-${tile.id}`}
            data-mark={mark}
            className={`absolute right-2 top-2 h-2.5 w-2.5 rounded-full ring-2 ring-card ${mark === "mistake" ? "bg-rose-500" : "bg-orange-500"}`}
          ><span className="sr-only">{t(mark === "mistake" ? "wall.markMistake" : "wall.markChanged")}</span></span></Hint>
        ) : null}
      </div>
    )
  }

  const renderPanel = (tile: VoipWallTile) => (
    <section
      key={tile.id}
      id={`voip-settings-panel-${tile.id}`}
      ref={(node) => { panelRefs.current[tile.id] = node }}
      data-wall-panel={tile.id}
      hidden={openTile !== tile.id}
      aria-label={t(`wall.t.${tile.id}`)}
      className="relative rounded-[20px] border border-border bg-card p-4 shadow-sm sm:p-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 lg:col-span-2 lg:px-7"
    >
      <span aria-hidden="true" className="absolute -top-2 h-4 w-4 -translate-x-1/2 rotate-45 rounded-tl border-l border-t border-border bg-card" style={{ left: "var(--caret, 12%)" }} />
      <div className="mb-4 flex items-start gap-3 border-b border-border pb-4 sm:items-center sm:gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white shadow-[0_1px_2px_rgb(10_37_64/0.1),0_8px_16px_-8px_rgb(10_37_64/0.35)] sm:h-14 sm:w-14"><VoipTileIcon name={tile.icon} size={34} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-extrabold leading-tight text-foreground sm:text-xl">{t(`wall.t.${tile.id}`)}</h3>
          <p className="text-sm text-muted-foreground">{t(`wall.w.${tile.id}`)}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="shrink-0 px-2 sm:px-3" aria-label={t("wall.close")} onClick={() => setOpenTile(null)} data-testid={`voip-panel-close-${tile.id}`}>
          <X className="h-4 w-4 sm:mr-1" aria-hidden="true" /><span className="hidden sm:inline">{t("wall.close")}</span>
        </Button>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div className="min-w-0">{renderPanelBody(tile)}</div>
        <div className="flex items-start gap-3 rounded-2xl border border-border border-l-4 border-l-orange-500 bg-card p-4 text-sm leading-relaxed" data-testid={`voip-tile-now-${tile.id}`}>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-muted"><Lightbulb className="h-5 w-5 text-orange-500" aria-hidden="true" /></span>
          <span><b className="font-semibold">{t("wall.now")}:</b> {tileNow(tile)}</span>
        </div>
      </div>
    </section>
  )

  const anyMatch = tiles.some(matches)
  const visibleRows = VOIP_WALL_ROWS.map((row) => row.filter((category: VoipWallCategory) => {
    const inBlock = tiles.filter((tile) => tile.category === category)
    return inBlock.length > 0 && (!folded || inBlock.some(matches))
  }))

  return (
    <div className="space-y-5">
      <div data-tour-id="voip-header" className="flex items-center gap-2">
        <div className="flex-1">
          <PageDescription
            title={t("title")}
            description={t("wall.hero")}
          />
        </div>
        <TourReplayButton tourId="voip" />
        <HelpButton slug="settings-voip" variant="label" />
      </div>

      {/* Search, as on «Bütün modullar»: «yaz» keeps the recording tiles bright. */}
      <div className="relative max-w-2xl">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("wall.search")}
          aria-label={t("wall.searchLabel")}
          data-testid="voip-settings-search"
          className="h-12 w-full rounded-2xl border-2 border-border bg-card pl-12 pr-24 text-[15px] outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/15"
        />
        {query ? (
          <Button type="button" variant="ghost" size="sm" className="absolute right-2 top-1/2 -translate-y-1/2" onClick={() => setQuery("")}>{t("wall.clearSearch")}</Button>
        ) : null}
      </div>
      {folded && !anyMatch ? <p className="rounded-2xl bg-card p-6 text-center text-muted-foreground" data-testid="voip-settings-search-none">{t("wall.none")}</p> : null}

      {/* Blocks by subject, two to a row. Every panel stays mounted and is only hidden, so an unsaved change in
          one is still there after a look at another; the open one stands in a full row under its pair of blocks. */}
      {VOIP_WALL_ROWS.map((row, index) => {
        const blocks = visibleRows[index]
        const rowTiles = tiles.filter((tile) => row.includes(tile.category))
        return (
          <div key={row.join("-")} className="grid gap-5 lg:grid-cols-2" data-wall-row={row.join(" ")}>
            {blocks.map((category) => {
              const inBlock = tiles.filter((tile) => tile.category === category)
              return (
                <section
                  key={category}
                  data-wall-category={category}
                  aria-label={t(`wall.cats.${category}`)}
                  className={`min-w-0 rounded-[20px] border border-border bg-card p-5 shadow-sm ${blocks.length === 1 ? "lg:col-span-2" : ""}`}
                >
                  <div className="mb-3.5 flex items-baseline justify-between gap-3">
                    <h2 className="text-lg font-extrabold text-foreground">{t(`wall.cats.${category}`)}</h2>
                    <span className="whitespace-nowrap text-xs font-semibold text-muted-foreground">{t("wall.count", { count: inBlock.length })}</span>
                  </div>
                  <div className={`grid gap-2.5 sm:grid-cols-2 ${blocks.length === 1 ? "xl:grid-cols-3" : ""} [&>*:last-child:nth-child(odd)]:sm:col-span-2 ${blocks.length === 1 ? "[&>*:last-child:nth-child(odd)]:xl:col-span-1" : ""}`}>
                    {inBlock.map(renderTile)}
                  </div>
                </section>
              )
            })}
            {rowTiles.map(renderPanel)}
          </div>
        )
      })}
      {provider !== "asterisk" ? <p className="text-xs text-muted-foreground" data-testid="voip-station-only">{t("wall.stationOnly")}</p> : null}

      {/* The save bar: what the page holds and what is saved, in one place. The numbers and the calling hours
          save with their own buttons. */}
      <div
        data-testid="voip-settings-save-bar"
        className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur"
      >
        <span role="status" aria-live="polite" className="flex items-center gap-2 text-sm">
          {voiceAgentPromptMissing ? (
            <span className="font-medium text-destructive">{t("voiceAgentRulesRequired")}</span>
          ) : dirty ? (
            <span className="font-medium text-amber-700 dark:text-amber-300">{t("wall.dirty")}</span>
          ) : testResult ? (
            <span className={`flex items-center gap-1.5 ${testResult.success ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>
              {testResult.success ? <CheckCircle className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
              {testResult.message}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("wall.allSaved")}</span>
          )}
        </span>
        <div className="flex items-center gap-2">
          {dirty ? (
            <Button type="button" variant="outline" size="sm" onClick={() => { showValues(baseline); setTestResult(null) }} disabled={saving}>
              <RotateCcw className="h-4 w-4 mr-1" /> {t("wall.cancel")}
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={handleSave} disabled={saving || voiceAgentPromptMissing}>
            {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
            {saving ? t("saving") : t("save")}
          </Button>
        </div>
      </div>
    </div>
  )
}
