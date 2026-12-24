/**
 * What the inbox takes as a file and how it is kept — one way for the composer's small files (POST
 * /api/v1/inbox/upload), for heavy ones sent in parts (…/upload/parts) and so for «Materiallar», whose files are
 * inbox files with a name and a rule of use. Sealed with the organization's key as
 * `/uploads/inbox/<org>/<hex>.<ext>`, served by the uploads route to people who read the inbox.
 */
import crypto from "node:crypto"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"

const ALLOWED_MIME = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif",
  "video/mp4", "video/quicktime",
  "audio/ogg", "audio/mpeg", "audio/aac", "audio/mp4", "audio/amr",
  "application/pdf", "text/plain", "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
])
// Reject executable / script extensions even if the MIME looks benign (defense in depth).
const BLOCKED_EXT = [
  ".exe", ".bat", ".cmd", ".com", ".msi", ".scr", ".jar", ".js", ".mjs", ".cjs",
  ".ps1", ".psm1", ".sh", ".bash", ".zsh", ".vbs", ".vbe", ".wsf", ".hta",
  ".app", ".dmg", ".pkg", ".php", ".phtml", ".phar", ".py", ".rb", ".pl",
  ".html", ".htm", ".svg", ".dll", ".sys",
]

/** Why the inbox does not take this file, in the words of its routes, or null. */
export function inboxFileProblem(name: string, type: string): string | null {
  if (!ALLOWED_MIME.has(type)) return `Unsupported file type: ${type}`
  const lowerName = name.toLowerCase()
  const extMatch = lowerName.match(/\.[a-z0-9]+$/)
  if (extMatch && BLOCKED_EXT.includes(extMatch[0])) return `Disallowed file extension: ${extMatch[0]}`
  // Reject double-extension tricks like "foo.exe.pdf".
  if (BLOCKED_EXT.some((ext) => lowerName.includes(ext + "."))) return "Suspicious filename"
  return null
}

/** Writes the sealed file and returns the address it is known by. */
export async function storeInboxFile(orgId: string, name: string, bytes: Buffer): Promise<string> {
  const ext = path.extname(name).toLowerCase().slice(0, 10).replace(/[^a-z0-9.]/g, "")
  const storedName = `${crypto.randomBytes(8).toString("hex")}${ext}`
  const directory = path.join(runtimePublicUploadDirectory("inbox"), orgId)
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, storedName), sealTenantFile(orgId, bytes))
  return `/${path.posix.join("uploads", "inbox", orgId, storedName)}`
}

const STORED_URL = /^\/uploads\/inbox\/([^/]+)\/([0-9a-f]{8,64}(?:\.[a-z0-9]{1,10})?)$/

/** Takes the file off the disk. Only the caller knows that nothing points at it any more. */
export async function removeInboxFile(orgId: string, url: string): Promise<void> {
  const match = STORED_URL.exec(url)
  if (!match || match[1] !== orgId) return
  await unlink(path.join(runtimePublicUploadDirectory("inbox"), orgId, match[2])).catch(() => undefined)
}
