import type { ProviderMediaRefs } from "@/lib/inbox/materials/provider-refs"
import { prisma } from "@/lib/prisma"
import { isCloudApiPaused } from "@/lib/whatsapp-account-update"

// ═══════════════════════════════════════════════════════════════════════
// WhatsApp Cloud API — multi-tenant send library
//
// Per-tenant credentials live in ChannelConfig (accessToken, phoneNumberId,
// businessAccountId, verifyToken, appSecret). The env-var fallback that used
// to route every tenant through LeadDrive's WABA has been removed — if a
// tenant has no whatsapp ChannelConfig row, sending returns null and the
// caller handles the "not configured" case explicitly.
//
// Templates come from the whatsapp_templates table, which is populated by
// syncTemplatesFromMeta(). There are no hardcoded template names anywhere.
// ═══════════════════════════════════════════════════════════════════════

const GRAPH_API_VERSION = "v21.0"
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`
/** The same base, for the modules that ask Meta about this number's products. */
export const WHATSAPP_GRAPH_API_BASE = GRAPH_API_BASE
const CALLING_GRAPH_API_VERSION = process.env.WHATSAPP_CALLING_GRAPH_API_VERSION || "v25.0"
const CALLING_GRAPH_API_BASE = `https://graph.facebook.com/${CALLING_GRAPH_API_VERSION}`

// 24h customer service window in WhatsApp policy. We use 23h to stay safely
// inside the window even with slight clock skew between us and Meta.
const SESSION_WINDOW_HOURS = 23
/** The same margin, for the screens that have to say whether free words still go. */
export const WHATSAPP_SESSION_WINDOW_HOURS = SESSION_WINDOW_HOURS

export interface WhatsAppConfig {
  id: string
  organizationId: string
  accessToken: string
  phoneNumberId: string
  businessAccountId: string | null
  verifyToken: string | null
  appSecret: string | null
  displayName: string | null
}

export type WhatsAppTemplateCategory = "MARKETING" | "UTILITY" | "AUTHENTICATION"

export interface CreateWhatsAppTemplateInput {
  name: string
  language: string
  category: WhatsAppTemplateCategory
  bodyText: string
  footerText?: string | null
  sampleValues?: string[]
}

/**
 * Resolve per-tenant WhatsApp config from ChannelConfig. Reads new columns
 * first with legacy aliases as fallback for the transition period. Returns
 * null when the tenant has no whatsapp row or the essential creds are
 * missing — callers must treat null as "not configured".
 *
 * **Without a named channel the answer is the organization's OLDEST live number** (owner,
 * 2026-11-27: «Да, делай»). An organization may connect several numbers — a second one just for
 * bookings, say, picked on «Встречи → WhatsApp ilə yazılış». The lookup used to be an unordered
 * `findFirst`, so with two numbers every send that names none (reminders, notices, invoices…) went
 * out from whichever row Postgres returned first: connecting a number for bookings could move the
 * organization's other messages to it — a sender its customers do not know, often in a WABA where
 * those templates are not approved. The oldest is the number that has been sending all along; with
 * one number nothing changes. The id breaks a tie in `createdAt`, so every call answers the same.
 * A disconnected row is not live and drops out; the oldest one paused by Meta answers null (sends
 * are held) rather than handing its messages to another number. Phone orders and the demo pick
 * their sender the same way or by name (pharmacy-orders/manager-notice, demo-center/whatsapp-number).
 */
