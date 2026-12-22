import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { loginCodeSenderOrganizationId, loginCodeSenderPhoneNumberId } from "@/lib/mtm/whatsapp-login-code"
import { isCloudApiPaused } from "@/lib/whatsapp-account-update"
import {
  WHATSAPP_KEY_DEAD_NOTIFICATION_KIND,
  WHATSAPP_NUMBER_NOTIFICATION_ENTITY,
  whatsAppKeyNotificationText,
  type WhatsAppKeyEvent,
} from "@/lib/whatsapp-number-notice"

/**
 * Does Meta still accept the key of every connected WhatsApp number — asked once an hour, so that a key that
 * died is heard about within the hour and not when a customer complains.
 *
 * Owner, 2026-12-22 («Сделать оба»). The key of the number LeadDrive writes from for every company — sign-in
 * codes of Route Field and Time, signing codes and links, loyalty and trial codes — was a sixty-day one and
 * expired on 21.12 at 12:12 UTC. Every send failed with Meta's «the token has expired» for 28 hours and nothing
 * said so: it was found by chance, while a help video was being recorded.
 *
 * What the watch does:
 *  - asks Meta about each active number's key (`GET /<phone number id>`). Only Meta's own «this token is not
 *    valid» (error 190) counts as dead; a timeout, a rate limit or any other refusal is «not known», and what
 *    is not known changes nothing — a bad network minute must not tell anybody their key died;
 *  - keeps what it learned on the number's own row (`settings.keyWatch`): the state, since when, and when Meta
 *    last answered. Production's housekeeping watch on the dev box reads that (scripts/backup/host-health-watch)
 *    and writes to the owner's Telegram;
 *  - tells the organization's administrators — the bell, the push and a letter — when the key dies, once a day
 *    while it stays dead, and when it works again;
 *  - once a day asks Meta when the key runs out (`debug_token`) and says so a week ahead. Best effort: Meta
 *    answers that only to the app the key belongs to, and no answer is simply no warning.
 *
 * Runs inside the RLS bypass of the scheduled route: `channel_configs` is a tenant table read across tenants.
 */

const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"
const ASK_TIMEOUT_MS = 8_000
const DAY_MS = 24 * 60 * 60_000
/** Meta: «Error validating access token» — expired, revoked, the password changed, the app removed. */
const META_INVALID_TOKEN = 190
/** A key that runs out within this many days is told about. */
export const KEY_EXPIRY_WARN_DAYS = 7
/** One run never asks Meta about more numbers than this. */
const MAX_NUMBERS = 300
type Fetch = typeof fetch

export type KeyVerdict =
  | { state: "ok" }
  | { state: "dead"; subcode: number | null }
  /** Meta did not say: nothing is concluded. */
  | { state: "unknown"; reason: string }

/** What Meta says of this key now. */
export async function askMetaAboutKey(key: { accessToken: string; phoneNumberId: string }, doFetch: Fetch = fetch): Promise<KeyVerdict> {
  let response: Response
  try {
    response = await doFetch(`${GRAPH_API_BASE}/${encodeURIComponent(key.phoneNumberId)}?fields=id`, {
      headers: { Authorization: `Bearer ${key.accessToken}` },
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    })
  } catch (error) {
    return { state: "unknown", reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network" }
  }
  if (response.ok) return { state: "ok" }
  const body = (await response.json().catch(() => null)) as { error?: { code?: number; error_subcode?: number } } | null
  const code = body?.error?.code
  if (code === META_INVALID_TOKEN) return { state: "dead", subcode: body?.error?.error_subcode ?? null }
  return { state: "unknown", reason: code ? `meta_${code}` : `http_${response.status}` }
}

/**
 * When the key runs out: a moment, `null` for a key that never does, `undefined` when Meta did not say.
 * `debug_token` answers to the app the key belongs to, so the app's own token is used when the number's row
 * holds the app secret; otherwise the key is asked about itself, which Meta allows only sometimes.
 */
export async function askMetaWhenKeyExpires(
  key: { accessToken: string; appSecret: string | null },
  doFetch: Fetch = fetch,
): Promise<Date | null | undefined> {
  try {
    let asker = key.accessToken
    if (key.appSecret) {
      const app = await doFetch(`${GRAPH_API_BASE}/app?fields=id`, { headers: { Authorization: `Bearer ${key.accessToken}` }, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) })
      const answer = app.ok ? ((await app.json().catch(() => null)) as { id?: unknown } | null) : null
      if (typeof answer?.id === "string") asker = `${answer.id}|${key.appSecret}`
    }
    // Graph takes both tokens only as query values; the address is never logged.
    const response = await doFetch(
      `${GRAPH_API_BASE}/debug_token?input_token=${encodeURIComponent(key.accessToken)}&access_token=${encodeURIComponent(asker)}`,
      { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) },
    )
    if (!response.ok) return undefined
    const data = ((await response.json().catch(() => null)) as { data?: { is_valid?: unknown; expires_at?: unknown } } | null)?.data
    if (!data || data.is_valid !== true || typeof data.expires_at !== "number") return undefined
    // Meta writes «never» as 0.
    return data.expires_at === 0 ? null : new Date(data.expires_at * 1000)
  } catch {
    return undefined
  }
}

