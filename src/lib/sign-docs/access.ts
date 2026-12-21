/**
 * Who sees a document sent for signature («İmzalar»).
 *
 * The scope `signatures` opens the section; which documents are in it is
 * narrower. An NDA with a candidate or a paper about a colleague goes through
 * here too, so a document is seen by the person who sent it, by the colleagues
 * who sign it and by administrators — not by everybody who may send one.
 */
import type { Prisma } from "@prisma/client"

export interface SignReader {
  orgId: string
  userId: string | null | undefined
  role: string
}

export const isSignAdmin = (role: string) => role === "admin" || role === "superadmin"

export function visibleSignDocuments(reader: SignReader): Prisma.SignDocumentWhereInput {
  if (isSignAdmin(reader.role)) return { organizationId: reader.orgId }
  const userId = reader.userId ?? ""
  return {
    organizationId: reader.orgId,
    OR: [
      { createdBy: userId },
      // a draft names its signers too, but it is the sender's alone until it goes
      { envelopes: { some: { signers: { some: { userId, status: { not: "pending" } } } } } },
    ],
  }
}

/** Changing, sending, recalling, reminding: the sender's own, or an administrator's. */
export function mayManageSignDocument(reader: SignReader, document: { createdBy: string | null }): boolean {
  return isSignAdmin(reader.role) || (Boolean(reader.userId) && document.createdBy === reader.userId)
}