export async function resolveWhatsAppConfig(
  organizationId: string,
  opts: { channelConfigId?: string | null } = {},
): Promise<WhatsAppConfig | null> {
  if (!organizationId) return null

  const row = opts.channelConfigId
    ? await prisma.channelConfig.findFirst({
      where: { id: opts.channelConfigId, organizationId, channelType: "whatsapp", isActive: true },
    })
    : await prisma.channelConfig.findFirst({
      where: { organizationId, channelType: "whatsapp", isActive: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  if (!row) return null

  // Meta has told us this number's Cloud API side is temporarily down — a coexistence client who
  // changed phone or re-registered (`ACCOUNT_OFFBOARDED`). Its guidance is to hold sends: they fail
  // while reonboarding runs, and a failed reminder is retried on every run. Holding them is the
  // honest answer; the pause is lifted by `ACCOUNT_RECONNECTED` (lib/whatsapp-account-update).
  if (isCloudApiPaused(row.settings)) {
    console.warn(`[WhatsApp] channel ${row.id} is paused by Meta (reonboarding) — holding sends`)
    return null
  }

  // New columns first; fall back to legacy names for un-migrated rows.
  const accessToken   = row.accessToken   || row.apiKey      || null
  const phoneNumberId = row.phoneNumberId || row.phoneNumber || null
  const businessAccountId = row.businessAccountId || row.webhookUrl || null

  if (!accessToken || !phoneNumberId) return null

  return {
    id: row.id,
    organizationId,
    accessToken,
    phoneNumberId,
    businessAccountId,
    verifyToken: row.verifyToken || null,
    appSecret: row.appSecret || null,
    displayName: row.displayName || null,
  }
}

export type WhatsAppCallAction = "pre_accept" | "accept" | "reject" | "terminate"

export interface WhatsAppCallActionResult {
  success: boolean
  status?: number
  data?: Record<string, unknown>
  error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

async function readJsonObject(res: Response): Promise<Record<string, unknown>> {
  try {
    const value = await res.json()
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

function graphErrorMessage(data: Record<string, unknown>, fallback: string): string {
  const err = isRecord(data.error) ? data.error : null
  return typeof err?.message === "string" && err.message.trim() ? err.message : fallback
}

function cleanWhatsAppPhone(value: string): string {
  return value.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
}

export type WhatsAppCallPermissionStatus =
  | "unknown"
  | "no_permission"
  | "pending"
  | "temporary"
  | "permanent"
  | "rejected"
  | "expired"

export interface WhatsAppCallPermissionLimit {
  timePeriod: string | null
  currentUsage: number | null
  maxAllowed: number | null
  limitExpirationTime: number | null
}

export interface WhatsAppCallPermissionActionState {
  actionName: "start_call" | "send_call_permission_request" | string
  canPerformAction: boolean
  limits: WhatsAppCallPermissionLimit[]
}

export interface WhatsAppCallPermissionState {
  success: boolean
  status?: number
  permissionStatus: WhatsAppCallPermissionStatus
  expirationTime?: number | null
  canRequest: boolean
  canStartCall: boolean
  actions: WhatsAppCallPermissionActionState[]
  data?: Record<string, unknown>
  error?: string
}

export interface WhatsAppCallPermissionRequestResult {
  success: boolean
  status?: number
  messageId?: string
  data?: Record<string, unknown>
  error?: string
}

export interface WhatsAppOutboundCallResult {
  success: boolean
  status?: number
  callId?: string
  data?: Record<string, unknown>
  error?: string
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function normalizePermissionStatus(value: unknown, expirationTime: number | null): WhatsAppCallPermissionStatus {
  const raw = String(value || "").trim().toLowerCase()
  if (raw === "temporary" || raw === "permanent" || raw === "pending" || raw === "expired" || raw === "no_permission") return raw
  if (raw === "denied" || raw === "reject" || raw === "rejected") return "rejected"
  if (raw === "granted") return expirationTime ? "temporary" : "permanent"
  return "unknown"
}

function normalizePermissionLimits(value: unknown): WhatsAppCallPermissionLimit[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => isRecord(item))
    .map((item) => ({
      timePeriod: typeof item.time_period === "string" ? item.time_period : null,
      currentUsage: toNumberOrNull(item.current_usage),
      maxAllowed: toNumberOrNull(item.max_allowed),
      limitExpirationTime: toNumberOrNull(item.limit_expiration_time),
    }))
}

function normalizePermissionActions(value: unknown): WhatsAppCallPermissionActionState[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => isRecord(item))
    .map((item) => ({
      actionName: typeof item.action_name === "string" ? item.action_name : "unknown",
      canPerformAction: item.can_perform_action === true,
      limits: normalizePermissionLimits(item.limits),
    }))
}

function permissionAction(
  actions: WhatsAppCallPermissionActionState[],
  name: "start_call" | "send_call_permission_request",
): WhatsAppCallPermissionActionState | null {
  return actions.find((action) => action.actionName === name) ?? null
}

export function parseWhatsAppCallPermissionState(
  data: Record<string, unknown>,
  status?: number,
): WhatsAppCallPermissionState {
  const permission = isRecord(data.permission) ? data.permission : {}
  const expirationTime = toNumberOrNull(permission.expiration_time ?? permission.expiration)
  const actions = normalizePermissionActions(data.actions)
  const startAction = permissionAction(actions, "start_call")
  const requestAction = permissionAction(actions, "send_call_permission_request")
  return {
    success: true,
    status,
    permissionStatus: normalizePermissionStatus(permission.status, expirationTime),
    expirationTime,
    canRequest: requestAction?.canPerformAction === true,
    canStartCall: startAction?.canPerformAction === true,
    actions,
    data,
  }
}

/** Meta's answer to «are calls switched on for this number», reused for a while. */
const callingEnabledCache = new Map<string, { enabled: boolean | null; until: number }>()
const CALLING_ENABLED_TTL_MS = 10 * 60_000
const CALLING_UNKNOWN_TTL_MS = 60_000

/**
 * Whether Meta has calling switched on for this number (`settings.calling.status`
 * = ENABLED). `null` — Meta did not say (network, refusal): the caller decides
 * without it. Calls are switched on per number in Meta, and an organization
 * may hold numbers that cannot have them at all — a WhatsApp Business app
 * (coexistence) number, or one below Meta's 2,000 messaging limit.
 */
export async function fetchWhatsAppCallingEnabled(config: WhatsAppConfig): Promise<boolean | null> {
  const key = `${config.phoneNumberId}:${config.id}`
  const cached = callingEnabledCache.get(key)
  if (cached && cached.until > Date.now()) return cached.enabled
  let enabled: boolean | null = null
  try {
    const res = await fetch(`${CALLING_GRAPH_API_BASE}/${config.phoneNumberId}/settings?fields=calling`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(5_000),
    })
    const data = await readJsonObject(res)
    const calling = isRecord(data.calling) ? data.calling : null
    if (res.ok && calling) enabled = calling.status === "ENABLED"
  } catch {
    enabled = null
  }
  callingEnabledCache.set(key, { enabled, until: Date.now() + (enabled === null ? CALLING_UNKNOWN_TTL_MS : CALLING_ENABLED_TTL_MS) })
  return enabled
}

/** Test hook: forget what Meta said about calling. */
export function resetWhatsAppCallingEnabledCache() {
  callingEnabledCache.clear()
}

export async function fetchWhatsAppCallPermissionState({
  organizationId,
  channelConfigId,
  userWaId,
  recipient,
}: {
  organizationId: string
  channelConfigId?: string | null
  userWaId?: string | null
  recipient?: string | null
}): Promise<WhatsAppCallPermissionState> {
  const config = await resolveWhatsAppConfig(organizationId, { channelConfigId })
  if (!config) {
    return {
      success: false,
      permissionStatus: "unknown",
      canRequest: false,
      canStartCall: false,
      actions: [],
      error: "WhatsApp not configured for this tenant",
    }
  }

  const params = new URLSearchParams()
  if (userWaId?.trim()) params.set("user_wa_id", cleanWhatsAppPhone(userWaId))
  else if (recipient?.trim()) params.set("recipient", recipient.trim())
  else {
    return {
      success: false,
      permissionStatus: "unknown",
      canRequest: false,
      canStartCall: false,
      actions: [],
      error: "user_wa_id or recipient is required",
    }
  }

  try {
    const res = await fetch(`${CALLING_GRAPH_API_BASE}/${config.phoneNumberId}/call_permissions?${params}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    })
    const data = await readJsonObject(res)
    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        permissionStatus: "unknown",
        canRequest: false,
        canStartCall: false,
        actions: [],
        data,
        error: graphErrorMessage(data, `Graph HTTP ${res.status}`),
      }
    }
    return parseWhatsAppCallPermissionState(data, res.status)
  } catch (err: unknown) {
    return {
      success: false,
      permissionStatus: "unknown",
      canRequest: false,
      canStartCall: false,
      actions: [],
      error: err instanceof Error ? err.message : "network error",
    }
  }
}

export async function sendWhatsAppCallPermissionRequest({
  organizationId,
  channelConfigId,
  to,
  recipient,
  body,
}: {
  organizationId: string
  channelConfigId?: string | null
  to?: string | null
  recipient?: string | null
  body?: string | null
}): Promise<WhatsAppCallPermissionRequestResult> {
  const config = await resolveWhatsAppConfig(organizationId, { channelConfigId })
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const cleanPhone = to?.trim() ? cleanWhatsAppPhone(to) : null
  if (!cleanPhone && !recipient?.trim()) return { success: false, error: "to or recipient is required" }

  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    type: "interactive",
    interactive: {
      type: "call_permission_request",
      action: { name: "call_permission_request" },
      ...(body?.trim() ? { body: { text: body.trim() } } : {}),
    },
  }
  if (cleanPhone) payload.to = cleanPhone
  if (recipient?.trim()) payload.recipient = recipient.trim()

  try {
    const res = await fetch(`${CALLING_GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })
    const data = await readJsonObject(res)
    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        data,
        error: graphErrorMessage(data, `Graph HTTP ${res.status}`),
      }
    }
    const messages = Array.isArray(data.messages) ? data.messages : []
    const first = isRecord(messages[0]) ? messages[0] : null
    return {
      success: true,
      status: res.status,
      messageId: typeof first?.id === "string" ? first.id : undefined,
      data,
    }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "network error" }
  }
}

export async function startWhatsAppOutboundCall({
  organizationId,
  channelConfigId,
  to,
  recipient,
  sdp,
  bizOpaqueCallbackData,
}: {
  organizationId: string
  channelConfigId?: string | null
  to?: string | null
  recipient?: string | null
  sdp: string
  bizOpaqueCallbackData?: string | null
}): Promise<WhatsAppOutboundCallResult> {
  const config = await resolveWhatsAppConfig(organizationId, { channelConfigId })
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const cleanPhone = to?.trim() ? cleanWhatsAppPhone(to) : null
  if (!cleanPhone && !recipient?.trim()) return { success: false, error: "to or recipient is required" }

  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    action: "connect",
    session: {
      sdp_type: "offer",
      sdp,
    },
  }
  if (cleanPhone) payload.to = cleanPhone
  if (recipient?.trim()) payload.recipient = recipient.trim()
  if (bizOpaqueCallbackData?.trim()) payload.biz_opaque_callback_data = bizOpaqueCallbackData.trim().slice(0, 512)

  try {
    const res = await fetch(`${CALLING_GRAPH_API_BASE}/${config.phoneNumberId}/calls`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })
    const data = await readJsonObject(res)
    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        data,
        error: graphErrorMessage(data, `Graph HTTP ${res.status}`),
      }
    }
    const calls = Array.isArray(data.calls) ? data.calls : []
    const first = isRecord(calls[0]) ? calls[0] : null
    return {
      success: true,
      status: res.status,
      callId: typeof first?.id === "string" ? first.id : undefined,
      data,
    }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "network error" }
  }
}

