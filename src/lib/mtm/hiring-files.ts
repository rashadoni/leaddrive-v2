/**
 * Where resumes lie: sealed with the organization's key in a private directory (`candidate-files/<orgId>/<hex>.<ext>`), never
 * served by address (src/lib/mtm/hiring-store.ts reads them for somebody it has checked). A file from a stranger is taken for
 * what its own bytes say.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { RESUME_MAX_BYTES, RESUME_TYPES, type ResumeExtension } from "@/lib/mtm/hiring"

export const CANDIDATE_FILES_DIRECTORY = "candidate-files"
const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpg|png|webp|docx|doc)$/

/** What the file is by its own first bytes; what it is called and what the browser says of it are not asked. */
export function resumeType(bytes: Uint8Array): { ext: ResumeExtension; mime: string } | null {
  const at = (signature: readonly number[], from = 0) => signature.every((value, index) => bytes[from + index] === value)
  const is = (ext: ResumeExtension) => ({ ext, mime: RESUME_TYPES[ext] })
  if (bytes.length < 12) return null
  if (at([0x25, 0x50, 0x44, 0x46, 0x2d])) return is("pdf")
  if (at([0xff, 0xd8, 0xff])) return is("jpg")
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return is("png")
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return is("webp")
  if (at([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return is("doc")
  // Any archive starts so; a Word file names its text in the list at the end.
  if (at([0x50, 0x4b, 0x03, 0x04]) && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("word/document.xml")) return is("docx")
  return null
}

function filePath(organizationId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(organizationId) || !STORED_NAME.test(key)) throw new Error("Unsafe resume path")
  return path.join(runtimePrivateUploadDirectory(CANDIDATE_FILES_DIRECTORY), organizationId, key)
}

export interface KeptResume { fileKey: string; fileMime: string; fileSize: number; fileName: string }
/** The bytes are on the disk before a row names them. */
export async function keepResume(organizationId: string, file: { bytes: Buffer; fileName: string }): Promise<KeptResume> {
  const type = resumeType(file.bytes)
  if (!type) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", "file:type")
  if (file.bytes.length > RESUME_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", "file:large", 413)
  const fileKey = `${randomBytes(16).toString("hex")}.${type.ext}`, target = filePath(organizationId, fileKey)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(organizationId, file.bytes), { mode: 0o640 })
  const fileName = file.fileName.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(-120) || `CV.${type.ext}`
  return { fileKey, fileMime: type.mime, fileSize: file.bytes.length, fileName }
}
export async function readResume(organizationId: string, fileKey: string): Promise<Buffer | null> {
  const stored = await readFile(filePath(organizationId, fileKey)).catch(() => null)
  return stored ? openTenantFileBytes(organizationId, stored) : null
}
/** True — the file is gone, or was not there. */
export async function dropResume(organizationId: string, fileKey: string): Promise<boolean> {
  try { await unlink(filePath(organizationId, fileKey)); return true } catch (error) { return (error as NodeJS.ErrnoException)?.code === "ENOENT" }
}
