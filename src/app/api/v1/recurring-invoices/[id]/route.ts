import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { nextAfterChange, resumeDay } from "@/lib/invoices/schedule"
import { organizationToday } from "@/lib/finance/today"
import { withRls } from "@/lib/with-rls"
import { percentageSchema, taxRateSchema } from "@/lib/validation/numeric"

// This route used to be raw mass-assignment — `const { items, startDate,
// endDate, ...rest } = body` straight into `recurringInvoice.update`. Every
// bound the create route applies was therefore optional in practice, on a table
// the generator cron turns into real invoices
// (src/app/api/v1/recurring-invoices/generate/route.ts reads taxRate and
// maxOccurrences from the row). Mirrors createSchema; `.strict()` so a field
// added to create cannot silently arrive here unvalidated.
const itemSchema = z.object({
  productId: z.string().optional().nullable(),
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  quantity: z.number().finite().min(0.01).default(1),
  unitPrice: z.number().finite().min(0).default(0),
  discount: percentageSchema.default(0),
  sortOrder: z.number().int().default(0),
}).strict()

const updateSchema = z.object({
  title: z.string().min(1).optional(),
  titleTemplate: z.string().optional().nullable(),
  companyId: z.string().optional().nullable(),
  contactId: z.string().optional().nullable(),
  dealId: z.string().optional().nullable(),
  contractId: z.string().optional().nullable(),
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).optional(),
  intervalCount: z.number().finite().int().min(1).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional().nullable(),
  maxOccurrences: z.number().finite().int().min(1).max(10000).optional().nullable(),
  currency: z.string().max(10).optional(),
  taxRate: taxRateSchema.optional(),
  includeVat: z.boolean().optional(),
  voen: z.string().optional().nullable(),
  paymentTerms: z.string().optional(),
  notes: z.string().optional().nullable(),
  termsAndConditions: z.string().optional().nullable(),
  recipientEmail: z.string().optional().nullable(),
  autoSend: z.boolean().optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional().nullable(),
  isActive: z.boolean().optional(),
  items: z.array(itemSchema).optional(),
}).strict()

export const GET = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const recurring = await prisma.recurringInvoice.findFirst({
      where: { id, organizationId: orgId },
      include: { items: true, invoices: { where: { organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 20 } },
    })
    if (!recurring) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: recurring })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const existing = await prisma.recurringInvoice.findFirst({ where: { id, organizationId: orgId } })
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const body = await req.json().catch(() => null)
    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }
    const { items, startDate, endDate, ...rest } = parsed.data
    const recipient = rest.recipientEmail !== undefined ? rest.recipientEmail : existing.recipientEmail
    // Sending by itself needs somebody to send to: refused here, not discovered on the day.
    if ((rest.autoSend ?? existing.autoSend) && !recipient?.trim()) {
      return NextResponse.json({ error: "AUTO_SEND_NEEDS_EMAIL", code: "AUTO_SEND_NEEDS_EMAIL" }, { status: 400 })
    }

    const updateData: Record<string, unknown> = { ...rest }
    if (startDate) updateData.startDate = new Date(startDate)
    if (endDate !== undefined) updateData.endDate = endDate ? new Date(endDate) : null

    // When the next invoice is made (src/lib/invoices/recurring-issue.ts): a schedule that never made one starts from
    // its (new) start; one turned back on resumes from today — what came while it was off is not owed.
    const schedule = {
      startDate: (updateData.startDate as Date | undefined) ?? existing.startDate,
      frequency: rest.frequency ?? existing.frequency,
      intervalCount: rest.intervalCount ?? existing.intervalCount,
      dayOfMonth: rest.dayOfMonth !== undefined ? rest.dayOfMonth : existing.dayOfMonth,
      endDate: endDate !== undefined ? (updateData.endDate as Date | null) : existing.endDate,
      skippedDays: existing.skippedDays ?? [],
    }
    const scheduleChanged = startDate !== undefined || rest.frequency !== undefined || rest.intervalCount !== undefined || rest.dayOfMonth !== undefined
    // Days passed over belong to the schedule they were days of: another one has other days.
    if (scheduleChanged) updateData.skippedDays = schedule.skippedDays = []
    // New lines are new prices: what was written down for a month ahead was about the old ones.
    if (items) updateData.nextPrices = Prisma.DbNull
    const todayOf = async () => {
      const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
      return organizationToday(org?.settings, new Date()).today
    }
    // The day of its last invoice, not the moment it was made: one made late is of its own month.
    const lastRunOf = async (): Promise<Date | null> => {
      if (!existing.lastRunDate) return null
      const last = await prisma.invoice.findFirst({ where: { organizationId: orgId, recurringInvoiceId: id, recurringRunAt: { not: null } }, orderBy: { recurringRunAt: "desc" }, select: { recurringRunAt: true } })
      return last?.recurringRunAt ?? existing.lastRunDate
    }
    if (rest.isActive === true && !existing.isActive) {
      // Turned on again on the very day it was made for, it does not make that invoice a second time.
      const last = await lastRunOf()
      updateData.nextRunDate = last ? nextAfterChange(schedule, last, await todayOf()) : resumeDay(schedule, await todayOf())
    } else if (scheduleChanged && existing.totalGenerated === 0) {
      updateData.nextRunDate = schedule.startDate
    } else if (scheduleChanged && existing.lastRunDate) {
      updateData.nextRunDate = nextAfterChange(schedule, (await lastRunOf()) ?? existing.lastRunDate, await todayOf())
    }

    if (items) {
      await prisma.recurringInvoiceItem.deleteMany({ where: { recurringInvoiceId: id } })
      await prisma.recurringInvoiceItem.createMany({
        data: items.map((item, idx) => ({
          recurringInvoiceId: id,
          productId: item.productId || undefined,
          name: item.name,
          description: item.description ?? undefined,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: item.discount,
          sortOrder: item.sortOrder || idx,
        })),
      })
    }

    const recurring = await prisma.recurringInvoice.update({
      where: { id },
      data: updateData,
      include: { items: true },
    })

    return NextResponse.json({ success: true, data: recurring })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    await prisma.recurringInvoice.deleteMany({ where: { id, organizationId: orgId } })
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
