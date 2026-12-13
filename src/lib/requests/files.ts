/**
 * The files of a request (a receipt, an offer): sealed with the organization's
 * key in a private directory and served only by the request's own route, to
 * those who see the request.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"

export const APPROVAL_FILES_DIRECTORY = "approval-files"
export const REQUEST_FILE_MAX_BYTES = 10 * 1024 * 1024
export const REQUEST_FILES_MAX = 5

const starts = (bytes: Uint8Array, head: number[], at = 0) => head.every((value, i) => bytes[at + i] === value)

/** What the file is by its own bytes, never by its name: a PDF or a picture. Anything else is not taken. */
export function fileKind(bytes: Uint8Array): { ext: string; mime: string } | null {
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46])) return { ext: "pdf", mime: "application/pdf" }
  if (starts(bytes, [0xff, 0xd8, 0xff])) return { ext: "jpg", mime: "image/jpeg" }
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47])) return { ext: "png", mime: "image/png" }
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { ext: "webp", mime: "image/webp" }
  return null
}

const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpg|png|webp)$/

function filePath(orgId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(orgId) || !STORED_NAME.test(key)) throw new Error("approval file name")
  return path.join(runtimePrivateUploadDirectory(APPROVAL_FILES_DIRECTORY), orgId, key)
}

export async function storeRequestFile(orgId: string, bytes: Buffer, ext: string): Promise<string> {
  const key = `${randomBytes(16).toString("hex")}.${ext}`
  const target = filePath(orgId, key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(orgId, bytes), { mode: 0o640 })
  return key
}

export const readRequestFile = async (orgId: string, key: string): Promise<Buffer> => openTenantFileBytes(orgId, await readFile(filePath(orgId, key)))

/** Only files of a request that was never written. */
export const dropRequestFile = (orgId: string, key: string): Promise<void> => unlink(filePath(orgId, key)).catch(() => undefined)
