/**
 * The member hears about their points in WhatsApp (owner 2026-12-04, «клиент
 * видит баллы», mockup approved «Да, делай»).
 *
 * One switch in the loyalty builder (`settings.loyaltyWhatsApp`). When it is
 * on, every movement of a member's points — earned at the till, by an invoice,
 * by hand; spent on a reward or taken off by hand — reaches them as a message
 * from the company's own number: how many points, the balance now, and a
 * button that opens their card (src/lib/loyalty/card-link.ts). Expiry is not
 * told: there is no template for it, and the next message names the balance.
 *
 * Nothing is sent to anybody when the switch is turned on. Only movements
 * after that moment are told: a member learns about the messages with their
 * next purchase, and every message ends with how to stop them (STOP).
 *
 * The job runs from the every-minute campaign tick, reads the movements
 * itself and needs nothing from the paths that write them — the till, the
 * invoice hook, the member page, the portal all keep writing as before.
 *
 *   - A movement waits a minute of quiet, so a purchase and its correction a
 *     few seconds later are one message.
 *   - After a message, the member's next one waits ten minutes: several
 *     purchases in a row are one message with their sum.
 *   - Movements in the two directions are separate messages, in order: «+12,
 *     balance 320», then «−150, balance 170».
 *   - Each member's movements are claimed by moving `whatsappNoticedThrough`
 *     with a compare-and-swap BEFORE anything is sent. Two overlapping runs
 *     cannot both claim them, and a send that throws is not retried: a
 *     movement is told at most once.
 *
 * Who is not written to, and the reason is kept on the member page: a member
 * who answered STOP (the WhatsApp opt-out every channel honours), one who
 * turned the messages off on their card, a template Meta has not approved yet,
 * a number that is no longer connected. A member without a phone number is
 * simply skipped.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { resolveWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import type { Locale } from "@/i18n/routing"
import { cardToken, sampleCardToken } from "./card-link"
import {
  GRAPH_API_BASE,
  LOYALTY_TEMPLATE_NAMES,
  templateLanguage,
  type LoyaltyTemplateKind,
} from "./whatsapp-templates"

export const LOYALTY_WHATSAPP_SETTING = "loyaltyWhatsApp"
/** A movement is told once nothing has moved on the account for this long. */
export const NOTICE_QUIET_MS = 60_000
/** A member's messages are at least this far apart. */
export const NOTICE_GAP_MS = 10 * 60_000
/** Movements older than this are never told: a message two days late is noise. */
export const NOTICE_LOOKBACK_MS = 48 * 3_600_000
/** Members handled per organization per tick. */
const ACCOUNTS_PER_TICK = 40
const SEND_TIMEOUT_MS = 10_000

const TOLD_TYPES = ["earn", "redeem", "adjustment_credit", "adjustment_debit"]

type Fetch = typeof fetch

