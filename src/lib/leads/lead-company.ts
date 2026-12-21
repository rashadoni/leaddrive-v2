import type { Prisma } from "@prisma/client"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { requireWritableFields } from "@/lib/crm-commands/field-permissions"

/**
 * The company card a lead is about. Before 2026-12-07 a lead knew its company only as text
 * (`companyName`), and conversion found a company by that exact name or made a new one: «Acme» and
 * «ACME LLC» became two companies, and a salesperson could not say which existing company the lead
 * belongs to. `Lead.companyId` is that link; `companyName` stays as the text a web form or the inbox
 * wrote, and is set to the card's name whenever a card is linked.
 *
 * One reader decides whether a company may be linked: it belongs to the organization and the person
 * linking it can see it under the record-sharing rules. The lead's company field is governed by the
 * field permission on `companyName` — a role that may not edit the company text may not change the link.
 */

export const COMPANY_NOT_FOUND = "company_not_found"

export interface LinkedCompany {
  id: string
  name: string
}

type CompanyReader = Pick<Prisma.TransactionClient, "company">

export async function readLinkableCompany(
  db: CompanyReader,
  actor: { organizationId: string; userId?: string | null; role: string },
  companyId: string,
): Promise<LinkedCompany> {
  const where = await applyRecordFilter(actor.organizationId, actor.userId ?? "", actor.role, "company", {
    id: companyId,
    organizationId: actor.organizationId,
  }) as Prisma.CompanyWhereInput
  const company = await db.company.findFirst({ where, select: { id: true, name: true } })
  if (!company) {
    throw new CrmCommandError("VALIDATION_FAILED", "Company not found", 400, { publicCode: COMPANY_NOT_FOUND })
  }
  return company
}

/** Changing the link is changing the lead's company: the same field permission says who may. */
export function requireCompanyLinkWritable(permissions: Record<string, string>, role: string): void {
  requireWritableFields({ companyName: "" }, permissions, role)
}

/**
 * What a lead answer carries about its company. A role that does not see `companyName` sees no link
 * either — the card's name would say what the hidden field hides.
 */
export function withLeadCompanyVisibility<T extends Record<string, unknown>>(lead: T): T {
  if (Object.prototype.hasOwnProperty.call(lead, "companyName")) return lead
  const rest = { ...lead } as Record<string, unknown>
  delete rest.companyId
  delete rest.company
  return rest as T
}