/** What the number's row remembers between runs. */
export type KeyWatchState = {
  state: "ok" | "dead"
  /** Since when the key has been in this state, as far as the watch saw. */
  since: string
  /** The last time Meta answered about the key at all. */
  checkedAt: string
  /** The number LeadDrive writes from for every company. */
  platform?: boolean
  /** How many whole days of a dead key have been reminded about. */
  reminded?: number
  /** When the key runs out; null — never; absent — Meta did not say. */
  expiresAt?: string | null
  expiryCheckedAt?: string
  /** The end that has been warned about: a new key with a new end is warned about again. */
  expiryToldFor?: string
}

function readKeyWatch(settings: unknown): KeyWatchState | null {
  const stored = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>).keyWatch : null
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null
  const value = stored as Record<string, unknown>
  if ((value.state !== "ok" && value.state !== "dead") || typeof value.since !== "string" || typeof value.checkedAt !== "string") return null
  return value as unknown as KeyWatchState
}

type KeyNotice = { event: WhatsAppKeyEvent; key: string; days?: number }

/**
 * What a run concludes from Meta's answer and what the row remembered: the state to keep and what to say.
 * Pure — the clock is an argument. A dead key is told about at once, then once for every whole day it stays
 * dead, then once when it works again; however often the run repeats, each of those is said once.
 */
export function keyWatchStep(
  previous: KeyWatchState | null,
  verdict: KeyVerdict,
  now: Date,
): { next: KeyWatchState | null; tell: KeyNotice | null } {
  if (verdict.state === "unknown") return { next: null, tell: null }
  const at = now.toISOString()
  const expiry = previous ? { expiresAt: previous.expiresAt, expiryCheckedAt: previous.expiryCheckedAt, expiryToldFor: previous.expiryToldFor } : {}
  if (verdict.state === "ok") {
    if (previous?.state === "dead") {
      // A replaced key has its own end: what was known of the old one is forgotten.
      return { next: { state: "ok", since: at, checkedAt: at }, tell: { event: "works", key: `works:${previous.since}` } }
    }
    return { next: { ...expiry, state: "ok", since: previous?.since ?? at, checkedAt: at }, tell: null }
  }
  if (previous?.state !== "dead") {
    return { next: { state: "dead", since: at, checkedAt: at }, tell: { event: "dead", key: `dead:${at}` } }
  }
  const days = Math.floor((now.getTime() - new Date(previous.since).getTime()) / DAY_MS)
  if (days >= 1 && days > (previous.reminded ?? 0)) {
    return { next: { ...previous, checkedAt: at, reminded: days }, tell: { event: "still_dead", key: `dead:${previous.since}:day-${days}` } }
  }
  return { next: { ...previous, checkedAt: at }, tell: null }
}

/** Is it time to ask Meta when this key runs out? Once a day, and only of a key that works. */
export function expiryCheckDue(state: KeyWatchState, now: Date): boolean {
  return state.state === "ok" && (!state.expiryCheckedAt || now.getTime() - new Date(state.expiryCheckedAt).getTime() >= DAY_MS)
}

/** The warning a week before a working key runs out — once for each end Meta names. */
export function keyExpiryStep(state: KeyWatchState, now: Date): { next: KeyWatchState; tell: KeyNotice | null } {
  if (state.state !== "ok" || typeof state.expiresAt !== "string" || state.expiryToldFor === state.expiresAt) return { next: state, tell: null }
  const left = new Date(state.expiresAt).getTime() - now.getTime()
  if (!(left > 0 && left <= KEY_EXPIRY_WARN_DAYS * DAY_MS)) return { next: state, tell: null }
  return {
    next: { ...state, expiryToldFor: state.expiresAt },
    tell: { event: "expires_soon", key: `expires:${state.expiresAt}`, days: Math.max(1, Math.ceil(left / DAY_MS)) },
  }
}

type NumberRow = {
  id: string
  organizationId: string
  configName: string
  displayName: string | null
  accessToken: string | null
  apiKey: string | null
  phoneNumberId: string | null
  phoneNumber: string | null
  appSecret: string | null
  settings: unknown
}

export type WhatsAppKeyWatchRun = { asked: number; ok: number; dead: number; unknown: number; told: number }

