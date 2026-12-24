import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import type { Role } from "@/lib/permissions"
import { prisma, logAudit } from "@/lib/prisma"
import { getFieldPermissions, filterWritableFields } from "@/lib/field-filter"
import {
  leadScoreSchema,
  nonNegativeCountSchema,
  nonNegativeFinancialAmountSchema,
} from "@/lib/validation/numeric"
import { voenInput } from "@/lib/companies/az-taxpayer-registry"
import { companyBankFields } from "@/lib/companies/bank-requisites"
import { PHARMACY_SOURCE_FIELDS } from "@/lib/pharmacy-orders/pharmacy-source"
import { ownFieldsInput } from "@/lib/crm-commands/schemas/own-fields"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { checkOwnFieldsPatch, mergeOwnFields } from "@/lib/custom-fields/own-fields-store"
import { ownFieldRefusal } from "@/lib/custom-fields/own-fields-response"

const updateCompanySchema = z.object({
  name: z.string().min(1).max(200).optional(),
  industry: z.string().max(100).optional(),
  website: z.string().max(500).optional(),
  phone: z.string().max(50).optional(),
  email: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  city: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(["active", "inactive", "prospect"]).optional(),
  category: z.string().optional(),
  leadStatus: z.string().optional(),
  leadScore: leadScoreSchema.optional(),
  leadTemperature: z.string().optional(),
  // Two fields either side of the creditLimit that finding 14 bounded, left
  // bare. userCount is summed into the dashboard total (companies/route.ts),
  // and annualRevenue is a financial field.
  userCount: nonNegativeCountSchema.optional(),
  annualRevenue: nonNegativeFinancialAmountSchema.optional(),
  employeeCount: z.number().int().nonnegative().optional(),
  slaPolicyId: z.string().nullable().optional(),
  creditLimit: nonNegativeFinancialAmountSchema.nullable().optional(),
  creditCurrency: z.string().max(10).nullable().optional(),
  voen: z.string().max(40).nullable().optional(),
  director: z.string().max(200).nullable().optional(),
  ...companyBankFields,
  managerId: z.string().max(64).nullable().optional(),
  // The organisation's own fields, by name; only the named ones are touched — on a
  // company from 1C too: 1C owns its name, address, city and phone, nothing else.
  customFields: ownFieldsInput.optional(),
})

/** A change to a field the company's outside register owns (1C for a pharmacy). */
function sourceFieldChanges(current: Record<string, unknown>, data: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "")
  return PHARMACY_SOURCE_FIELDS.filter(field => field in data && !same(current[field], data[field]))
}

/**
 * An edit of a company: the answer of PUT /api/v1/companies/[id] and of a connected assistant (src/lib/mcp).
 * Runs inside the tenant scope; `companies` write is the caller's to check.
 */
export async function updateCompanyAnswer(id: string, body: unknown, { orgId, role }: { orgId: string; role: Role }): Promise<NextResponse> {
  const parsed = updateCompanySchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const voen = voenInput(parsed.data.voen)
  if (!voen.ok) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })
  const data: Record<string, unknown> = { ...parsed.data, voen: voen.value }
  if (voen.value === undefined) delete data.voen
  if (parsed.data.director !== undefined) data.director = parsed.data.director?.trim() || null

  try {
    const current = await prisma.company.findFirst({ where: { id, organizationId: orgId },
      select: { externalSource: true, name: true, address: true, city: true, phone: true, customFields: true } })
    if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (current.externalSource) {
      const fields = sourceFieldChanges(current, data)
      if (fields.length) return NextResponse.json({ error: "Edited in 1C", code: "SOURCE_MANAGED", fields }, { status: 409 })
    }
    if (data.managerId) {
      const manager = await prisma.user.findFirst({ where: { id: data.managerId as string, organizationId: orgId }, select: { id: true } })
      if (!manager) return NextResponse.json({ error: "Unknown manager", code: "INVALID_MANAGER" }, { status: 400 })
    }
    const fieldPerms = await getFieldPermissions(orgId, role, "company")
    const allowedData = filterWritableFields(data, fieldPerms, role)
    const { customFields: sentOwnFields, ...columns } = allowedData as Record<string, unknown> & { customFields?: Record<string, unknown> }
    const ownFields = sentOwnFields
      ? await checkOwnFieldsPatch(prisma, orgId, "company", { existing: current.customFields, patch: sentOwnFields, role })
      : null
    const company = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const written = await tx.company.updateMany({
        where: { id, organizationId: orgId },
        // Own fields are written by the statement after this one; the row's version moves with them.
        data: { ...columns, ...(ownFields && ownFields.changes.length > 0 ? { updatedAt: new Date() } : {}) },
      })
      if (written.count > 0 && ownFields) await mergeOwnFields(tx, "company", orgId, id, ownFields)
      return written
    })
    if (company.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const updated = await prisma.company.findFirst({ where: { id, organizationId: orgId } })
    const { customFields: _sent, ...sentColumns } = parsed.data
    const changed = ownFields?.changes ?? []
    logAudit(orgId, "update", "company", id, updated?.name || "", {
      ...(changed.length > 0 ? { oldValue: { customFields: Object.fromEntries(changed.map((change) => [change.field, change.from])) } } : {}),
      newValue: {
        ...sentColumns,
        ...(changed.length > 0 ? { customFields: Object.fromEntries(changed.map((change) => [change.field, change.to])) } : {}),
      },
    })
    return NextResponse.json({ success: true, data: updated })
  } catch (e) {
    if (e instanceof CrmCommandError) return ownFieldRefusal(e)
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
