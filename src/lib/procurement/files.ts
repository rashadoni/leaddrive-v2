/**
 * Files of purchasing — a drawing sent with an asking, a price list the supplier attached: sealed with the organization's key in
 * a private directory (`procurement-files/<orgId>/<hex>.<ext>`) and handed out only by the routes that know whose they are.
 */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { validateUploadBytes } from "@/lib/upload-security"
import { FILE_MAX_BYTES } from "@/lib/procurement/inquiry/rules"

export const PROCUREMENT_FILES_DIRECTORY = "procurement-files"
const TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpe?g|png|webp|docx|xlsx)$/

function directoryOf(orgId: string): string {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("procurement file organization")
  return path.join(runtimePrivateUploadDirectory(PROCUREMENT_FILES_DIRECTORY), orgId)
}
function pathOf(orgId: string, name: string): string {
  if (!STORED_NAME.test(name)) throw new Error("procurement file name")
  return path.join(directoryOf(orgId), name)
}

export interface IncomingFile { name: string; mimeType: string; extension: string; bytes: Buffer }
/** Looked at by its own bytes: a stranger names a file as they like. */
export async function readIncomingFile(sent: unknown): Promise<IncomingFile | "FILE_SIZE" | "FILE_TYPE"> {
  if (!(sent instanceof File) || sent.size === 0) return "FILE_TYPE"
  if (sent.size > FILE_MAX_BYTES) return "FILE_SIZE"
  const extension = sent.name.split(".").pop()?.toLowerCase() ?? ""
  const mimeType = TYPES[extension]
  if (!mimeType) return "FILE_TYPE"
  const bytes = Buffer.from(await sent.arrayBuffer())
  if (validateUploadBytes(mimeType, bytes)) return "FILE_TYPE"
  return { mimeType, extension, bytes, name: sent.name.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 200) || `file.${extension}` }
}

export async function storeProcurementFile(orgId: string, file: IncomingFile): Promise<string> {
  const name = `${randomBytes(16).toString("hex")}.${file.extension}`
  await mkdir(directoryOf(orgId), { recursive: true, mode: 0o750 })
  await writeFile(pathOf(orgId, name), sealTenantFile(orgId, file.bytes), { mode: 0o640 })
  return name
}
export const openProcurementFile = async (orgId: string, name: string): Promise<Buffer> => openTenantFileBytes(orgId, await readFile(pathOf(orgId, name)))
/** Files whose rows are gone. */
export async function removeProcurementFiles(orgId: string, names: readonly string[]): Promise<void> {
  await Promise.all(names.map((name) => unlink(pathOf(orgId, name)).catch(() => undefined)))
}
/** Every such file of an organization that has been deleted for good. */
export const removeAllProcurementFiles = (orgId: string): Promise<void> => rm(directoryOf(orgId), { recursive: true, force: true })

/** The file as an answer: always a download, never a page of ours. */
export function fileResponse(row: { originalName: string; mimeType: string }, bytes: Buffer): Response {
  const plain = row.originalName.replace(/[^\x20-\x7e]|["\\]/g, "_")
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": row.mimeType, "Content-Length": String(bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
      "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(row.originalName)}`,
    },
  })
}
