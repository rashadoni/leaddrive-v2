/**
 * Where a person's identity document lives (src/lib/contacts/person-document.ts): one row per contact in
 * `contact_identity_documents`, the document's JSON sealed with the organization's key and bound to that
 * column, and a blind index of the whole FİN — the only way to find someone by it. A part of a FİN finds
 * nobody: a search by three signs would let anyone walk the list.
 *
 * Called inside the tenant's context (withRlsAuth, runWithTenant): the table is under FORCE RLS, and the
 * tenant's data key is loaded on entering it.
 */
import { prisma } from "@/lib/prisma"
import { blindIndexForTenant, decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { normaliseFin, readPersonDocument, type PersonDocument } from "@/lib/contacts/person-document"

export const PERSON_DOCUMENT_TABLE = "contact_identity_documents"
export const PERSON_DOCUMENT_COLUMN = "document"

type Client = Pick<typeof prisma, "contactIdentityDocument">

/** The FİN's blind index under this organization; null for no FİN. */
export function finIndex(orgId: string, fin: string | null): string | null {
  const normal = fin ? normaliseFin(fin) : null
  return normal ? blindIndexForTenant(orgId, normal) : null
}

function seal(orgId: string, document: PersonDocument): string {
  return encryptForTenantBound(orgId, PERSON_DOCUMENT_TABLE, PERSON_DOCUMENT_COLUMN, JSON.stringify(document))
}

function open(orgId: string, sealed: string): PersonDocument | null {
  try {
    return readPersonDocument(JSON.parse(decryptForTenantBound(orgId, PERSON_DOCUMENT_TABLE, PERSON_DOCUMENT_COLUMN, sealed)))
  } catch {
    // Another organization's row cannot be opened with this key; a damaged one is no document.
    return null
  }
}

/** The contact's document, or null when there is none (or it cannot be opened). */
export async function loadPersonDocument(orgId: string, contactId: string, client: Client = prisma): Promise<PersonDocument | null> {
  const row = await client.contactIdentityDocument.findFirst({ where: { organizationId: orgId, contactId }, select: { document: true } })
  return row ? open(orgId, row.document) : null
}

/** Several contacts' documents at once — a search's hits. */
export async function loadPersonDocuments(orgId: string, contactIds: string[], client: Client = prisma): Promise<Map<string, PersonDocument>> {
  const found = new Map<string, PersonDocument>()
  if (contactIds.length === 0) return found
  const rows: Array<{ contactId: string; document: string }> = await client.contactIdentityDocument.findMany({
    where: { organizationId: orgId, contactId: { in: contactIds } },
    select: { contactId: true, document: true },
  })
  for (const row of rows) {
    const document = open(orgId, row.document)
    if (document) found.set(row.contactId, document)
  }
  return found
}

/** Keep the contact's document, sealed, in place of any it had. */
export async function savePersonDocument(
  orgId: string,
  contactId: string,
  document: PersonDocument,
  userId: string | null,
  client: Client = prisma,
): Promise<void> {
  const data = { document: seal(orgId, document), finBlindIndex: finIndex(orgId, document.fin), updatedBy: userId }
  await client.contactIdentityDocument.upsert({
    where: { contactId },
    create: { organizationId: orgId, contactId, ...data },
    update: data,
  })
}

/** The contacts of this organization whose document has exactly this FİN. */
export async function contactIdsWithFin(orgId: string, fin: string, client: Client = prisma): Promise<string[]> {
  const index = finIndex(orgId, fin)
  if (!index) return []
  const rows: Array<{ contactId: string }> = await client.contactIdentityDocument.findMany({
    where: { organizationId: orgId, finBlindIndex: index },
    select: { contactId: true },
    take: 20,
  })
  return rows.map((row) => row.contactId)
}
