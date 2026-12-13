/**
 * The files of «İmzalar» on disk: the uploaded PDF and the finished one, both
 * sealed with the organization's key in a private directory
 * (`sign-documents/<orgId>/<hex>.pdf`) and never served by address — a route
 * reads them for somebody it has checked.
 *
 * The original is what people sign, so every read of it is checked against
 * the SHA-256 written when it was uploaded: a file that does not match is not
 * shown and not signed.
 */
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { prisma } from "@/lib/prisma"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { sheetTimeZone } from "@/lib/clm/signature-sheet"
import { readPlaces, type SignPlace } from "@/lib/sign-docs/places"
import { stampPdf, type StampSigner } from "@/lib/sign-docs/stamp"

export const SIGN_DOCUMENTS_DIRECTORY = "sign-documents"
const STORED_NAME = /^[0-9a-f]{32}\.pdf$/

export class SignFileError extends Error {
  constructor(readonly reason: "missing" | "changed") {
    super(`sign document file ${reason}`)
    this.name = "SignFileError"
  }
}

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

function filePath(orgId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(orgId) || !STORED_NAME.test(key)) throw new SignFileError("missing")
  return path.join(runtimePrivateUploadDirectory(SIGN_DOCUMENTS_DIRECTORY), orgId, key)
}

export async function storeSignFile(orgId: string, bytes: Buffer): Promise<{ key: string; hash: string }> {
  const key = `${randomBytes(16).toString("hex")}.pdf`
  const target = filePath(orgId, key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(orgId, bytes), { mode: 0o640 })
  return { key, hash: sha256(bytes) }
}

/** Only for a draft that is deleted or a finished file that lost a race: what was signed stays. */
export async function removeSignFile(orgId: string, key: string): Promise<void> {
  await unlink(filePath(orgId, key)).catch(() => {})
}

export async function readSignFile(orgId: string, key: string, hash: string): Promise<Buffer> {
  let stored: Buffer
  try {
    stored = await readFile(filePath(orgId, key))
  } catch {
    throw new SignFileError("missing")
  }
  let bytes: Buffer
  try {
    bytes = await openTenantFileBytes(orgId, stored)
  } catch {
    // another organization's key, a truncated or an altered envelope
    throw new SignFileError("changed")
  }
  if (sha256(bytes) !== hash) throw new SignFileError("changed")
  return bytes
}

/** What the stamp needs of a signer; the payload never leaves the server. */
export const STAMP_SIGNER_SELECT = {
  order: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  signatureMethod: true,
  signaturePayload: true,
  placeValues: true,
  viewedAt: true,
  signedAt: true,
  signedIpAddress: true,
  codeVerifiedAt: true,
  codePhone: true,
} as const

export interface StampDocument {
  id: string
  organizationId: string
  title: string
  fileKey: string
  fileHash: string
  pages: unknown
  places: unknown
}

export function placesOf(document: Pick<StampDocument, "pages" | "places">, signerCount: number): SignPlace[] {
  return readPlaces(document.places, Array.isArray(document.pages) ? document.pages.length : 0, signerCount) ?? []
}

async function organizationReading(orgId: string) {
  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return { lang: organizationLocale(organization?.settings), timeZone: sheetTimeZone(organizationTimezone(organization?.settings) ?? "Asia/Baku") }
}

/** The document as it stands: the original with the signatures there are so far. */
export async function buildCurrentPdf(document: StampDocument, signers: readonly StampSigner[]): Promise<Buffer> {
  const original = await readSignFile(document.organizationId, document.fileKey, document.fileHash)
  const signerRows = signers.filter((s) => s.role === "signer")
  if (!signerRows.some((s) => s.status === "signed")) return original
  const { timeZone } = await organizationReading(document.organizationId)
  return stampPdf({ original, places: placesOf(document, signerRows.length), signers, timeZone })
}

/**
 * The finished file of a completed envelope, made once and kept. The last
 * signature does not wait for it: it is made right after, and if that failed —
 * at the first time somebody asks for it. Two makers at once: the first one
 * written stays, the other is thrown away.
 */
export async function ensureSignedFile(orgId: string, documentId: string): Promise<{ bytes: Buffer; title: string } | null> {
  const read = () =>
    prisma.signDocument.findFirst({
      where: { id: documentId, organizationId: orgId },
      select: {
        id: true, organizationId: true, title: true, fileKey: true, fileHash: true, pages: true, places: true, signedFileKey: true, signedFileHash: true,
        envelopes: { where: { status: "completed" }, orderBy: { completedAt: "desc" }, take: 1, select: { sentAt: true, completedAt: true, signers: { orderBy: { order: "asc" }, select: STAMP_SIGNER_SELECT } } },
      },
    })
  const document = await read()
  const envelope = document?.envelopes?.[0]
  if (!document || !envelope) return null
  if (document.signedFileKey && document.signedFileHash) {
    return { bytes: await readSignFile(orgId, document.signedFileKey, document.signedFileHash), title: document.title }
  }
  const original = await readSignFile(orgId, document.fileKey, document.fileHash)
  const { lang, timeZone } = await organizationReading(orgId)
  const signers = envelope.signers as StampSigner[]
  const bytes = await stampPdf({
    original,
    places: placesOf(document, signers.filter((s) => s.role === "signer").length),
    signers,
    timeZone,
    sheet: { lang, title: document.title, contentHash: document.fileHash, sentAt: envelope.sentAt, completedAt: envelope.completedAt },
  })
  const stored = await storeSignFile(orgId, bytes)
  const kept = await prisma.signDocument.updateMany({
    where: { id: documentId, organizationId: orgId, signedFileKey: null },
    data: { signedFileKey: stored.key, signedFileHash: stored.hash, signedAt: envelope.completedAt ?? new Date() },
  })
  if (kept.count === 1) return { bytes, title: document.title }
  await removeSignFile(orgId, stored.key)
  const winner = await read()
  return winner?.signedFileKey && winner.signedFileHash
    ? { bytes: await readSignFile(orgId, winner.signedFileKey, winner.signedFileHash), title: winner.title }
    : { bytes, title: document.title }
}

const SIGNED_SUFFIX = { az: "imzalı", ru: "подписан", en: "signed" } as const

export function signFileName(title: string, signed?: "az" | "ru" | "en" | null): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/\.pdf$/i, "").slice(0, 120) || "document"
  return `${base}${signed ? ` (${SIGNED_SUFFIX[signed]})` : ""}.pdf`
}
