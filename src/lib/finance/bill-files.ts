/**
 * The files of supplier bills: sealed with the organization's key in a private directory and handed out only by the
 * bill's own route, to those who read «Finance» (/api/finance/payables/[id]/files/[fileId]).
 */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"

export const BILL_FILES_DIRECTORY = "bill-files"
const STORED_NAME = /^[0-9a-f]{32}\.[a-z0-9]{1,5}$/

function directoryOf(orgId: string): string {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("bill file organization")
  return path.join(runtimePrivateUploadDirectory(BILL_FILES_DIRECTORY), orgId)
}

function pathOf(orgId: string, key: string): string {
  if (!STORED_NAME.test(key)) throw new Error("bill file name")
  return path.join(directoryOf(orgId), key)
}

export async function storeBillFile(orgId: string, bytes: Buffer, extension: string): Promise<string> {
  const key = `${randomBytes(16).toString("hex")}.${extension}`
  await mkdir(directoryOf(orgId), { recursive: true, mode: 0o750 })
  await writeFile(pathOf(orgId, key), sealTenantFile(orgId, bytes), { mode: 0o640 })
  return key
}

export const readBillFile = async (orgId: string, key: string): Promise<Buffer> => openTenantFileBytes(orgId, await readFile(pathOf(orgId, key)))

/** Files whose rows are gone. */
export async function removeBillFiles(orgId: string, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => unlink(pathOf(orgId, key)).catch(() => undefined)))
}

/** Every bill file of an organization that has been deleted for good. */
export const removeAllBillFiles = (orgId: string): Promise<void> => rm(directoryOf(orgId), { recursive: true, force: true })
