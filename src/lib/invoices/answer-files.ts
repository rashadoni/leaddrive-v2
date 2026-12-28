/**
 * The payment orders customers attach to «we have paid» on the page of an invoice: sealed with the organization's key in a
 * private directory and handed out only inside the CRM, by the invoice's own route. The page never gives a file back.
 */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { validateUploadBytes } from "@/lib/upload-security"
import { ANSWER_FILE_MAX } from "@/lib/invoices/answers"

const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpg|png|webp)$/
const TYPES: Record<string, { extension: string; mimeType: string }> = {
  pdf: { extension: "pdf", mimeType: "application/pdf" }, jpg: { extension: "jpg", mimeType: "image/jpeg" }, jpeg: { extension: "jpg", mimeType: "image/jpeg" },
  png: { extension: "png", mimeType: "image/png" }, webp: { extension: "webp", mimeType: "image/webp" },
}

function directoryOf(orgId: string): string {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("answer file organization")
  return path.join(runtimePrivateUploadDirectory("invoice-answers"), orgId)
}
function pathOf(orgId: string, key: string): string {
  if (!STORED_NAME.test(key)) throw new Error("answer file name")
  return path.join(directoryOf(orgId), key)
}

export interface AnswerFile { name: string; mimeType: string; extension: string; bytes: Buffer }

/** What the customer's browser sent, looked at by its own bytes: a stranger names the file as they like. */
export async function readAnswerFile(file: File): Promise<AnswerFile | "FILE_SIZE" | "FILE_TYPE"> {
  if (file.size > ANSWER_FILE_MAX) return "FILE_SIZE"
  const type = TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""]
  if (!type || file.size === 0) return "FILE_TYPE"
  const bytes = Buffer.from(await file.arrayBuffer())
  if (validateUploadBytes(type.mimeType, bytes)) return "FILE_TYPE"
  return { ...type, bytes, name: file.name.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 200) || `file.${type.extension}` }
}

export async function storeAnswerFile(orgId: string, file: AnswerFile): Promise<string> {
  const key = `${randomBytes(16).toString("hex")}.${file.extension}`
  await mkdir(directoryOf(orgId), { recursive: true, mode: 0o750 })
  await writeFile(pathOf(orgId, key), sealTenantFile(orgId, file.bytes), { mode: 0o640 })
  return key
}

export const openAnswerFile = async (orgId: string, key: string): Promise<Buffer> => openTenantFileBytes(orgId, await readFile(pathOf(orgId, key)))

/** Files whose rows are gone. */
export async function removeAnswerFiles(orgId: string, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => unlink(pathOf(orgId, key)).catch(() => undefined)))
}

/** Every such file of an organization that has been deleted for good. */
export const removeAllAnswerFiles = (orgId: string): Promise<void> => rm(directoryOf(orgId), { recursive: true, force: true })
