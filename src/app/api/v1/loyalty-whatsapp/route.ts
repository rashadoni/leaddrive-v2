/**
 * «Сообщать клиенту в WhatsApp» in the loyalty builder (owner 2026-12-04,
 * «клиент видит баллы»). One key in organizations.settings, set in place:
 * `loyaltyWhatsApp = { enabled, channelConfigId, enabledAt }`.
 *
 *   GET → the switch, the numbers to choose from, the three templates' status
 *         at Meta, what went out in 30 days, and what a member receives
 *   PUT { enabled?, channelConfigId? } → the same, after saving
 *
 * Turning it on sends nothing to anybody: only movements after `enabledAt` are
 * told (src/lib/loyalty/whatsapp-notices.ts). It submits the templates to Meta
 * in the chosen number's account if they are not there yet — and so does every
 * opening of the card while one of them is not approved.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { resolveWhatsAppConfig } from "@/lib/whatsapp"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { maskSignerPhone, signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { locales, type Locale } from "@/i18n/routing"
import { LOYALTY_WHATSAPP_SETTING, readLoyaltyWhatsAppSetting } from "@/lib/loyalty/whatsapp-notices"
import {
  ensureLoyaltyTemplates,
  loyaltyMessagePreview,
  loyaltyTemplateWording,
  storedLoyaltyTemplates,
  type LoyaltyTemplateState,
} from "@/lib/loyalty/whatsapp-templates"

const STATS_DAYS = 30

function settingsRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

async function whatsappNumbers(orgId: string) {
  const rows: Array<{ id: string; configName: string | null; displayName: string | null }> = await prisma.channelConfig.findMany({
    where: { organizationId: orgId, channelType: "whatsapp", isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, configName: true, displayName: true },
  })
  return rows.map((row) => ({ id: row.id, name: row.displayName || row.configName || "WhatsApp" }))
}

async function stats(orgId: string, now: Date) {
  const since = new Date(now.getTime() - STATS_DAYS * 86_400_000)
  const where = { organizationId: orgId, createdAt: { gte: since } }
  const [sent, delivered, stopped]: [number, number, Array<{ loyaltyAccountId: string }>] = await Promise.all([
    prisma.loyaltyWhatsAppMessage.count({ where: { ...where, status: { in: ["sent", "delivered", "read"] } } }),
    prisma.loyaltyWhatsAppMessage.count({ where: { ...where, status: { in: ["delivered", "read"] } } }),
    prisma.loyaltyWhatsAppMessage.findMany({
      where: { ...where, status: "not_sent", reason: "stopped" },
      distinct: ["loyaltyAccountId"],
      select: { loyaltyAccountId: true },
    }),
  ])
  return { sent, delivered, stopped: stopped.length }
}

function previews(company: string) {
  const out = {} as Record<Locale, { earned: string; spent: string; button: string; footer: string }>
  for (const locale of locales) {
    const words = loyaltyTemplateWording(locale)
    out[locale] = {
      earned: loyaltyMessagePreview(locale, "earned", [company, "12", "320"]),
      spent: loyaltyMessagePreview(locale, "spent", [company, "150", "170"]),
      button: words.button,
      footer: words.footer,
    }
  }
  return out
}

async function state(orgId: string, userId: string, opts: { refresh: boolean; templates?: LoyaltyTemplateState[] }) {
  const now = new Date()
  const [organization, numbers, user] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }) as Promise<{ name: string; settings: unknown } | null>,
    whatsappNumbers(orgId),
    prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { phone: true, verifiedPhone: true } }) as Promise<{ phone: string | null; verifiedPhone: string | null } | null>,
  ])
  const setting = readLoyaltyWhatsAppSetting(organization?.settings)
  const locale = organizationLocale(organization?.settings)
  const channelConfigId = setting.channelConfigId && numbers.some((number) => number.id === setting.channelConfigId) ? setting.channelConfigId : null
  let templates: LoyaltyTemplateState[] = opts.templates ?? []
  if (!opts.templates && channelConfigId) {
    templates = await storedLoyaltyTemplates(orgId, channelConfigId, locale)
    // Not all approved: ask Meta again, and submit what Meta does not have (it never
    // answered, or the company changed its language) — opening the card is enough.
    const config = opts.refresh && setting.enabled && templates.some((row) => row.status !== "APPROVED")
      ? await resolveWhatsAppConfig(orgId, { channelConfigId })
      : null
    if (config) templates = await ensureLoyaltyTemplates(orgId, config, locale)
  }
  const country = signerCountryCode(organizationTimezone(organization?.settings))
  const ownPhone = signerPhone(user?.verifiedPhone, country) ?? signerPhone(user?.phone, country)
  return {
    enabled: setting.enabled,
    channelConfigId,
    language: locale,
    numbers,
    templates,
    stats: await stats(orgId, now),
    testPhone: ownPhone ? maskSignerPhone(ownPhone) : null,
    previews: previews(organization?.name ?? ""),
  }
}

export const GET = withRlsAuth("loyalty", "read", async (_req: NextRequest, auth) => {
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.userId, { refresh: true }) })
})

export const PUT = withRlsAuth("loyalty", "write", async (req: NextRequest, auth) => {
  const body = (await req.json().catch(() => null)) as { enabled?: unknown; channelConfigId?: unknown } | null
  if (!body || (body.enabled === undefined && body.channelConfigId === undefined)) {
    return NextResponse.json({ error: "provide `enabled` and/or `channelConfigId`" }, { status: 400 })
  }
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "`enabled` must be a boolean" }, { status: 400 })
  }
  if (body.channelConfigId !== undefined && body.channelConfigId !== null && typeof body.channelConfigId !== "string") {
    return NextResponse.json({ error: "`channelConfigId` must be a string or null" }, { status: 400 })
  }

  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
  const settings = settingsRecord(organization?.settings)
  const current = readLoyaltyWhatsAppSetting(settings)
  const channelConfigId = body.channelConfigId === undefined ? current.channelConfigId : (body.channelConfigId as string | null)
  const enabled = body.enabled === undefined ? current.enabled : (body.enabled as boolean)

  // Only a number of this organization; the messages never move to another one on their own.
  const config = channelConfigId ? await resolveWhatsAppConfig(auth.orgId, { channelConfigId }) : null
  if (channelConfigId && !config) {
    return NextResponse.json({ error: "This WhatsApp number is not connected", code: "NO_NUMBER" }, { status: 422 })
  }
  if (enabled && !config) {
    return NextResponse.json({ error: "Choose a connected WhatsApp number first", code: "NO_NUMBER" }, { status: 422 })
  }

  const enabledAt = enabled
    ? (current.enabled && current.enabledAt ? current.enabledAt : new Date())
    : current.enabledAt
  await prisma.organization.update({
    where: { id: auth.orgId },
    data: {
      settings: {
        ...settings,
        [LOYALTY_WHATSAPP_SETTING]: { enabled, channelConfigId, enabledAt: enabledAt ? enabledAt.toISOString() : null },
      },
    },
  })

  const templates = enabled && config
    ? await ensureLoyaltyTemplates(auth.orgId, config, organizationLocale(settings))
    : undefined
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.userId, { refresh: false, templates }) })
})
