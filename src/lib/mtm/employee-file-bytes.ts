/**
 * The bytes of an employee's own files — what HR keep on the card and what the person photographed for the questionnaire:
 * sealed with the organization's key in a private directory (`employee-files/<orgId>/<hex>.<ext>`), never served by address.
 * What a file is, its own first bytes say. Who may put one or open one, the stores ask before they call this.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { EMPLOYEE_FILE_MAX_BYTES, employeeFileType } from "@/lib/mtm/employee-documents"

export const EMPLOYEE_FILES_DIRECTORY = "employee-files"
const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpg|png|webp)$/

function filePath(organizationId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(organizationId) || !STORED_NAME.test(key)) throw new AttendanceRequestError("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
  return path.join(runtimePrivateUploadDirectory(EMPLOYEE_FILES_DIRECTORY), organizationId, key)
}

export interface KeptEmployeeFile { key: string; ext: string; mime: string; size: number }
/** The bytes are on the disk before a row names them; whoever fails to write the row drops them. */
export async function keepEmployeeFileBytes(organizationId: string, bytes: Buffer): Promise<KeptEmployeeFile> {
  if (bytes.length === 0) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "EMPTY")
  if (bytes.length > EMPLOYEE_FILE_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TOO_LARGE", 413)
  const type = employeeFileType(bytes)
  if (!type) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TYPE")
  const key = `${randomBytes(16).toString("hex")}.${type.ext}`, target = filePath(organizationId, key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(organizationId, bytes), { mode: 0o640 })
  return { key, ext: type.ext, mime: type.mime, size: bytes.length }
}
export async function readEmployeeFileBytes(organizationId: string, key: string): Promise<Buffer> {
  const target = filePath(organizationId, key), stored = await readFile(target).catch(() => null)
  if (!stored) throw new AttendanceRequestError("MTM_ATTENDANCE_FILE_UNAVAILABLE", 503)
  return openTenantFileBytes(organizationId, stored)
}
/** True — the file is gone, or was not there. */
export async function dropEmployeeFileBytes(organizationId: string, key: string): Promise<boolean> {
  try { await unlink(filePath(organizationId, key)); return true } catch (error) { return (error as NodeJS.ErrnoException)?.code === "ENOENT" }
}
