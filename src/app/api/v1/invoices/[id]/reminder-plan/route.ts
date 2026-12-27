import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { acceptReminderPlan } from "@/lib/invoices/reminder-plan"

/**
 * «CRM özü xatırladır» of one invoice: on or off, and on which days from the due date. `forNew` makes it what every new
 * invoice starts with — it writes to all the customers of the company, so only whoever changes the settings may.
 */
export const PUT = withRlsAuth("invoices", "write", async (req, { orgId, role }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const body = await req.json().catch(() => null) as { on?: unknown; days?: unknown; forNew?: unknown } | null
  const plan = acceptReminderPlan(body)
  if (!plan) return NextResponse.json({ error: "Name one to five different days within sixty of the due date" }, { status: 400 })
  if (body?.forNew === true && !checkPermission(role as Role, "settings", "write")) return NextResponse.json({ error: "Only an administrator sets it for new invoices", code: "ADMIN_ONLY" }, { status: 403 })
  const changed: { count: number } = await prisma.invoice.updateMany({ where: { id, organizationId: orgId }, data: { reminderPlan: plan as unknown as Prisma.InputJsonValue } })
  if (changed.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (body?.forNew === true) {
    // One key of the settings, written in the database: the page «Настройки → Счета» saves its own keys beside it.
    await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(CASE WHEN jsonb_typeof("settings"->'invoice') = 'object' THEN "settings" ELSE jsonb_set(COALESCE("settings", '{}'::jsonb), '{invoice}', '{}'::jsonb) END, '{invoice,reminderPlan}', ${JSON.stringify(plan)}::jsonb) WHERE id = ${orgId}`
  }
  return NextResponse.json({ success: true, data: plan })
})
