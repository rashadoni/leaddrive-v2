import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight, withReachShown } from "@/lib/field-sight"
import { checkPermission, type Role } from "@/lib/permissions"
import { loadWhatsappPage } from "@/lib/invoices/whatsapp/page-store"
import { chatReader, type ChatAuth } from "@/lib/invoices/whatsapp/chat"
import { switchWhatsapp } from "@/lib/invoices/whatsapp/switch"

const page = async (auth: ChatAuth, refresh: boolean) => {
  const data = await loadWhatsappPage(auth.orgId, { userId: auth.userId, seesChat: await chatReader(auth) }, new Date(), { refresh })
  const { answered, today, next, letters } = data
  return { ...data, ...withReachShown(await fieldSight(auth.orgId, auth.role), { answered, today, next, letters }) }
}

/** «WhatsApp xatırlatmaları»: how the sending stands and what came of it. */
export const GET = withRlsAuth("invoices", "read", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await page(auth as ChatAuth, true) })
  } catch (error) {
    console.error("[invoices/whatsapp]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const schema = z.object({ on: z.boolean().optional(), channelConfigId: z.string().min(1).max(64).optional(), days: z.array(z.number().int()).min(1).max(5).optional() }).strict()

/** On, off, the number and the days: it writes to every customer of the company and costs it money, so an administrator's. */
export const PUT = withRlsAuth("invoices", "write", async (req, auth) => {
  if (!checkPermission(auth.role as Role, "settings", "write")) return NextResponse.json({ error: "Only an administrator switches it", code: "ADMIN_ONLY" }, { status: 403 })
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const outcome = await switchWhatsapp(auth.orgId, auth.userId, parsed.data)
    if (!outcome.ok) return NextResponse.json({ error: "Not saved", code: outcome.code }, { status: outcome.code === "NO_NUMBER" ? 422 : 400 })
    return NextResponse.json({ success: true, data: await page(auth as ChatAuth, false) })
  } catch (error) {
    console.error("[invoices/whatsapp switch]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
