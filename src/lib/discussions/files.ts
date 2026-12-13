import crypto from "node:crypto"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { validateUploadBytes } from "@/lib/upload-security"
import { DISCUSSION_FILE_SUBDIR, discussionFileType, fileRefusal, type DiscussionFile, type FileRefusal } from "./model"

/**
 * Files of a discussion: sealed with the organization's key under uploads/discussion-files/<32-hex>.<ext> and
 * handed out by the uploads gate, which asks for the record's own right (`/uploads/discussion-files/<name>`).
 */
const STORED_NAME = /^[0-9a-f]{32}\.[a-z0-9]{1,5}$/
const UNSENT_FILE_MS = 24 * 60 * 60_000

export const discussionFileUrl = (fileName: string) => `/uploads/${DISCUSSION_FILE_SUBDIR}/${fileName}`

type FileRow = { id: string; fileName: string; originalName: string; fileSize: number; mimeType: string }
export const discussionFileView = (row: FileRow): DiscussionFile =>
  ({ id: row.id, name: row.originalName, size: row.fileSize, mimeType: row.mimeType, url: discussionFileUrl(row.fileName) })

/** Bytes of files whose rows are already gone. A name is ours (hex and a known extension), never a path. */
export async function removeDiscussionFiles(names: readonly string[]): Promise<void> {
  const directory = runtimePublicUploadDirectory(DISCUSSION_FILE_SUBDIR)
  await Promise.all(names.filter((name) => STORED_NAME.test(name)).map((name) => unlink(path.join(directory, name)).catch(() => undefined)))
}

/**
 * Names of the files a record's discussion holds — read BEFORE the record is deleted: the rows go with it by the
 * foreign key, and a file without a row is never found again.
 */
export async function discussionFileNames(orgId: string, records: { deals: readonly string[] } | { contracts: readonly string[] }): Promise<string[]> {
  const thread = "deals" in records ? { dealId: { in: [...records.deals] } } : { contractId: { in: [...records.contracts] } }
  const rows: Array<{ fileName: string }> = await prisma.teamMessageFile.findMany({ where: { organizationId: orgId, thread }, select: { fileName: true } })
  return rows.map((row) => row.fileName)
}

export async function storeDiscussionFile(input: { orgId: string; threadId: string; userId: string; file: File }): Promise<
  { ok: true; file: DiscussionFile } | { ok: false; refusal: FileRefusal }
> {
  const { orgId, threadId, userId, file } = input
  const type = discussionFileType(file.name)
  const refusal = fileRefusal(file)
  if (refusal || !type) return { ok: false, refusal: refusal ?? "type" }
  const bytes = Buffer.from(await file.arrayBuffer())
  if (validateUploadBytes(type.mimeType, bytes)) return { ok: false, refusal: "content" }

  // Files this person sent here and never put into a message.
  const unsent: Array<{ id: string; fileName: string }> = await prisma.teamMessageFile.findMany({
    where: { organizationId: orgId, threadId, uploadedById: userId, messageId: null, createdAt: { lt: new Date(Date.now() - UNSENT_FILE_MS) } },
    select: { id: true, fileName: true },
  })
  if (unsent.length > 0) {
    await prisma.teamMessageFile.deleteMany({ where: { organizationId: orgId, id: { in: unsent.map((row) => row.id) }, messageId: null } })
    await removeDiscussionFiles(unsent.map((row) => row.fileName))
  }

  const fileName = `${crypto.randomBytes(16).toString("hex")}.${type.extension}`
  const directory = runtimePublicUploadDirectory(DISCUSSION_FILE_SUBDIR)
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, fileName), sealTenantFile(orgId, bytes))
  const row = await prisma.teamMessageFile.create({
    data: {
      organizationId: orgId, threadId, uploadedById: userId, fileName,
      originalName: file.name.slice(0, 300), fileSize: file.size, mimeType: type.mimeType,
    },
  })
  return { ok: true, file: discussionFileView(row) }
}

/** Whether a stored file may be handed to this reader — asked by the uploads gate. */
export async function discussionFileOf(orgId: string, userId: string, fileName: string): Promise<{ scope: "deals" | "contracts"; originalName: string } | null> {
  const file = await prisma.teamMessageFile.findFirst({
    where: { organizationId: orgId, fileName },
    select: { originalName: true, messageId: true, uploadedById: true, thread: { select: { dealId: true } } },
  })
  // Not in a message yet — nobody's but the sender's.
  if (!file || (!file.messageId && file.uploadedById !== userId)) return null
  return { scope: file.thread.dealId ? "deals" : "contracts", originalName: file.originalName }
}