/**
 * Send a WhatsApp Calling control action to Meta for an existing call id.
 * The browser/media layer owns SDP generation; this helper only forwards the
 * short-lived SDP answer and never persists it.
 */
export async function sendWhatsAppCallAction({
  organizationId,
  channelConfigId,
  callId,
  action,
  sdp,
  sdpType = "answer",
}: {
  organizationId: string
  channelConfigId?: string | null
  callId: string
  action: WhatsAppCallAction
  sdp?: string
  sdpType?: "offer" | "answer"
}): Promise<WhatsAppCallActionResult> {
  const config = await resolveWhatsAppConfig(organizationId, { channelConfigId })
  if (!config) {
    return { success: false, error: "WhatsApp not configured for this tenant" }
  }

  const body: Record<string, unknown> = {
    messaging_product: "whatsapp",
    call_id: callId,
    action,
  }
  if (sdp?.trim()) {
    body.session = { sdp_type: sdpType, sdp }
  }

  try {
    const res = await fetch(`${CALLING_GRAPH_API_BASE}/${config.phoneNumberId}/calls`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    const data = await readJsonObject(res)
    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        data,
        error: graphErrorMessage(data, `Graph HTTP ${res.status}`),
      }
    }
    return { success: true, status: res.status, data }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "network error" }
  }
}

/**
 * Approved templates for a tenant. Use in UI pickers and send endpoints.
 */
export async function listApprovedTemplates(
  organizationId: string,
  opts: { language?: string; category?: string; channelConfigId?: string } = {},
) {
  return prisma.whatsAppTemplate.findMany({
    where: {
      organizationId,
      status: "APPROVED",
      ...(opts.channelConfigId ? { channelConfigId: opts.channelConfigId } : {}),
      ...(opts.language ? { language: opts.language } : {}),
      ...(opts.category ? { category: opts.category } : {}),
    },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  })
}

/**
 * Helper to check whether we're inside the 24h customer service window.
 * Looks for the most recent inbound WhatsApp message from the same phone.
 */