export async function runWhatsAppKeyWatch(
  now: Date = new Date(),
  deps: { fetch?: Fetch; env?: Record<string, string | undefined> } = {},
): Promise<WhatsAppKeyWatchRun> {
  const doFetch = deps.fetch ?? fetch
  const env = deps.env ?? process.env
  const run: WhatsAppKeyWatchRun = { asked: 0, ok: 0, dead: 0, unknown: 0, told: 0 }
  const platformOrganization = loginCodeSenderOrganizationId(env)
  const platformNumber = loginCodeSenderPhoneNumberId(env)

  const rows: NumberRow[] = await prisma.channelConfig.findMany({
    where: { channelType: "whatsapp", isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_NUMBERS,
    select: {
      id: true, organizationId: true, configName: true, displayName: true, accessToken: true, apiKey: true,
      phoneNumberId: true, phoneNumber: true, appSecret: true, settings: true,
    },
  })

  for (const row of rows) {
    // One number's trouble — a row that cannot be written, a notice that cannot be made — is not the others'.
    try {
      await watchNumber(row)
    } catch (error) {
      console.error("[whatsapp-key-watch] number skipped", JSON.stringify({ channel: row.id, error: error instanceof Error ? error.name : typeof error }))
    }
  }
  return run

  async function watchNumber(row: NumberRow): Promise<void> {
    // The key a send would use (lib/whatsapp, resolveWhatsAppConfig): the new columns first, the old ones after.
    const accessToken = row.accessToken || row.apiKey
    const phoneNumberId = row.phoneNumberId || row.phoneNumber
    if (!accessToken || !phoneNumberId) return
    // Meta itself said this number is being re-registered: its sends are held, and its key is not the news.
    if (isCloudApiPaused(row.settings)) return

    run.asked += 1
    const verdict = await askMetaAboutKey({ accessToken, phoneNumberId }, doFetch)
    run[verdict.state] += 1
    const previous = readKeyWatch(row.settings)
    const step = keyWatchStep(previous, verdict, now)
    if (!step.next) return

    const platform = row.organizationId === platformOrganization && phoneNumberId === platformNumber
    let next: KeyWatchState = { ...step.next }
    if (platform) next.platform = true
    else delete next.platform

    if (expiryCheckDue(next, now)) {
      const expiresAt = await askMetaWhenKeyExpires({ accessToken, appSecret: row.appSecret }, doFetch)
      next.expiryCheckedAt = now.toISOString()
      if (expiresAt === undefined) delete next.expiresAt
      else next.expiresAt = expiresAt ? expiresAt.toISOString() : null
    }
    const expiry = keyExpiryStep(next, now)
    next = expiry.next

    // Said before it is remembered: of a run that dies in between, «works again», the daily reminder and the
    // warning are written once all the same (the notification's own key), and «the key died» may be said a
    // second time an hour later — twice is the better of the two mistakes.
    const number = (row.displayName || row.configName || "WhatsApp").trim()
    for (const tell of [step.tell, expiry.tell]) {
      if (!tell) continue
      run.told += await tellAdministrators(row, tell.event, tell.key, { number, platform, days: tell.days })
    }

    // Only this key of the settings is written, and in the database: a Save of the channel's form made in the
    // same second keeps its other keys. `updatedAt` stays — nobody edited the row.
    await prisma.$executeRaw`
      UPDATE channel_configs
      SET settings = jsonb_set(CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END, '{keyWatch}', ${JSON.stringify(next)}::jsonb)
      WHERE id = ${row.id}`
  
  }
}

/** The organization's working administrators hear it: the bell and a letter; a dead key also rings the phone. */
async function tellAdministrators(
  row: { id: string; organizationId: string },
  event: WhatsAppKeyEvent,
  key: string,
  input: { number: string; platform: boolean; days?: number },
): Promise<number> {
  const admins: { id: string; preferredLanguage: string | null }[] = await prisma.user.findMany({
    where: { organizationId: row.organizationId, isActive: true, role: { in: ["admin", "superadmin"] } },
    orderBy: { id: "asc" },
    select: { id: true, preferredLanguage: true },
  })
  let told = 0
  for (const admin of admins) {
    const words = whatsAppKeyNotificationText(admin.preferredLanguage, event, input)
    const written = await createNotification({
      organizationId: row.organizationId,
      userId: admin.id,
      type: event === "works" ? "success" : event === "expires_soon" ? "warning" : "error",
      title: words.title,
      message: words.message,
      entityType: WHATSAPP_NUMBER_NOTIFICATION_ENTITY,
      entityId: row.id,
      email: true,
      // Only the death rings the phone (and the employees' Telegram bot, for whoever linked it).
      ...(event === "dead" ? { push: true, kind: WHATSAPP_KEY_DEAD_NOTIFICATION_KIND } : {}),
      idempotencyKey: `whatsapp-key:${row.id}:${key}`,
    })
    if (written) told += 1
  }
  return told
}

