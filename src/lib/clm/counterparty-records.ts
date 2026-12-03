/**
 * Which rows «Договоры → Контрагенты» may open (src/lib/clm/counterparties.ts): a company or a private person the
 * organization has a contract with. The contracts module's view of them — the CRM's cards stay the CRM's.
 */
import { prisma } from "@/lib/prisma"

/** The contact, when the organization has a contract made with them as a private person (no company on it); else null. */
export function counterpartyPerson(orgId: string, id: string) {
  return prisma.contact.findFirst({
    where: { id, organizationId: orgId, contracts: { some: { organizationId: orgId, companyId: null } } },
    select: { id: true, fullName: true, phone: true, email: true },
  })
}