async function insideSessionWindow(
  organizationId: string,
  toPhone: string,
  channelConfigId: string,
): Promise<boolean> {
  const clean = toPhone.replace(/[^0-9]/g, "")
  if (!clean) return false
  const inbound = await prisma.channelMessage
    .findFirst({
      where: {
        organizationId,
        channelConfigId,
        direction: "inbound",
        channelType: "whatsapp",
        // A message from the imported history reached the WhatsApp Business app before the number
        // joined the Cloud API, and Meta opens the window only for messages to a number already on it.
        historyImportedAt: null,
        OR: [
          { from: { in: [clean, `+${clean}`] } },
          { metadata: { path: ["waPhone"], equals: clean } },
          { metadata: { path: ["waPhone"], equals: `+${clean}` } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
    .catch(() => null)

  if (!inbound) return false
  const hours = (Date.now() - inbound.createdAt.getTime()) / (1000 * 60 * 60)
  return hours >= 0 && hours < SESSION_WINDOW_HOURS
}

/** A named sender is authoritative: a missing/disabled channel must never switch numbers. */
async function resolveSendingConfig(organizationId: string, channelConfigId?: string | null) {
  if (channelConfigId) {
    return resolveWhatsAppConfig(organizationId, { channelConfigId })
  }
  return resolveWhatsAppConfig(organizationId)
}

/**
 * Whether an ordinary message may go to this phone from the number that will send it.
 *
 * Meta counts the 24 hours for each business number on its own: a client who wrote today to the
 * company's other number has opened nothing here. On 2026-12-14 a visit reminder of LeadDrive
 * Inc. went out as plain text because the client had written the evening before — to another of
 * its numbers — and Meta returned it undelivered («Re-engagement message»).
 */
export async function whatsAppWindowOpen(
  organizationId: string,
  toPhone: string,
  channelConfigId?: string | null,
): Promise<boolean> {
  const sender = await resolveSendingConfig(organizationId, channelConfigId)
  return sender ? insideSessionWindow(organizationId, toPhone, sender.id) : false
}

// ─── Free-form text send ─────────────────────────────────────────────
//
// Allowed ONLY when the tenant is inside the 24h customer service window
// with the recipient. Outside that window Meta requires a pre-approved
// template — see sendWhatsAppTemplate.
export async function sendWhatsAppText({
  to,
  body,
  organizationId,
  contactId,
  leadId,
  skipLog,
  channelConfigId,
  replyToMessageId,
}: {
  to: string
  body: string
  organizationId: string
  contactId?: string
  leadId?: string
  /** Caller persists its own canonical conversation-linked ChannelMessage. */
  skipLog?: boolean
  /** The number to answer from (see resolveSendingConfig). */
  channelConfigId?: string | null
  /** The `wamid` this answers: WhatsApp shows it quoted over the reply (lib/inbox/message-quote). */
  replyToMessageId?: string | null
}): Promise<{ success: boolean; messageId?: string; error?: string; hint?: string }> {
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) {
    return { success: false, error: "WhatsApp not configured for this tenant" }
  }

  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
  const windowOk = await insideSessionWindow(organizationId, cleanPhone, config.id)
  if (!windowOk) {
    return {
      success: false,
      error: "outside_window_no_template",
      hint: "This recipient hasn't messaged you in 23h. Use sendWhatsAppTemplate with an approved template.",
    }
  }

  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "text",
        ...(replyToMessageId ? { context: { message_id: replyToMessageId } } : {}),
        text: { body },
      }),
    })
    const data = await res.json()

    if (!res.ok) {
      const err = data?.error?.message || `HTTP ${res.status}`
      if (!skipLog) await logMessage(organizationId, config, cleanPhone, body, "failed", contactId, { error: err }, leadId)
      return { success: false, error: err }
    }

    const messageId = data?.messages?.[0]?.id
    if (!skipLog) await logMessage(organizationId, config, cleanPhone, body, "sent", contactId, { waMessageId: messageId }, leadId)
    return { success: true, messageId }
  } catch (err: any) {
    const msg = err?.message || "network error"
    if (!skipLog) await logMessage(organizationId, config, cleanPhone, body, "failed", contactId, { error: msg }, leadId)
    return { success: false, error: msg }
  }
}

// ─── Template send ───────────────────────────────────────────────────
//
// Required for outbound messages outside the 24h window AND for any first-
// contact outreach. Template must be APPROVED in Meta Business Manager and
// present in the whatsapp_templates table (populated via syncTemplatesFromMeta).
export async function sendWhatsAppTemplate({
  to,
  templateName,
  languageCode,
  variables,
  organizationId,
  contactId,
  leadId,
  channelConfigId,
  skipLog,
}: {
  to: string
  templateName: string
  languageCode?: string  // if omitted we resolve from the stored template
  variables?: Record<string, string> | string[]
  organizationId: string
  contactId?: string
  leadId?: string
  /** The number to send from (see resolveSendingConfig). */
  channelConfigId?: string | null
  /**
   * The caller records the message itself. The inbox does: its row carries the SENTENCE the
   * customer got (lib/whatsapp-template-text), where this logger writes «[template:name]» —
   * two rows, one of them unreadable, in the operator's thread.
   */
  skipLog?: boolean
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) {
    return { success: false, error: "WhatsApp not configured for this tenant" }
  }

  // Resolve template spec from DB. If languageCode is given we match on it,
  // otherwise we take the first APPROVED match by name. When the template
  // isn't in our DB we still try to send — Meta will reject if the tenant's
  // WABA doesn't actually have it approved. This way the built-in
  // `hello_world` sample works before the first templates-sync, and we
  // avoid a chicken-and-egg problem on first-time credential validation.
  const template = await prisma.whatsAppTemplate.findFirst({
    where: {
      organizationId,
      name: templateName,
      channelConfigId: config.id,
      status: "APPROVED",
      ...(languageCode ? { language: languageCode } : {}),
    },
  })

  const lang = languageCode || template?.language || "en_US"
  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")

  // Build components from stored variables + caller-supplied values.
  // Stored variables are either named parameters (if Meta returned them) or
  // positional {{1}}..{{N}}. We support both shapes of `variables` input.
  const bodyParams: any[] = []
  if (variables) {
    if (Array.isArray(variables)) {
      for (const val of variables) bodyParams.push({ type: "text", text: String(val) })
    } else if (template) {
      for (const key of template.variables) {
        const val = variables[key] ?? ""
        const isPositional = /^\d+$/.test(key)
        bodyParams.push(
          isPositional
            ? { type: "text", text: String(val) }
            : { type: "text", parameter_name: key, text: String(val) },
        )
      }
    }
  }

  const components = bodyParams.length > 0
    ? [{ type: "body", parameters: bodyParams }]
    : []

  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: cleanPhone,
        type: "template",
        template: {
          name: templateName,
          language: { code: lang },
          ...(components.length ? { components } : {}),
        },
      }),
    })
    const data = await res.json()

    if (!res.ok) {
      const err = data?.error?.message || `HTTP ${res.status}`
      if (!skipLog) await logMessage(organizationId, config, cleanPhone, `[template:${templateName}]`, "failed", contactId, { error: err, template: templateName }, leadId)
      return { success: false, error: err }
    }

    const messageId = data?.messages?.[0]?.id
    if (!skipLog) {
      await logMessage(organizationId, config, cleanPhone, `[template:${templateName}]`, "sent", contactId, {
        waMessageId: messageId, template: templateName, language: lang,
      }, leadId)
    }
    return { success: true, messageId }
  } catch (err: any) {
    const msg = err?.message || "network error"
    if (!skipLog) await logMessage(organizationId, config, cleanPhone, `[template:${templateName}]`, "failed", contactId, { error: msg, template: templateName }, leadId)
    return { success: false, error: msg }
  }
}

