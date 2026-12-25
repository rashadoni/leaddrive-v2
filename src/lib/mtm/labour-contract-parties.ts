/**
 * The two sides of a labour contract (src/lib/mtm/labour-contract.ts): the company from «Bizim rekvizitlər», the person
 * from their card and personal file. For the sheet on the screen the FİN and the document's number are masked, as
 * everywhere on the card; the paper itself carries them whole.
 */
import { Prisma } from "@prisma/client"
import { companySigner } from "@/lib/company-signer"
import { readEmployeeDossierFile } from "@/lib/mtm/employee-dossier-store"
import { emptyDossier, maskedSecret } from "@/lib/mtm/employee-dossier"
import type { ContractCompany, ContractPerson } from "@/lib/mtm/labour-contract"

type Tx = Prisma.TransactionClient
export interface ContractParties { company: ContractCompany; person: ContractPerson }

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ") : null)
export async function readContractParties(tx: Tx, organizationId: string, card: { id: string; name: string; phone: string | null }, options: { masked: boolean }): Promise<ContractParties> {
  const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } })
  const invoice = ((organization?.settings as Record<string, unknown> | null)?.invoice ?? {}) as Record<string, unknown>, signer = companySigner(invoice)
  // On the screen a file that does not open leaves its lines blank; the paper is refused rather than sent half empty.
  const { person } = options.masked ? await readEmployeeDossierFile(tx, organizationId, card.id).catch(() => emptyDossier()) : await readEmployeeDossierFile(tx, organizationId, card.id)
  const secret = (value: string | null) => (options.masked ? maskedSecret(value) : value)
  return {
    company: { name: text(invoice.companyName) ?? organization?.name ?? "", director: signer.name, directorTitle: signer.title, voen: text(invoice.companyVoen), address: text(invoice.companyAddress), phone: text(invoice.companyPhone), email: text(invoice.companyEmail) },
    person: { name: person.legalName ?? card.name.trim(), fin: secret(person.fin), docKind: person.docKind, docNumber: secret(person.docNumber), docIssuedOn: person.docIssuedOn, docIssuedBy: person.docIssuedBy, address: person.registeredAddress ?? person.livingAddress, phone: card.phone },
  }
}
