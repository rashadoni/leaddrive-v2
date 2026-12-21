import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"

import { channelNumber } from "@/lib/channels/channel-number-label"
import { logAudit, prisma } from "@/lib/prisma"
import { normalizeNoticePhone } from "@/lib/pharmacy-orders/manager-notice"
import { phoneOrdersEnabled } from "@/lib/pharmacy-orders/orders"
import { CHAT_ORDERS_ONLY_FROM_MAX, chatOrdersSetting, PHARMACY_ORDERS_SETTING_KEY } from "@/lib/pharmacy-orders/whatsapp-orders/setting"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * Orders written in WhatsApp (owner 2026-11-28): which of the organization's WhatsApp numbers takes
 * pharmacy orders, and — while it is being tried — from which senders only. The one writer of
 * `settings.pharmacyOrders` on a number (channels/server-owned-settings.ts).
 */
async function numbers(orgId: string) {
  return prisma.channelConfig.findMany({
    where: { organizationId: orgId, channelType: "whatsapp", isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, configName: true, settings: true, phoneNumber: true, channelType: true },
  })
}

/** The number a person dials (owner 2026-11-29: «показывай какой номер подключается»); none when only Meta's id is stored. */
function dialledNumber(row: { channelType: string; phoneNumber: string | null; settings: unknown }) {
  const number = channelNumber(row)
  return number && !number.isMetaId ? number.value : null
}

export const GET = withRlsAuth("deals", "read", async (_req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "not_found" }, { status: 404 })
  const rows = await numbers(auth.orgId)
  const on = rows.find((row) => chatOrdersSetting(row.settings).enabled)
  return NextResponse.json({ data: {
    numbers: rows.map((row) => ({ id: row.id, name: row.configName, number: dialledNumber(row) })),
    channelConfigId: on?.id ?? null,
    onlyFrom: on ? chatOrdersSetting(on.settings).onlyFrom : [],
    canEdit: auth.role === "admin",
  } })
})

const bodySchema = z.strictObject({
  channelConfigId: z.string().min(1).max(64).nullable(),
  onlyFrom: z.array(z.string().max(40)).max(CHAT_ORDERS_ONLY_FROM_MAX),
})

/** An admin turns it on for one number (off on every other) or off; a sender that is not a phone number is refused, not dropped. */
export const PUT = withRlsAuth("deals", "write", async (req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "not_found" }, { status: 404 })
  if (auth.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 })
  const phones = parsed.data.onlyFrom.map((phone) => phone.trim()).filter(Boolean).map(normalizeNoticePhone)
  if (phones.some((phone) => phone === null)) return NextResponse.json({ error: "invalid_phone" }, { status: 400 })
  const onlyFrom = [...new Set(phones as string[])]
  const rows = await numbers(auth.orgId)
  const chosen = parsed.data.channelConfigId
  if (chosen && !rows.some((row) => row.id === chosen)) return NextResponse.json({ error: "not_found" }, { status: 404 })
  await prisma.$transaction(rows.map((row) => {
    const settings = (row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? row.settings : {}) as Record<string, unknown>
    const value = row.id === chosen ? { enabled: true, onlyFrom } : { enabled: false, onlyFrom: [] }
    return prisma.channelConfig.update({ where: { id: row.id }, data: { settings: { ...settings, [PHARMACY_ORDERS_SETTING_KEY]: value } } })
  }))
  logAudit(auth.orgId, "update", "channelConfig", chosen ?? "none", "pharmacy orders in WhatsApp", {
    userId: auth.userId, newValue: { channelConfigId: chosen, onlyFrom: onlyFrom.length } })
  return NextResponse.json({ data: { channelConfigId: chosen, onlyFrom } })
})