// ─── Facade for existing callsites ───────────────────────────────────
//
// Kept for backward compatibility with the 8 callsites documented in the
// phase-1 audit. If `templateName` is passed we send via template. Otherwise
// we try free-form; outside the session window we return a structured error
// (no more hardcoded "invoice_payment_reminder" fallback).
export async function sendWhatsAppMessage({
  to,
  message,
  organizationId,
  contactId,
  leadId,
  templateName,
  templateLanguage,
  templateVariables,
  forceText,
  skipLog,
  extraMetadata,
  channelConfigId,
  conversationId,
  replyToMessageId,
}: {
  to: string
  message: string
  organizationId?: string
  contactId?: string
  leadId?: string
  sentBy?: string
  templateName?: string
  templateLanguage?: string
  templateVariables?: Record<string, string> | string[]
  forceText?: boolean
  // Suppress the internal outbound ChannelMessage log. For callers
  // that record their OWN canonical row — e.g. chatbot auto-reply, which logs a single
  // conversation-linked row with autoReply metadata. Default false → logs as before.
  skipLog?: boolean
  // A4 — extra keys merged into the logged ChannelMessage.metadata (e.g. aiAutoReply/aiQuality
  // from the Da Vinci auto-reply, so the inbox thread can badge AI-generated messages).
  extraMetadata?: Record<string, unknown>
  /** The conversation's channel — the number to answer from (see resolveSendingConfig). */
  channelConfigId?: string | null
  /** Native AI replies must participate in conversation caps and the inbox thread. */
  conversationId?: string | null
  /** The `wamid` this answers (lib/inbox/message-quote). Ignored by a template send. */
  replyToMessageId?: string | null
}) {
  if (!organizationId) {
    return { success: false, error: "organizationId required" }
  }

  if (templateName) {
    return sendWhatsAppTemplate({
      to,
      templateName,
      languageCode: templateLanguage,
      variables: templateVariables,
      organizationId,
      contactId,
      leadId,
      channelConfigId,
    })
  }

  // forceText=true callers bypass the window check (they already know).
  if (forceText) {
    const config = await resolveSendingConfig(organizationId, channelConfigId)
    if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
    const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
    try {
      const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: cleanPhone,
          type: "text",
          ...(replyToMessageId ? { context: { message_id: replyToMessageId } } : {}),
          text: { body: message },
        }),
        // A hung Graph API must not stall an awaiting caller (e.g. the webhook ingest
        // path that now awaits an auto-reply send). 10s is generous for a send.
        signal: AbortSignal.timeout(10_000),
      })
      const data = await res.json()
      if (!res.ok) {
        const err = data?.error?.message || `HTTP ${res.status}`
        if (!skipLog) await logMessage(organizationId, config, cleanPhone, message, "failed", contactId, { error: err, ...(extraMetadata ?? {}) }, leadId, conversationId)
        return { success: false, error: err }
      }
      const messageId = data?.messages?.[0]?.id
      if (!skipLog) await logMessage(organizationId, config, cleanPhone, message, "sent", contactId, { waMessageId: messageId, ...(extraMetadata ?? {}) }, leadId, conversationId)
      return { success: true, messageId }
    } catch (err: any) {
      const msg = err?.message || "network error"
      if (!skipLog) await logMessage(organizationId, config, cleanPhone, message, "failed", contactId, { error: msg, ...(extraMetadata ?? {}) }, leadId, conversationId)
      return { success: false, error: msg }
    }
  }

  return sendWhatsAppText({ to, body: message, organizationId, contactId, leadId, skipLog, channelConfigId, replyToMessageId })
}

export interface WhatsAppReplyButton {
  /** Comes back in `interactive.button_reply.id` when tapped; ≤ 256 characters. */
  id: string
  /** What the customer sees on the button; WhatsApp cuts it at 20 characters. */
  title: string
}

/**
 * Up to three reply buttons under a message — the customer taps instead of
 * typing. Only inside the 24-hour window, like any free-form reply. The tap
 * returns as `interactive.button_reply` with the button's id: that id, not the
 * title, is how the sender learns which choice was made.
 *
 * Logged like a text reply, with the buttons spelled into the body, so the
 * inbox thread shows what the customer was offered.
 */
export async function sendWhatsAppButtons({
  to, body, footer, buttons, organizationId, channelConfigId, conversationId, contactId, leadId, extraMetadata,
}: {
  to: string
  body: string
  footer?: string | null
  buttons: WhatsAppReplyButton[]
  organizationId: string
  channelConfigId?: string | null
  conversationId?: string | null
  contactId?: string
  leadId?: string
  extraMetadata?: Record<string, unknown>
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  if (buttons.length < 1 || buttons.length > 3) return { success: false, error: "a reply-button message takes 1 to 3 buttons" }
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
  const shown = buttons.map((button) => ({ id: button.id.slice(0, 256), title: button.title.slice(0, 20) }))
  const logged = `${body}\n\n${shown.map((button) => `[ ${button.title} ]`).join(" ")}`
  const metadata = { interactive: { buttons: shown }, ...(extraMetadata ?? {}) }
  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: body.slice(0, 1024) },
          ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
          action: { buttons: shown.map((button) => ({ type: "reply", reply: button })) },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const data = await res.json()
    if (!res.ok) {
      const err = data?.error?.message || `HTTP ${res.status}`
      await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error: err, ...metadata }, leadId, conversationId)
      return { success: false, error: err }
    }
    const messageId = data?.messages?.[0]?.id
    await logMessage(organizationId, config, cleanPhone, logged, "sent", contactId, { waMessageId: messageId, ...metadata }, leadId, conversationId)
    return { success: true, messageId }
  } catch (err: any) {
    const message = err?.message || "network error"
    await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error: message, ...metadata }, leadId, conversationId)
    return { success: false, error: message }
  }
}

export interface WhatsAppListRow {
  /** Comes back in `interactive.list_reply.id` when tapped; ≤ 200 characters. */
  id: string
  /** The line the customer reads; WhatsApp cuts it at 24 characters. */
  title: string
  /** The second, grey line under it; cut at 72 characters. */
  description?: string | null
}

