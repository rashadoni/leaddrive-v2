import { NextResponse } from "next/server"
import { z } from "zod"
import { percentageSchema, taxRateSchema } from "@/lib/validation/numeric"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { DEFAULT_CURRENCY } from "@/lib/constants"

const itemSchema = z.object({
  productId: z.string().optional().nullable(),
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  quantity: z.number().min(0.01).default(1),
  unitPrice: z.number().min(0).default(0),
  discount: z.number().min(0).max(100).default(0),
  sortOrder: z.number().int().default(0),
})

const createSchema = z.object({
  title: z.string().min(1),
  titleTemplate: z.string().optional().nullable(),
  companyId: z.string().optional().nullable(),
  contactId: z.string().optional().nullable(),
  dealId: z.string().optional().nullable(),
  contractId: z.string().optional().nullable(),
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).default("monthly"),
  intervalCount: z.number().int().min(1).default(1),
  startDate: z.string(),
  endDate: z.string().optional().nullable(),
  maxOccurrences: z.number().finite().int().min(1).max(10000).optional().nullable(),
  currency: z.string().default(DEFAULT_CURRENCY),
  // Same contract and same legacy caveat as invoices — see taxRateSchema.
  taxRate: taxRateSchema.default(0),
  includeVat: z.boolean().default(false),
  voen: z.string().optional().nullable(),
  paymentTerms: z.string().default("net30"),
  notes: z.string().optional().nullable(),
  termsAndConditions: z.string().optional().nullable(),
  recipientEmail: z.string().optional().nullable(),
  /** Send the invoice of each day to the customer at once (src/lib/invoices/recurring-issue.ts). */
  autoSend: z.boolean().default(false),
  dayOfMonth: z.number().int().min(1).max(31).optional().nullable(),
  items: z.array(itemSchema).default([]),
})

export const GET = withRls(async (_req, { orgId }) => {
  try {
    const recurring = await prisma.recurringInvoice.findMany({
      where: { organizationId: orgId },
      include: { items: true, _count: { select: { invoices: true } } },
      orderBy: { createdAt: "desc" },
    })
    // The schedule keeps the company by its id alone: its name is what the list shows and searches by.
    const companyIds = [...new Set((recurring as Array<{ companyId: string | null }>).flatMap((row) => row.companyId ?? []))]
    const companies: Array<{ id: string; name: string }> = companyIds.length === 0 ? [] : await prisma.company.findMany({ where: { organizationId: orgId, id: { in: companyIds } }, select: { id: true, name: true } })
    const byId = new Map(companies.map((company) => [company.id, company]))
    return NextResponse.json({ success: true, data: (recurring as Array<{ companyId: string | null }>).map((row) => ({ ...row, company: row.companyId ? byId.get(row.companyId) ?? null : null })) })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRls(async (req, { orgId, session }) => {
  const body = await req.json()
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const d = parsed.data
  // Sending by itself needs somebody to send to: refused here, not discovered on the day.
  if (d.autoSend && !d.recipientEmail?.trim()) {
    return NextResponse.json({ error: "AUTO_SEND_NEEDS_EMAIL", code: "AUTO_SEND_NEEDS_EMAIL" }, { status: 400 })
  }

  try {
    const startDate = new Date(d.startDate)

    const recurring = await prisma.recurringInvoice.create({
      data: {
        organizationId: orgId,
        title: d.title,
        titleTemplate: d.titleTemplate,
        companyId: d.companyId || undefined,
        contactId: d.contactId || undefined,
        dealId: d.dealId || undefined,
        contractId: d.contractId || undefined,
        frequency: d.frequency,
        intervalCount: d.intervalCount,
        startDate,
        endDate: d.endDate ? new Date(d.endDate) : undefined,
        nextRunDate: startDate,
        maxOccurrences: d.maxOccurrences,
        currency: d.currency,
        taxRate: d.taxRate,
        includeVat: d.includeVat,
        voen: d.voen,
        paymentTerms: d.paymentTerms,
        notes: d.notes,
        termsAndConditions: d.termsAndConditions,
        recipientEmail: d.recipientEmail,
        autoSend: d.autoSend,
        dayOfMonth: d.dayOfMonth ?? null,
        // Who is told when its invoices are made (src/lib/invoices/recurring-issue.ts).
        createdBy: session?.userId ?? null,
        items: { create: d.items },
      },
      include: { items: true },
    })

    return NextResponse.json({ success: true, data: recurring }, { status: 201 })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
