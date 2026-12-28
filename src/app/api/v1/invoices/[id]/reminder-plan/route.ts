import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { organizationToday } from "@/lib/finance/today"
import { acceptReminderPlan, addDays, daysBetween, readReminderPlan, type ReminderPlan } from "@/lib/invoices/reminder-plan"
import { keepPlanForNew } from "@/lib/invoices/reminder-default"

type WithId = { params: Promise<{ id: string }> }

async function stored(orgId: string, id: string): Promise<{ plan: ReminderPlan; dueOn: string | null } | null> {
  const invoice: { reminderPlan: unknown; dueDate: Date | null } | null = await prisma.invoice.findFirst({ where: { id, organizationId: orgId }, select: { reminderPlan: true, dueDate: true } })
  return invoice ? { plan: readReminderPlan(invoice.reminderPlan), dueOn: invoice.dueDate?.toISOString().slice(0, 10) ?? null } : null
}
const keep = (orgId: string, id: string, plan: ReminderPlan) => prisma.invoice.updateMany({ where: { id, organizationId: orgId }, data: { reminderPlan: plan as unknown as Prisma.InputJsonValue } })

/**
 * «CRM özü xatırladır» of one invoice: on or off, and on which days from the due date. `forNew` makes it what every new
 * invoice starts with — it writes to all the customers of the company, so only whoever changes the settings may.
 */
export const PUT = withRlsAuth("invoices", "write", async (req, { orgId, role }, { params }: WithId) => {
  const { id } = await params
  const body = await req.json().catch(() => null) as { on?: unknown; days?: unknown; forNew?: unknown } | null
  const asked = acceptReminderPlan(body)
  if (!asked) return NextResponse.json({ error: "Name one to five different days within sixty of the due date" }, { status: 400 })
  if (body?.forNew === true && !checkPermission(role as Role, "settings", "write")) return NextResponse.json({ error: "Only an administrator sets it for new invoices", code: "ADMIN_ONLY" }, { status: 403 })
  const before = (await stored(orgId, id))?.plan
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 })
  // What a person decided on this invoice stays: a day taken out, and when to go on after the customer's answer.
  const skip = before.skip?.filter((day) => asked.days.includes(day)) ?? []
  const plan: ReminderPlan = { ...asked, ...(skip.length > 0 ? { skip } : {}), ...(before.again ? { again: before.again } : {}), ...(before.since ? { since: before.since } : {}) }
  await keep(orgId, id, plan)
  if (body?.forNew === true) await keepPlanForNew(orgId, asked)
  return NextResponse.json({ success: true, data: plan })
})

const schema = z.discriminatedUnion("act", [
  z.object({ act: z.enum(["skip", "unskip"]), day: z.number().int().min(-60).max(400) }).strict(),
  z.object({ act: z.literal("again"), in: z.union([z.literal(3), z.literal(7)]) }).strict(),
  z.object({ act: z.literal("stop") }).strict(),
])

/** «Getməsin» of one day, and what a person says after the customer answered: write again in some days, or no more. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId }, { params }: WithId) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const own = await stored(orgId, id)
  if (!own) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const before = own.plan
  const said = parsed.data
  const now = new Date()
  let plan: ReminderPlan
  if (said.act === "skip" && before.again && own.dueOn && daysBetween(own.dueOn, before.again) === said.day) plan = { ...before, again: undefined }
  else if (said.act === "skip") plan = { ...before, skip: [...new Set([...(before.skip ?? []), said.day])] }
  else if (said.act === "unskip") plan = { ...before, skip: before.skip?.filter((day) => day !== said.day) }
  else if (said.act === "stop") plan = { on: false, days: before.days, since: now.toISOString() }
  else {
    const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    plan = { ...before, on: true, again: addDays(organizationToday(org?.settings, now).today.toISOString().slice(0, 10), said.in), since: now.toISOString() }
  }
  await keep(orgId, id, plan)
  return NextResponse.json({ success: true, data: plan })
})