/**
 * A menu instead of buttons: one button opens WhatsApp's own sheet with up to
 * ten rows, each with a title and a grey second line.
 *
 * Why this exists next to `sendWhatsAppButtons`: three buttons hold three
 * words each, so «11:30» fits but «11:30 · Ana · Saç kəsimi 45 dəq» does not,
 * and a salon with eight free times had to be offered three. A row carries
 * both lines and there may be ten of them. The tap comes back as
 * `interactive.list_reply` with the row's id — the same shape as a button
 * reply, so a sender that already reads button ids needs no new branch.
 *
 * Inside the 24-hour window only, like any free-form reply. Logged with the
 * rows spelled into the body, so the inbox thread shows what was offered.
 */
/**
 * A FORM inside WhatsApp — Meta's Flows.
 *
 * The published form is one screen with no times in it; the times travel with
 * the message, in `data`, so one form serves every service, master and day
 * (src/lib/booking/whatsapp-flow.ts). The answer comes back as an ordinary
 * incoming message of type `interactive` → `nfm_reply`, whose `response_json`
 * holds what the client picked.
 *
 * `flowToken` is ours: Meta hands it back untouched inside that JSON, and it
 * is the only thing tying a submission to the conversation it belongs to.
 */
export async function sendWhatsAppFlow({
  to, body, footer, flowId, flowToken, cta, screen, data, organizationId, channelConfigId, conversationId, contactId, leadId, extraMetadata,
}: {
  to: string
  body: string
  footer?: string | null
  flowId: string
  flowToken: string
  /** The button that opens the form; WhatsApp cuts it at 20 characters. */
  cta: string
  screen: string
  data: Record<string, unknown>
  organizationId: string
  channelConfigId?: string | null
  conversationId?: string | null
  contactId?: string
  leadId?: string
  extraMetadata?: Record<string, unknown>
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
  // The log keeps the words a person would have read; the form itself is not
  // text, so what it offered goes in the metadata beside it.
  const logged = body
  const metadata = { interactive: { flow: { flowId, screen, data } }, ...(extraMetadata ?? {}) }
  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "interactive",
        interactive: {
          type: "flow",
          body: { text: body.slice(0, 1024) },
          ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
          action: {
            name: "flow",
            parameters: {
              flow_message_version: "3",
              flow_id: flowId,
              flow_token: flowToken,
              flow_cta: cta.slice(0, 20),
              flow_action: "navigate",
              flow_action_payload: { screen, data },
            },
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const payload = await res.json()
    if (!res.ok) {
      const err = payload?.error?.message || `HTTP ${res.status}`
      await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error: err, ...metadata }, leadId, conversationId)
      return { success: false, error: err }
    }
    const messageId = payload?.messages?.[0]?.id
    await logMessage(organizationId, config, cleanPhone, logged, "sent", contactId, { waMessageId: messageId, ...metadata }, leadId, conversationId)
    return { success: true, messageId }
  } catch (err: any) {
    const error = err?.name === "TimeoutError" ? "timeout" : (err?.message || "request failed")
    await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error, ...metadata }, leadId, conversationId)
    return { success: false, error }
  }
}

export async function sendWhatsAppList({
  to, body, footer, buttonLabel, sectionTitle, rows, sections, organizationId, channelConfigId, conversationId, contactId, leadId, extraMetadata,
}: {
  to: string
  body: string
  footer?: string | null
  /** The button that opens the sheet; WhatsApp cuts it at 20 characters. */
  buttonLabel: string
  sectionTitle?: string | null
  rows: WhatsAppListRow[]
  /**
   * Rows grouped under their own headings — «11 noyabr», «12 noyabr». The
   * sheet then reads as a picker instead of repeating the date on every row.
   * `rows` stays the whole set: it is what the 1–10 limit is checked against,
   * what is logged, and what a provider without sections still receives.
   */
  sections?: { title: string; rowIds: string[] }[]
  organizationId: string
  channelConfigId?: string | null
  conversationId?: string | null
  contactId?: string
  leadId?: string
  extraMetadata?: Record<string, unknown>
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  if (rows.length < 1 || rows.length > 10) return { success: false, error: "a list message takes 1 to 10 rows" }
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
  const shown = rows.map((row) => ({
    id: row.id.slice(0, 200),
    title: row.title.slice(0, 24),
    ...(row.description ? { description: row.description.slice(0, 72) } : {}),
  }))
  const logged = `${body}\n\n${shown.map((row) => `• ${row.title}${row.description ? ` — ${row.description}` : ""}`).join("\n")}`
  const metadata = { interactive: { list: shown }, ...(extraMetadata ?? {}) }
  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: body.slice(0, 1024) },
          ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
          action: {
            button: buttonLabel.slice(0, 20),
            sections: sections?.length
              ? sections
                // A section may carry no heading: the last one holds «another
                // day», which belongs under none of them.
                .map((section) => ({ ...(section.title ? { title: section.title.slice(0, 24) } : {}), rows: shown.filter((row) => section.rowIds.includes(row.id)) }))
                .filter((section) => section.rows.length > 0)
              : [{ ...(sectionTitle ? { title: sectionTitle.slice(0, 24) } : {}), rows: shown }],
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const data = await res.json()
    if (!res.ok) {
      const err = data?.error?.message || `HTTP ${res.status}`
      await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error: err, ...metadata }, leadId, conversationId)
      return { success: false, error: err }
    }
    const messageId = data?.messages?.[0]?.id
    await logMessage(organizationId, config, cleanPhone, logged, "sent", contactId, { waMessageId: messageId, ...metadata }, leadId, conversationId)
    return { success: true, messageId }
  } catch (err: any) {
    const message = err?.message || "network error"
    await logMessage(organizationId, config, cleanPhone, logged, "failed", contactId, { error: message, ...metadata }, leadId, conversationId)
    return { success: false, error: message }
  }
}

/**
 * Send an OUTBOUND media message (media SEND, Slice 3b). Two-step Cloud API flow that keeps our
 * /uploads private: (1) upload the bytes to WhatsApp `POST /{phone-id}/media` → media_id, (2) send
 * the message referencing that id. Does NOT log a ChannelMessage — the POST /api/v1/inbox caller
 * persists the outbound row with mediaUrl pointing at our own /uploads copy.
 */
