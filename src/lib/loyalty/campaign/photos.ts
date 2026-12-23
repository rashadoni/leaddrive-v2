/**
 * Receipt campaigns — the photo of a receipt, sealed with the organization's
 * key in a private directory. A receipt can carry a person's name or a card's
 * last digits, so it is a client file like any other.
 */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"

export const RECEIPT_PHOTOS_DIRECTORY = "loyalty-receipts"
/** The reader takes a picture up to 5 MB; the page shrinks the photo long before that. */
export const RECEIPT_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export type ReceiptPhotoType = "image/jpeg" | "image/png" | "image/webp"

const EXTENSION: Record<ReceiptPhotoType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }
const STORED_NAME = /^[0-9a-f]{32}\.(jpg|png|webp)$/

/** What the bytes are, whatever the phone called them. */
export function receiptPhotoType(bytes: Buffer): ReceiptPhotoType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png"
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp"
  return null
}

function directoryOf(orgId: string): string {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("receipt photo organization")
  return path.join(runtimePrivateUploadDirectory(RECEIPT_PHOTOS_DIRECTORY), orgId)
}

function pathOf(orgId: string, name: string): string {
  if (!STORED_NAME.test(name)) throw new Error("receipt photo name")
  return path.join(directoryOf(orgId), name)
}

export async function storeReceiptPhoto(orgId: string, bytes: Buffer, type: ReceiptPhotoType): Promise<string> {
  const name = `${randomBytes(16).toString("hex")}.${EXTENSION[type]}`
  await mkdir(directoryOf(orgId), { recursive: true, mode: 0o750 })
  await writeFile(pathOf(orgId, name), sealTenantFile(orgId, bytes), { mode: 0o640 })
  return name
}

export async function readReceiptPhoto(orgId: string, name: string): Promise<{ bytes: Buffer; type: ReceiptPhotoType }> {
  const bytes = await openTenantFileBytes(orgId, await readFile(pathOf(orgId, name)))
  return { bytes, type: receiptPhotoType(bytes) ?? "image/jpeg" }
}

export const removeReceiptPhoto = (orgId: string, name: string): Promise<void> => rm(pathOf(orgId, name), { force: true })
export const removeAllReceiptPhotos = (orgId: string): Promise<void> => rm(directoryOf(orgId), { recursive: true, force: true })
