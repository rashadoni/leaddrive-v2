/** The statement files as the bank gave them: sealed with the organization's key, `bank-statements/<org>/<hex>.<ext>`. */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"

export const STATEMENT_FILES_DIRECTORY = "bank-statements"
const STORED_NAME = /^[0-9a-f]{32}\.[a-z0-9]{1,6}$/

function directoryOf(orgId: string): string {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("statement file organization")
  return path.join(runtimePrivateUploadDirectory(STATEMENT_FILES_DIRECTORY), orgId)
}

function pathOf(orgId: string, key: string): string {
  if (!STORED_NAME.test(key)) throw new Error("statement file name")
  return path.join(directoryOf(orgId), key)
}

export async function storeStatementFile(orgId: string, fileName: string, bytes: Buffer): Promise<string> {
  const extension = /\.([a-z0-9]{1,6})$/i.exec(fileName)?.[1]?.toLowerCase() ?? "txt"
  const key = `${randomBytes(16).toString("hex")}.${extension}`
  await mkdir(directoryOf(orgId), { recursive: true, mode: 0o750 })
  await writeFile(pathOf(orgId, key), sealTenantFile(orgId, bytes), { mode: 0o640 })
  return key
}

export const readStatementFileBytes = async (orgId: string, key: string): Promise<Buffer> => openTenantFileBytes(orgId, await readFile(pathOf(orgId, key)))

export async function removeStatementFiles(orgId: string, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => unlink(pathOf(orgId, key)).catch(() => undefined)))
}

export const removeAllStatementFiles = (orgId: string): Promise<void> => rm(directoryOf(orgId), { recursive: true, force: true })