export async function sendWhatsAppMedia({
  to,
  buffer,
  mime,
  filename,
  caption,
  organizationId,
  channelConfigId,
  replyToMessageId,
  refs,
}: {
  to: string
  /** The bytes, or how to get them — read only when Meta does not have the file yet. */
  buffer: Buffer | (() => Promise<Buffer>)
  mime: string
  filename: string
  caption?: string
  organizationId: string
  /** The number to send from (see resolveSendingConfig). */
  channelConfigId?: string | null
  /** The `wamid` this answers (lib/inbox/message-quote). */
  replyToMessageId?: string | null
  /** Ids this file already has at the channel (lib/inbox/materials/provider-refs). */
  refs?: ProviderMediaRefs | null
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const config = await resolveSendingConfig(organizationId, channelConfigId)
  if (!config) return { success: false, error: "WhatsApp not configured for this tenant" }
  const refKey = `wa:${config.phoneNumberId}`
  const cleanPhone = to.replace(/[\s\-\(\)]/g, "").replace(/^\+/, "")
  const waType = mime.startsWith("image/") ? "image"
    : mime.startsWith("video/") ? "video"
    : mime.startsWith("audio/") ? "audio"
    : "document"
  try {
    // 1. The media id: kept from an earlier send, or a new upload (multipart).
    const upload = async (): Promise<{ id: string } | { error: string }> => {
      const bytes = typeof buffer === "function" ? await buffer() : buffer
      const fd = new FormData()
      fd.append("messaging_product", "whatsapp")
      fd.append("type", mime)
      fd.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename)
      const upRes = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}` },
        body: fd,
        // 25 seconds for a photo; two more for every megabyte of a catalogue.
        signal: AbortSignal.timeout(25_000 + Math.ceil(bytes.byteLength / (1024 * 1024)) * 2_000),
      })
      const upData = await upRes.json()
      if (!upRes.ok || !upData?.id) return { error: upData?.error?.message || `media upload HTTP ${upRes.status}` }
      await refs?.put(refKey, upData.id).catch(() => undefined)
      return { id: upData.id as string }
    }

    // 2. Send the message referencing the uploaded media id.
    const send = async (mediaId: string): Promise<{ messageId?: string } | { error: string }> => {
      const mediaObj: Record<string, unknown> = { id: mediaId }
      if (caption && waType !== "audio") mediaObj.caption = caption
      if (waType === "document") mediaObj.filename = filename
      const sendRes = await fetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: cleanPhone,
          type: waType,
          ...(replyToMessageId ? { context: { message_id: replyToMessageId } } : {}),
          [waType]: mediaObj,
        }),
        signal: AbortSignal.timeout(15_000),
      })
      const sendData = await sendRes.json()
      return sendRes.ok ? { messageId: sendData?.messages?.[0]?.id } : { error: sendData?.error?.message || `send HTTP ${sendRes.status}` }
    }

    const kept = refs?.peek(refKey) ?? null
    if (kept) {
      const sent = await send(kept)
      if (!("error" in sent)) return { success: true, messageId: sent.messageId }
      // Meta no longer knows this id, or refuses the send for another reason: one upload more tells which.
      await refs?.forget(refKey).catch(() => undefined)
    }
    const uploaded = await upload()
    if ("error" in uploaded) return { success: false, error: uploaded.error }
    const sent = await send(uploaded.id)
    if ("error" in sent) return { success: false, error: sent.error }
    return { success: true, messageId: sent.messageId }
  } catch (err: any) {
    return { success: false, error: err?.message || "network error" }
  }
}

// ─── Template sync with Meta ────────────────────────────────────────
//
// Fetches approved templates from Graph API and upserts them into the
// whatsapp_templates table. Called from the admin UI "Sync" button.
export async function syncTemplatesFromMeta(organizationId: string, opts: { channelConfigId?: string } = {}): Promise<{
  success: boolean
  synced: number
  error?: string
}> {
  const config = await resolveWhatsAppConfig(organizationId, opts)
  if (!config) {
    return { success: false, synced: 0, error: "WhatsApp not configured" }
  }
  if (!config.businessAccountId) {
    return { success: false, synced: 0, error: "businessAccountId missing — configure it in /settings/channels/whatsapp" }
  }

  let totalSynced = 0
  let nextUrl: string | null = `${GRAPH_API_BASE}/${config.businessAccountId}/message_templates?fields=name,language,status,category,components&limit=100`

  try {
    while (nextUrl) {
      const res: Response = await fetch(nextUrl, {
        signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${config.accessToken}` },
      })
      const data: any = await res.json()
      if (!res.ok) {
        return { success: false, synced: totalSynced, error: data?.error?.message || `HTTP ${res.status}` }
      }

      for (const t of (data.data || []) as any[]) {
        const { variables, bodyText, headerType, headerText, footerText, buttons } = extractTemplateParts(t.components || [])

        await prisma.whatsAppTemplate.upsert({
          where: {
            organizationId_channelConfigId_name_language: {
              organizationId,
              channelConfigId: config.id,
              name: t.name,
              language: t.language,
            },
          },
          update: {
            channelConfigId: config.id,
            status: t.status || "PENDING",
            category: t.category || "UTILITY",
            bodyText, headerType, headerText, footerText,
            buttons, variables,
            rawMeta: t,
            lastSyncAt: new Date(),
          },
          create: {
            organizationId,
            channelConfigId: config.id,
            metaTemplateId: t.id?.toString() || null,
            name: t.name,
            language: t.language,
            status: t.status || "PENDING",
            category: t.category || "UTILITY",
            bodyText, headerType, headerText, footerText,
            buttons, variables,
            rawMeta: t,
          },
        })
        totalSynced++
      }

      nextUrl = data.paging?.next || null
    }

    await prisma.channelConfig.update({
      where: { id: config.id },
      data: { lastTemplateSyncAt: new Date() },
    })

    return { success: true, synced: totalSynced }
  } catch (err: any) {
    return { success: false, synced: totalSynced, error: err?.message || "network error" }
  }
}

export function normalizeWhatsAppTemplateName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
}

function extractPositionalTemplateVariables(bodyText: string): string[] {
  const matches = bodyText.match(/\{\{\d+\}\}/g) || []
  return Array.from(new Set(matches.map((match) => match.replace(/[{}]/g, ""))))
}

