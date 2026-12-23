import { describe, expect, it } from "vitest"
import { findMaterials } from "@/lib/inbox/materials/find"
import {
  MATERIAL_CHANNELS, MATERIAL_IMAGE_MAX_BYTES, MATERIAL_MAX_BYTES, materialExtension, materialGoes, materialLink, materialLinkText, materialRefusedBy, materialTypeOf, videoCodecOf,
} from "@/lib/inbox/materials/limits"

/** «Materiallar»: which channel carries what (platform documentation, 2026-12-23) — the one rule of the screen and the sender. */
const MB = 1024 * 1024
const image = (sizeBytes: number) => ({ kind: "image", mimeType: "image/jpeg", sizeBytes })
const video = (sizeBytes: number, videoCodec = "h264", mimeType = "video/mp4") => ({ kind: "video", mimeType, sizeBytes, videoCodec })
const pdf = (sizeBytes: number) => ({ kind: "document", mimeType: "application/pdf", sizeBytes })

describe("which channel carries a material", () => {
  it("a picture made light by the CRM goes everywhere", () => {
    expect(materialRefusedBy(image(MATERIAL_IMAGE_MAX_BYTES))).toEqual([])
  })

  it("a heavy catalogue goes to WhatsApp and Telegram, not to Instagram and Messenger", () => {
    expect(materialRefusedBy(pdf(MATERIAL_MAX_BYTES))).toEqual(["instagram", "facebook"])
    expect(materialGoes(pdf(25 * MB), "instagram")).toEqual({ ok: true, as: "file" })
    expect(materialGoes(pdf(25 * MB + 1), "instagram")).toEqual({ ok: false, why: "too_big", maxBytes: 25 * MB })
  })

  it("WhatsApp takes a video up to 16 MB and only the format it plays", () => {
    expect(materialGoes(video(16 * MB), "whatsapp").ok).toBe(true)
    expect(materialGoes(video(16 * MB + 1), "whatsapp")).toMatchObject({ ok: false, why: "too_big" })
    expect(materialGoes(video(MB, "other"), "whatsapp")).toEqual({ ok: false, why: "video_format" })
    expect(materialGoes(video(MB, "h264", "video/quicktime"), "whatsapp")).toEqual({ ok: false, why: "video_format" })
    expect(materialRefusedBy(video(20 * MB, "other"))).toEqual(["whatsapp"])
  })

  it("Instagram takes no document but PDF", () => {
    const sheet = { kind: "document", mimeType: materialTypeOf("qiymet.xlsx")!.mime, sizeBytes: MB }
    expect(materialRefusedBy(sheet)).toEqual(["instagram"])
    expect(materialGoes(sheet, "instagram")).toEqual({ ok: false, why: "pdf_only" })
  })

  it("a link goes as words even where no file does", () => {
    const link = { kind: "link", mimeType: null, sizeBytes: null }
    for (const channel of [...MATERIAL_CHANNELS, "sms", "vkontakte"]) expect(materialGoes(link, channel)).toEqual({ ok: true, as: "link" })
    expect(materialGoes(image(1), "sms")).toEqual({ ok: false, why: "no_files" })
    expect(materialLinkText({ name: "3D tur", linkUrl: "https://example.com/tur" })).toBe("3D tur\nhttps://example.com/tur")
  })
})

describe("what a file is", () => {
  it("by its name", () => {
    expect(materialExtension("C:\\Sənədlər\\Kataloq 2027.PDF")).toBe("pdf")
    expect(materialTypeOf("foto.JPEG")).toEqual({ extension: "jpg", mime: "image/jpeg", kind: "image" })
    expect(["proqram.exe", "sehife.html", "adsiz", ".pdf"].map((name) => materialTypeOf(name))).toEqual([null, null, null, null])
  })

  it("a video says its format in its own bytes", () => {
    const bytes = (word: string) => Uint8Array.from([0, 0, ...new TextEncoder().encode(`stsd a av avc ${word}`), 0])
    expect(videoCodecOf(bytes("avc1"))).toBe("h264")
    expect(videoCodecOf(bytes("avc3"))).toBe("h264")
    expect(videoCodecOf(bytes("hvc1"))).toBe("other")
    expect(videoCodecOf(new Uint8Array())).toBe("other")
  })

  it("a link is an https address a customer can open", () => {
    expect(materialLink("  https://youtube.com/watch?v=1 ")).toBe("https://youtube.com/watch?v=1")
    for (const bad of ["http://example.com", "javascript:alert(1)", "https://localhost", "https://user:pass@example.com", "example.com", "", `https://example.com/${"a".repeat(500)}`]) expect(materialLink(bad), bad).toBeNull()
  })
})

describe("finding one", () => {
  const list = [
    { name: "3 otaqlı mənzilin planı", whenToSend: "3 otaqlı mənzil soruşulanda", kind: "image" },
    { name: "Kredit şərtləri", whenToSend: "İlkin ödəniş soruşulanda", kind: "document" },
  ]
  it("by any words of the name or of the phrase, however they are typed", () => {
    expect(findMaterials(list, { query: "plani 3" })).toEqual([list[0]])
    expect(findMaterials(list, { query: "ILKIN odenis" })).toEqual([list[1]])
    expect(findMaterials(list, { query: "", kind: "document" })).toEqual([list[1]])
    expect(findMaterials(list, { query: "kredit", kind: "image" })).toEqual([])
  })
})
