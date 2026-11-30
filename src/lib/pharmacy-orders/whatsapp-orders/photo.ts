/**
 * A pharmacy's photo of its list, for the WhatsApp order agent (owner, 2026-11-30: «закрывай открытые» —
 * until then the agent answered a photo with «напишите список текстом»). The webhook already keeps the
 * picture, sealed with the organization's key, where the inbox shows it from (lib/whatsapp-media.ts);
 * the agent reads the same file and gives the model the picture itself.
 *
 * Only a picture of this organization, of a kind the model reads, and small enough to send inline.
 * Anything else — and any failure — is «no photo»: the model is then told the picture is not available
 * and asks the pharmacy to write the list.
 */
import { readFile, stat } from "node:fs/promises"
import path from "node:path"

import { openTenantFileBytes } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"

/** A phone's photo of a sheet of paper is 1–4 MB; the request to the model carries it as base64, a third larger. */
export const CHAT_ORDER_PHOTO_MAX_BYTES = 5 * 1024 * 1024
/** The newest photos of the order's chat the model is shown; an older one is named as not available. */
export const CHAT_ORDER_PHOTOS = 4

export type ChatOrderPhoto = { mimeType: string; data: string }

/** As lib/whatsapp-media.ts names a stored file: /uploads/whatsapp/<organization>/<16 hex>.<ext>. */
const STORED = /^\/uploads\/whatsapp\/([A-Za-z0-9_-]{1,128})\/([0-9a-f]{16})\.(jpg|png|webp)$/
const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }

export async function readChatOrderPhoto(organizationId: string, mediaUrl: string | null | undefined,
  directory: string = runtimePublicUploadDirectory("whatsapp")): Promise<ChatOrderPhoto | null> {
  const stored = typeof mediaUrl === "string" ? STORED.exec(mediaUrl) : null
  // The organization in the address is the one asking: a message row naming another's file opens nothing.
  if (!stored || stored[1] !== organizationId) return null
  try {
    const file = path.join(directory, organizationId, `${stored[2]}.${stored[3]}`)
    // The sealed file is a little larger than the picture; one far over the limit is not read at all.
    if ((await stat(file)).size > CHAT_ORDER_PHOTO_MAX_BYTES + 1024 * 1024) return null
    const bytes = await openTenantFileBytes(organizationId, await readFile(file))
    if (!bytes.byteLength || bytes.byteLength > CHAT_ORDER_PHOTO_MAX_BYTES) return null
    return { mimeType: MIME[stored[3]], data: bytes.toString("base64") }
  } catch {
    return null
  }
}