export async function createWhatsAppTemplateInMeta(
  organizationId: string,
  input: CreateWhatsAppTemplateInput,
  opts: { channelConfigId?: string } = {},
): Promise<{
  success: boolean
  status?: number
  template?: {
    id: string
    name: string
    language: string
    category: string
    status: string
    metaTemplateId: string | null
  }
  error?: string
  data?: Record<string, unknown>
}> {
  const config = await resolveWhatsAppConfig(organizationId, opts)
  if (!config) {
    return { success: false, error: "WhatsApp not configured" }
  }
  if (!config.businessAccountId) {
    return { success: false, error: "businessAccountId missing — configure it in /settings/channels/whatsapp" }
  }

  const name = normalizeWhatsAppTemplateName(input.name)
  const language = input.language.trim()
  const category = input.category
  const bodyText = input.bodyText.trim()
  const footerText = input.footerText?.trim() || null

  if (!/^[a-z0-9_]{1,512}$/.test(name)) {
    return { success: false, error: "Template name must contain only lowercase letters, numbers, and underscores" }
  }
  if (!language || language.length > 20) {
    return { success: false, error: "Template language is required" }
  }
  if (!bodyText) {
    return { success: false, error: "Template body is required" }
  }

  const variables = extractPositionalTemplateVariables(bodyText)
  const sampleValues = input.sampleValues || []
  const bodyComponent: Record<string, unknown> = {
    type: "BODY",
    text: bodyText,
  }
  if (variables.length > 0) {
    bodyComponent.example = {
      body_text: [variables.map((variable, index) => sampleValues[index]?.trim() || `Sample ${variable}`)],
    }
  }

  const components: Record<string, unknown>[] = [bodyComponent]
  if (footerText) {
    components.push({ type: "FOOTER", text: footerText })
  }

  try {
    const res = await fetch(`${GRAPH_API_BASE}/${config.businessAccountId}/message_templates`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        language,
        category,
        components,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const data = await readJsonObject(res)
    if (!res.ok) {
      return {
        success: false,
        status: res.status,
        error: graphErrorMessage(data, `Graph HTTP ${res.status}`),
        data,
      }
    }

    const status = typeof data.status === "string" ? data.status : "PENDING"
    const metaTemplateId = typeof data.id === "string" || typeof data.id === "number"
      ? String(data.id)
      : null

    const template = await prisma.whatsAppTemplate.upsert({
      where: {
        organizationId_channelConfigId_name_language: {
          organizationId,
          channelConfigId: config.id,
          name,
          language,
        },
      },
      update: {
        channelConfigId: config.id,
        metaTemplateId,
        status,
        category,
        bodyText,
        headerType: null,
        headerText: null,
        footerText,
        buttons: null,
        variables,
        rawMeta: { ...data, components },
        lastSyncAt: new Date(),
      },
      create: {
        organizationId,
        channelConfigId: config.id,
        metaTemplateId,
        name,
        language,
        status,
        category,
        bodyText,
        headerType: null,
        headerText: null,
        footerText,
        buttons: null,
        variables,
        rawMeta: { ...data, components },
      },
    })

    await prisma.channelConfig.update({
      where: { id: config.id },
      data: { lastTemplateSyncAt: new Date() },
    })

    return {
      success: true,
      status: res.status,
      template: {
        id: template.id,
        name: template.name,
        language: template.language,
        category: template.category,
        status: template.status,
        metaTemplateId: template.metaTemplateId,
      },
      data,
    }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "network error" }
  }
}

function extractTemplateParts(components: any[]): {
  variables: string[]
  bodyText: string | null
  headerType: string | null
  headerText: string | null
  footerText: string | null
  buttons: any
} {
  let bodyText: string | null = null
  let headerType: string | null = null
  let headerText: string | null = null
  let footerText: string | null = null
  let buttons: any = null
  const variables = new Set<string>()

  for (const c of components) {
    if (c.type === "BODY") {
      bodyText = c.text || null
      // Prefer named parameters when Meta returns them.
      const named: string[] = c.example?.body_text_named_params?.map((p: any) => p.param_name) || []
      if (named.length) {
        for (const n of named) variables.add(n)
      } else if (bodyText) {
        const matches = bodyText.match(/\{\{\d+\}\}/g) || []
        for (const m of matches) variables.add(m.replace(/[{}]/g, ""))
      }
    } else if (c.type === "HEADER") {
      headerType = c.format || null
      headerText = c.text || null
    } else if (c.type === "FOOTER") {
      footerText = c.text || null
    } else if (c.type === "BUTTONS") {
      buttons = c.buttons || c
    }
  }

  return {
    variables: Array.from(variables),
    bodyText,
    headerType,
    headerText,
    footerText,
    buttons,
  }
}

// ─── Validate credentials ────────────────────────────────────────────
export async function validateWhatsAppCredentials(
  organizationId: string,
  opts: { channelConfigId?: string } = {},
): Promise<{ ok: boolean; verifiedName?: string; displayPhoneNumber?: string; error?: string }> {
  const config = await resolveWhatsAppConfig(organizationId, opts)
  if (!config) return { ok: false, error: "WhatsApp not configured" }

  try {
    const res = await fetch(
      `${GRAPH_API_BASE}/${config.phoneNumberId}?fields=verified_name,display_phone_number`,
      { signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${config.accessToken}` } },
    )
    const data = await res.json()
    if (!res.ok) return { ok: false, error: data?.error?.message || `HTTP ${res.status}` }

    await prisma.channelConfig.update({
      where: { id: config.id },
      data: { lastValidatedAt: new Date() },
    })

    return {
      ok: true,
      verifiedName: data.verified_name,
      displayPhoneNumber: data.display_phone_number,
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || "network error" }
  }
}

// ─── internal: message log helper ────────────────────────────────────
async function logMessage(
  organizationId: string,
  config: WhatsAppConfig,
  to: string,
  body: string,
  status: "sent" | "failed",
  contactId: string | undefined,
  extraMeta: Record<string, any>,
  leadId?: string,
  conversationId?: string | null,
) {
  try {
    await prisma.channelMessage.create({
      data: {
        organizationId,
        channelConfigId: config.id,
        direction: "outbound",
        channelType: "whatsapp",
        from: config.phoneNumberId,
        to,
        body,
        status,
        externalId: extraMeta.waMessageId,
        metadata: { channel: "whatsapp", ...extraMeta },
        contactId,
        leadId,
        conversationId,
      },
    })
  } catch { /* logging failure must not break the send flow */ }
}