export interface LoyaltyWhatsAppSetting {
  enabled: boolean
  channelConfigId: string | null
  /** Only movements after this are told. */
  enabledAt: Date | null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function readLoyaltyWhatsAppSetting(settings: unknown): LoyaltyWhatsAppSetting {
  const value = record(record(settings)[LOYALTY_WHATSAPP_SETTING])
  const enabledAt = typeof value.enabledAt === "string" ? new Date(value.enabledAt) : null
  return {
    enabled: value.enabled === true,
    channelConfigId: typeof value.channelConfigId === "string" && value.channelConfigId ? value.channelConfigId : null,
    enabledAt: enabledAt && !Number.isNaN(enabledAt.getTime()) ? enabledAt : null,
  }
}

export interface Movement {
  delta: number
  createdAt: Date
}

export interface NoticeRun {
  kind: Extract<LoyaltyTemplateKind, "earned" | "spent">
  points: number
  /** The last movement of the run. */
  through: Date
}

/** Movements in time order, cut where the direction changes: each run is one message. */
export function noticeRuns(movements: readonly Movement[]): NoticeRun[] {
  const runs: NoticeRun[] = []
  for (const movement of [...movements].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (movement.delta === 0) continue
    const kind = movement.delta > 0 ? "earned" : "spent"
    const last = runs[runs.length - 1]
    if (last && last.kind === kind) {
      last.points += Math.abs(movement.delta)
      last.through = movement.createdAt
    } else {
      runs.push({ kind, points: Math.abs(movement.delta), through: movement.createdAt })
    }
  }
  return runs
}

/**
 * Is this member's batch ready? Nothing moved for a minute, and the last
 * message is ten minutes old.
 */
export function batchIsDue(newest: Date, lastSentAt: Date | null, now: Date): boolean {
  if (now.getTime() - newest.getTime() < NOTICE_QUIET_MS) return false
  return !lastSentAt || now.getTime() - lastSentAt.getTime() >= NOTICE_GAP_MS
}

export type MemberReach =
  | { ok: true; phone: string }
  | { ok: false; reason: "no_phone" | "stopped" | "turned_off" }

type ContactRow = { phone: string | null; phones: string[] }

/** Where a member is written to, or why not. Runs in the tenant scope. */
export async function memberReach(
  orgId: string,
  account: { contactId: string; whatsappNoticesOffAt: Date | null },
  timezone: string | null,
): Promise<MemberReach> {
  const [contact, stop]: [ContactRow | null, { id: string } | null] = await Promise.all([
    prisma.contact.findFirst({ where: { id: account.contactId, organizationId: orgId }, select: { phone: true, phones: true } }),
    prisma.channelPreference.findFirst({
      where: { organizationId: orgId, contactId: account.contactId, channel: "whatsapp", isOptedIn: false },
      select: { id: true },
    }),
  ])
  if (stop) return { ok: false, reason: "stopped" }
  if (account.whatsappNoticesOffAt) return { ok: false, reason: "turned_off" }
  const country = signerCountryCode(timezone)
  const phone = [contact?.phone, ...(contact?.phones ?? [])].map((value) => signerPhone(value, country)).find(Boolean) ?? null
  return phone ? { ok: true, phone } : { ok: false, reason: "no_phone" }
}

export type TemplateSend =
  | { status: "sent"; messageId: string | null }
  | { status: "failed"; reason: string }

/** One template message from the company's number. Meta's error goes back as its code, never its text. */
export async function sendLoyaltyTemplate(
  config: WhatsAppConfig,
  input: { to: string; kind: LoyaltyTemplateKind; locale: Locale; body: string[]; token: string },
  deps: { fetch?: Fetch } = {},
): Promise<TemplateSend> {
  const doFetch = deps.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(`${GRAPH_API_BASE}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.to.replace(/\D/g, ""),
        type: "template",
        template: {
          name: LOYALTY_TEMPLATE_NAMES[input.kind],
          language: { code: templateLanguage(input.locale) },
          components: [
            { type: "body", parameters: input.body.map((text) => ({ type: "text", text: text.replace(/\s+/g, " ").trim().slice(0, 120) })) },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: input.token }] },
          ],
        },
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
  } catch (error) {
    return { status: "failed", reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network" }
  }
  const body = (await response.json().catch(() => null)) as { messages?: Array<{ id?: string }>; error?: { code?: number } } | null
  if (response.ok) return { status: "sent", messageId: body?.messages?.[0]?.id ?? null }
  const code = body?.error?.code
  return { status: "failed", reason: typeof code === "number" ? `meta_${code}` : `http_${response.status}` }
}

async function approvedKinds(orgId: string, channelConfigId: string, locale: Locale): Promise<Set<LoyaltyTemplateKind>> {
  const rows: Array<{ name: string }> = await prisma.whatsAppTemplate.findMany({
    where: {
      organizationId: orgId,
      channelConfigId,
      language: templateLanguage(locale),
      status: "APPROVED",
      name: { in: Object.values(LOYALTY_TEMPLATE_NAMES) },
    },
    select: { name: true },
  })
  const names = new Set(rows.map((row) => row.name))
  return new Set((Object.keys(LOYALTY_TEMPLATE_NAMES) as LoyaltyTemplateKind[]).filter((kind) => names.has(LOYALTY_TEMPLATE_NAMES[kind])))
}

interface OrgSender {
  orgId: string
  name: string
  locale: Locale
  timezone: string | null
  setting: LoyaltyWhatsAppSetting
  config: WhatsAppConfig | null
  approved: Set<LoyaltyTemplateKind>
}

async function loadSender(orgId: string, organization: { name: string; settings: unknown }): Promise<OrgSender> {
  const setting = readLoyaltyWhatsAppSetting(organization.settings)
  const locale = organizationLocale(organization.settings)
  // Only the number chosen in the builder: a disconnected one must not hand
  // the messages to another number the members do not know.
  const config = setting.channelConfigId ? await resolveWhatsAppConfig(orgId, { channelConfigId: setting.channelConfigId }) : null
  return {
    orgId,
    name: organization.name,
    locale,
    timezone: organizationTimezone(organization.settings),
    setting,
    config,
    approved: config ? await approvedKinds(orgId, config.id, locale) : new Set(),
  }
}

type AccountRow = {
  id: string
  contactId: string
  points: number
  cardLinkVersion: number
  whatsappNoticesOffAt: Date | null
  whatsappNoticedThrough: Date | null
  whatsappNoticeSentAt: Date | null
}

async function writeMessage(data: {
  organizationId: string
  loyaltyAccountId: string
  kind: LoyaltyTemplateKind
  points: number
  balance: number
  channelConfigId: string | null
  waMessageId?: string | null
  status: "sent" | "failed" | "not_sent"
  reason?: string | null
  now: Date
}) {
  await prisma.loyaltyWhatsAppMessage.create({
    data: {
      organizationId: data.organizationId,
      loyaltyAccountId: data.loyaltyAccountId,
      kind: data.kind,
      points: data.points,
      balance: data.balance,
      channelConfigId: data.channelConfigId,
      waMessageId: data.waMessageId ?? null,
      status: data.status,
      reason: data.reason ?? null,
      createdAt: data.now,
      statusAt: data.now,
    },
  })
}

/** Why a message cannot go before the member is even looked at, or null. */
function senderRefusal(sender: OrgSender, kind: LoyaltyTemplateKind): string | null {
  if (!sender.config) return "no_number"
  if (!sender.approved.has(kind)) return "template_pending"
  return null
}

/** Tell one member about their claimed movements. Runs in the tenant scope. */
async function tellMember(
  sender: OrgSender,
  account: AccountRow,
  runs: NoticeRun[],
  now: Date,
  deps: { fetch?: Fetch },
): Promise<{ sent: number; notSent: number; failed: number }> {
  const outcome = { sent: 0, notSent: 0, failed: 0 }
  const fresh: { points: number } | null = await prisma.loyaltyAccount.findFirst({
    where: { id: account.id, organizationId: sender.orgId },
    select: { points: true },
  })
  const pointsNow = fresh?.points ?? account.points
  const reach = await memberReach(sender.orgId, account, sender.timezone)
  if (!reach.ok && reach.reason === "no_phone") return outcome
  const token = cardToken(account.id, account.cardLinkVersion)

  for (const run of runs) {
    // The balance right after this run: today's balance less whatever moved later.
    const later: { _sum: { delta: number | null } } = await prisma.loyaltyTransaction.aggregate({
      where: { organizationId: sender.orgId, loyaltyAccountId: account.id, createdAt: { gt: run.through } },
      _sum: { delta: true },
    })
    const balance = Math.max(0, pointsNow - (later._sum.delta ?? 0))
    const base = {
      organizationId: sender.orgId,
      loyaltyAccountId: account.id,
      kind: run.kind,
      points: run.points,
      balance,
      channelConfigId: sender.config?.id ?? null,
      now,
    }
    const refusal = senderRefusal(sender, run.kind) ?? (reach.ok ? null : reach.reason) ?? (token ? null : "no_secret")
    if (refusal || !reach.ok || !sender.config || !token) {
      await writeMessage({ ...base, status: "not_sent", reason: refusal ?? "no_secret" })
      outcome.notSent++
      continue
    }
    const result = await sendLoyaltyTemplate(
      sender.config,
      { to: reach.phone, kind: run.kind, locale: sender.locale, body: [sender.name, String(run.points), String(balance)], token },
      deps,
    )
    if (result.status === "sent") {
      await writeMessage({ ...base, status: "sent", waMessageId: result.messageId })
      outcome.sent++
    } else {
      await writeMessage({ ...base, status: "failed", reason: result.reason })
      outcome.failed++
    }
  }
  return outcome
}

export interface NoticeSummary {
  organizations: number
  members: number
  sent: number
  notSent: number
  failed: number
  /** Claimed by another run between reading and claiming. */
  skipped: number
}

type PendingRow = { loyaltyAccountId: string; delta: number; createdAt: Date }

async function runOrganization(
  orgId: string,
  organization: { name: string; settings: unknown },
  now: Date,
  deps: { fetch?: Fetch },
  summary: NoticeSummary,
) {
  const sender = await loadSender(orgId, organization)
  if (!sender.setting.enabled || !sender.setting.enabledAt) return
  const since = new Date(Math.max(sender.setting.enabledAt.getTime(), now.getTime() - NOTICE_LOOKBACK_MS))

  const movements: PendingRow[] = await prisma.loyaltyTransaction.findMany({
    where: { organizationId: orgId, type: { in: TOLD_TYPES }, createdAt: { gt: since } },
    select: { loyaltyAccountId: true, delta: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: 2_000,
  })
  if (movements.length === 0) return
  const byAccount = new Map<string, PendingRow[]>()
  for (const movement of movements) {
    byAccount.set(movement.loyaltyAccountId, [...(byAccount.get(movement.loyaltyAccountId) ?? []), movement])
  }
  const accounts: AccountRow[] = await prisma.loyaltyAccount.findMany({
    where: { organizationId: orgId, id: { in: [...byAccount.keys()] } },
    select: {
      id: true, contactId: true, points: true, cardLinkVersion: true,
      whatsappNoticesOffAt: true, whatsappNoticedThrough: true, whatsappNoticeSentAt: true,
    },
  })

  let handled = 0
  for (const account of accounts) {
    if (handled >= ACCOUNTS_PER_TICK) break
    const cursor = account.whatsappNoticedThrough
    const pending = (byAccount.get(account.id) ?? []).filter((movement) => !cursor || movement.createdAt > cursor)
    if (pending.length === 0) continue
    const newest = pending[pending.length - 1].createdAt
    if (!batchIsDue(newest, account.whatsappNoticeSentAt, now)) continue
    handled++

    // At most once: the movements are this run's only if the cursor is still
    // where it was read. Nothing is sent before this write.
    const claim = await prisma.loyaltyAccount.updateMany({
      where: { id: account.id, organizationId: orgId, whatsappNoticedThrough: cursor },
      data: { whatsappNoticedThrough: newest, whatsappNoticeSentAt: now },
    })
    if (claim.count !== 1) {
      summary.skipped++
      continue
    }
    summary.members++
    try {
      const outcome = await tellMember(sender, account, noticeRuns(pending), now, deps)
      summary.sent += outcome.sent
      summary.notSent += outcome.notSent
      summary.failed += outcome.failed
    } catch (error) {
      // Not retried: part of it may have gone out.
      console.error(`[loyalty/whatsapp] notice for account ${account.id} stopped`, error instanceof Error ? error.name : typeof error)
      summary.failed++
    }
  }
}

/** The every-minute pass over every organization with the messages on. */
export async function runLoyaltyWhatsAppNotices(now: Date = new Date(), deps: { fetch?: Fetch } = {}): Promise<NoticeSummary> {
  const summary: NoticeSummary = { organizations: 0, members: 0, sent: 0, notSent: 0, failed: 0, skipped: 0 }
  const organizations: Array<{ id: string; name: string; settings: unknown }> = await runWithRlsBypass(() =>
    prisma.organization.findMany({
      where: { settings: { path: [LOYALTY_WHATSAPP_SETTING, "enabled"], equals: true } },
      select: { id: true, name: true, settings: true },
    }),
  )
  for (const organization of organizations) {
    summary.organizations++
    try {
      await runWithTenant(organization.id, () => runOrganization(organization.id, organization, now, deps, summary))
    } catch (error) {
      console.error(`[loyalty/whatsapp] organization ${organization.id} failed`, error instanceof Error ? error.name : typeof error)
    }
  }
  return summary
}

export type CardSendResult =
  | { ok: true }
  | { ok: false; code: "NOT_ENABLED" | "NO_NUMBER" | "TEMPLATE_PENDING" | "NO_PHONE" | "STOPPED" | "TURNED_OFF" | "SEND_FAILED" | "NOT_FOUND" }

/** «Отправить карту в WhatsApp» on the member page. Runs in the tenant scope. */
export async function sendLoyaltyCard(orgId: string, accountId: string, now: Date = new Date(), deps: { fetch?: Fetch } = {}): Promise<CardSendResult> {
  const organization: { name: string; settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  if (!organization) return { ok: false, code: "NOT_FOUND" }
  const sender = await loadSender(orgId, organization)
  if (!sender.setting.enabled) return { ok: false, code: "NOT_ENABLED" }
  const account: AccountRow | null = await prisma.loyaltyAccount.findFirst({
    where: { id: accountId, organizationId: orgId },
    select: {
      id: true, contactId: true, points: true, cardLinkVersion: true,
      whatsappNoticesOffAt: true, whatsappNoticedThrough: true, whatsappNoticeSentAt: true,
    },
  })
  if (!account) return { ok: false, code: "NOT_FOUND" }
  const refusal = senderRefusal(sender, "card")
  if (refusal === "no_number") return { ok: false, code: "NO_NUMBER" }
  if (refusal) return { ok: false, code: "TEMPLATE_PENDING" }
  const reach = await memberReach(orgId, account, sender.timezone)
  if (!reach.ok) return { ok: false, code: reach.reason === "no_phone" ? "NO_PHONE" : reach.reason === "stopped" ? "STOPPED" : "TURNED_OFF" }
  const token = cardToken(account.id, account.cardLinkVersion)
  if (!token || !sender.config) return { ok: false, code: "SEND_FAILED" }
  const result = await sendLoyaltyTemplate(
    sender.config,
    { to: reach.phone, kind: "card", locale: sender.locale, body: [sender.name, String(account.points)], token },
    deps,
  )
  const base = {
    organizationId: orgId, loyaltyAccountId: account.id, kind: "card" as const, points: 0,
    balance: account.points, channelConfigId: sender.config.id, now,
  }
  if (result.status === "sent") {
    await writeMessage({ ...base, status: "sent", waMessageId: result.messageId })
    return { ok: true }
  }
  await writeMessage({ ...base, status: "failed", reason: result.reason })
  return { ok: false, code: "SEND_FAILED" }
}

export type TestSendResult =
  | { ok: true; phone: string }
  | { ok: false; code: "NO_NUMBER" | "TEMPLATE_PENDING" | "NO_PHONE" | "SEND_FAILED" }

/**
 * «Отправить пробное себе»: the «points added» message with made-up numbers to
 * the admin's own phone, its button on a sample card. Nothing is stored.
 */
export async function sendLoyaltyTest(
  orgId: string,
  userId: string,
  channelConfigId: string | null,
  deps: { fetch?: Fetch } = {},
): Promise<TestSendResult> {
  const [organization, user]: [{ name: string; settings: unknown } | null, { phone: string | null; verifiedPhone: string | null } | null] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { phone: true, verifiedPhone: true } }),
  ])
  if (!organization) return { ok: false, code: "NO_NUMBER" }
  const sender = await loadSender(orgId, {
    name: organization.name,
    settings: { ...record(organization.settings), [LOYALTY_WHATSAPP_SETTING]: { ...record(record(organization.settings)[LOYALTY_WHATSAPP_SETTING]), channelConfigId } },
  })
  const refusal = senderRefusal(sender, "earned")
  if (refusal === "no_number") return { ok: false, code: "NO_NUMBER" }
  if (refusal) return { ok: false, code: "TEMPLATE_PENDING" }
  const country = signerCountryCode(sender.timezone)
  const phone = signerPhone(user?.verifiedPhone, country) ?? signerPhone(user?.phone, country)
  if (!phone) return { ok: false, code: "NO_PHONE" }
  const token = sampleCardToken(orgId)
  if (!token || !sender.config) return { ok: false, code: "SEND_FAILED" }
  const result = await sendLoyaltyTemplate(sender.config, { to: phone, kind: "earned", locale: sender.locale, body: [sender.name, "12", "320"], token }, deps)
  return result.status === "sent" ? { ok: true, phone } : { ok: false, code: "SEND_FAILED" }
}

const LATER_THAN: Record<"sent" | "delivered" | "read" | "failed", string[]> = {
  sent: [],
  delivered: ["sent"],
  read: ["sent", "delivered"],
  failed: ["sent", "delivered"],
}

/**
 * A status Meta reports for a loyalty message, from the webhook of the number
 * that sent it (already verified and scoped to its organization). A late
 * «delivered» never overwrites «read», and nothing overwrites «failed».
 */
export async function recordLoyaltyMessageStatus(
  orgId: string,
  waMessageId: string,
  status: string,
  errorCode: string | number | null | undefined,
  now: Date = new Date(),
): Promise<number> {
  if (!waMessageId || !(status in LATER_THAN)) return 0
  const earlier = LATER_THAN[status as keyof typeof LATER_THAN]
  if (earlier.length === 0) return 0
  const updated = await prisma.loyaltyWhatsAppMessage.updateMany({
    where: { organizationId: orgId, waMessageId, status: { in: earlier } },
    data: {
      status,
      statusAt: now,
      ...(status === "failed" ? { reason: errorCode ? `meta_${errorCode}` : "failed" } : {}),
    },
  })
  return updated.count
}
