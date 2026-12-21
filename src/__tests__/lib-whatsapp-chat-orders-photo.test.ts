import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { resetMasterKekCache } from "@/lib/crypto/tenant-pii-encryption"
import { CHAT_ORDER_PHOTO_MAX_BYTES, readChatOrderPhoto } from "@/lib/pharmacy-orders/whatsapp-orders/photo"

/**
 * A pharmacy's photo of its list, as the WhatsApp order agent opens it (owner, 2026-11-30: «закрывай
 * открытые»). The file is the one the webhook stored — sealed with the organization's key — read from a
 * real directory here; nothing of the reading is replaced.
 */
const TEST_KEK = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
const ORG = "org-zeytun"
const OTHER = "org-other"
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03])

let directory = ""
/** A file as lib/whatsapp-media.ts stores it; the address the message row keeps. */
async function stored(organizationId: string, name: string, bytes: Buffer, sealed = true) {
  await mkdir(path.join(directory, organizationId), { recursive: true })
  await writeFile(path.join(directory, organizationId, name), sealed ? sealTenantFile(organizationId, bytes) : bytes)
  return `/uploads/whatsapp/${organizationId}/${name}`
}

beforeAll(async () => { directory = await mkdtemp(path.join(tmpdir(), "chat-order-photo-")) })
afterAll(async () => { await rm(directory, { recursive: true, force: true }) })
beforeEach(() => { process.env.TENANT_PII_MASTER_KEY = TEST_KEK; resetMasterKekCache() })
afterEach(() => { delete process.env.TENANT_PII_MASTER_KEY; resetMasterKekCache() })

describe("a pharmacy's photo for the WhatsApp order agent", () => {
  it("is the stored picture itself, unsealed, with the kind the model is told", async () => {
    const url = await stored(ORG, "0123456789abcdef.jpg", JPEG)
    expect(await readChatOrderPhoto(ORG, url, directory)).toEqual({ mimeType: "image/jpeg", data: JPEG.toString("base64") })
    expect(await readChatOrderPhoto(ORG, await stored(ORG, "aaaaaaaaaaaaaaaa.png", JPEG), directory)).toMatchObject({ mimeType: "image/png" })
    expect(await readChatOrderPhoto(ORG, await stored(ORG, "bbbbbbbbbbbbbbbb.webp", JPEG), directory)).toMatchObject({ mimeType: "image/webp" })
    // On disk it is not the picture: it is sealed, and what the model gets is what the pharmacy sent.
    const { readFile } = await import("node:fs/promises")
    expect((await readFile(path.join(directory, ORG, "0123456789abcdef.jpg"))).equals(JPEG)).toBe(false)
  })

  it("is a picture kept before files were sealed too", async () => {
    const url = await stored(ORG, "cccccccccccccccc.jpg", JPEG, false)
    expect(await readChatOrderPhoto(ORG, url, directory)).toEqual({ mimeType: "image/jpeg", data: JPEG.toString("base64") })
  })

  it("is never another organization's file, whatever the message row says", async () => {
    const theirs = await stored(OTHER, "dddddddddddddddd.jpg", JPEG)
    expect(await readChatOrderPhoto(ORG, theirs, directory)).toBeNull()
    // Nor a path that climbs out of the organization's own directory.
    await stored(OTHER, "eeeeeeeeeeeeeeee.jpg", JPEG)
    for (const url of [`/uploads/whatsapp/${ORG}/../${OTHER}/eeeeeeeeeeeeeeee.jpg`, `/uploads/whatsapp/${ORG}/..%2F${OTHER}%2Feeeeeeeeeeeeeeee.jpg`,
      `/uploads/whatsapp/../whatsapp/${ORG}/0123456789abcdef.jpg`, `/uploads/mtm/${ORG}/0123456789abcdef.jpg`, `uploads/whatsapp/${ORG}/0123456789abcdef.jpg`,
      `https://example.com/uploads/whatsapp/${ORG}/0123456789abcdef.jpg`]) {
      expect(await readChatOrderPhoto(ORG, url, directory), url).toBeNull()
    }
  })

  it("is nothing for what the model cannot be shown: a document, a voice note, a missing or an oversized file", async () => {
    expect(await readChatOrderPhoto(ORG, await stored(ORG, "ffffffffffffffff.pdf", JPEG), directory)).toBeNull()
    expect(await readChatOrderPhoto(ORG, await stored(ORG, "1111111111111111.ogg", JPEG), directory)).toBeNull()
    expect(await readChatOrderPhoto(ORG, `/uploads/whatsapp/${ORG}/2222222222222222.jpg`, directory)).toBeNull()
    expect(await readChatOrderPhoto(ORG, null, directory)).toBeNull()
    expect(await readChatOrderPhoto(ORG, "", directory)).toBeNull()
    const large = await stored(ORG, "3333333333333333.jpg", Buffer.alloc(CHAT_ORDER_PHOTO_MAX_BYTES + 1, 7))
    expect(await readChatOrderPhoto(ORG, large, directory)).toBeNull()
    const fits = await stored(ORG, "4444444444444444.jpg", Buffer.alloc(CHAT_ORDER_PHOTO_MAX_BYTES, 7))
    expect((await readChatOrderPhoto(ORG, fits, directory))?.data.length).toBe(Math.ceil(CHAT_ORDER_PHOTO_MAX_BYTES / 3) * 4)
  })

  it("is nothing when the file was sealed for another organization: a copied file opens for nobody else", async () => {
    await mkdir(path.join(directory, ORG), { recursive: true })
    await writeFile(path.join(directory, ORG, "5555555555555555.jpg"), sealTenantFile(OTHER, JPEG))
    expect(await readChatOrderPhoto(ORG, `/uploads/whatsapp/${ORG}/5555555555555555.jpg`, directory)).toBeNull()
  })
})
