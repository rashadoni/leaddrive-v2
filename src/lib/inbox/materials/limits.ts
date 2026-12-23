/**
 * «Materiallar» — what a file for customers may be and which channel carries it (owner 2026-12-23, plan
 * docs/module-plans/ai-agent-sales-gaps.md, step 4). Pure: the screen, the server and the sender ask the same
 * functions, so the screen never promises a channel the sender would refuse.
 *
 * The limits are the platforms' own, read in their documentation on 2026-12-23: WhatsApp Cloud API «Media»,
 * Instagram API with Instagram Login «Messaging», Messenger Platform «Saving assets», Telegram Bot API
 * «Sending files».
 */
const MB = 1024 * 1024

export const MATERIAL_KINDS = ["image", "video", "document", "link"] as const
export type MaterialKind = (typeof MATERIAL_KINDS)[number]

/** The language of the file: whom it can be sent to. `any` — it has no words, or they do not matter. */
export const MATERIAL_LANGUAGES = ["any", "az", "ru", "en"] as const
export type MaterialLanguage = (typeof MATERIAL_LANGUAGES)[number]

/** Channels that take a file from us. The others (SMS, TikTok, VK, e-mail) take a link, as text. */
export const MATERIAL_CHANNELS = ["whatsapp", "instagram", "facebook", "telegram"] as const
export type MaterialChannel = (typeof MATERIAL_CHANNELS)[number]

/** The most one material may weigh. Heavier video is added as a link. */
export const MATERIAL_MAX_BYTES = 50 * MB
/** A picture is made lighter in the browser down to this, so that every channel takes it. */
export const MATERIAL_IMAGE_MAX_BYTES = 5 * MB
/** WhatsApp refuses a picture longer than this on either side. */
export const MATERIAL_IMAGE_MAX_SIDE = 4096
export const MATERIAL_NAME_MAX = 120
export const MATERIAL_WHEN_MAX = 300
export const MATERIAL_LINK_MAX = 500
/** The small picture of a tile, made by the browser. */
export const MATERIAL_THUMB_MAX_BYTES = 300 * 1024
/** Files that go with one automatic reply. */
export const MATERIALS_PER_REPLY = 3
export const MATERIALS_PER_ORGANIZATION = 200

/** Extensions a material is stored with, and the type each stands for. */
const TYPES: Record<string, { mime: string; kind: Exclude<MaterialKind, "link"> }> = {
  jpg: { mime: "image/jpeg", kind: "image" },
  png: { mime: "image/png", kind: "image" },
  mp4: { mime: "video/mp4", kind: "video" },
  mov: { mime: "video/quicktime", kind: "video" },
  pdf: { mime: "application/pdf", kind: "document" },
  doc: { mime: "application/msword", kind: "document" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "document" },
  xls: { mime: "application/vnd.ms-excel", kind: "document" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "document" },
  ppt: { mime: "application/vnd.ms-powerpoint", kind: "document" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", kind: "document" },
}

/** «.PDF» of «Kataloq.PDF» as `pdf`; `jpeg` is `jpg`; "" when the name has no extension. */
export function materialExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/u).pop() ?? ""
  const dot = base.lastIndexOf(".")
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : ""
  return ext === "jpeg" ? "jpg" : ext
}

export function materialTypeOf(fileName: string): { extension: string; mime: string; kind: Exclude<MaterialKind, "link"> } | null {
  const extension = materialExtension(fileName)
  const type = TYPES[extension]
  return type ? { extension, ...type } : null
}

export interface MaterialShape {
  kind: string
  mimeType: string | null
  sizeBytes: number | null
  /** Video only: whether its picture is H.264 (`h264`), the only one WhatsApp plays. */
  videoCodec?: string | null
}

export type MaterialVerdict =
  | { ok: true; as: "file" | "link" }
  | { ok: false; why: "too_big"; maxBytes: number }
  | { ok: false; why: "pdf_only" | "video_format" | "no_files" }

const MAX: Record<MaterialChannel, { image: number; video: number; document: number }> = {
  whatsapp: { image: 5 * MB, video: 16 * MB, document: 100 * MB },
  instagram: { image: 8 * MB, video: 25 * MB, document: 25 * MB },
  facebook: { image: 8 * MB, video: 25 * MB, document: 25 * MB },
  telegram: { image: 10 * MB, video: 50 * MB, document: 50 * MB },
}

/** Whether this channel carries the material to a customer, and if not — why. */
export function materialGoes(material: MaterialShape, channel: string): MaterialVerdict {
  if (material.kind === "link") return { ok: true, as: "link" }
  const limits = MAX[channel as MaterialChannel]
  if (!limits || (material.kind !== "image" && material.kind !== "video" && material.kind !== "document")) return { ok: false, why: "no_files" }
  if (channel === "instagram" && material.kind === "document" && material.mimeType !== "application/pdf") return { ok: false, why: "pdf_only" }
  if (channel === "whatsapp" && material.kind === "video" && (material.mimeType !== "video/mp4" || (material.videoCodec ?? "h264") !== "h264")) {
    return { ok: false, why: "video_format" }
  }
  const maxBytes = limits[material.kind]
  return (material.sizeBytes ?? 0) > maxBytes ? { ok: false, why: "too_big", maxBytes } : { ok: true, as: "file" }
}

/** The four file channels that do not carry it. */
export function materialRefusedBy(material: MaterialShape): MaterialChannel[] {
  return MATERIAL_CHANNELS.filter((channel) => !materialGoes(material, channel).ok)
}

/**
 * `h264` when the video says so in its own index (the «avc1» entry), `other` for anything else — an iPhone's
 * HEVC above all. WhatsApp takes the upload of such a video and then does not deliver it.
 */
export function videoCodecOf(bytes: Uint8Array): "h264" | "other" {
  // a, v, c, 1 | a, v, c, 3
  for (let i = bytes.indexOf(0x61); i !== -1 && i < bytes.length - 3; i = bytes.indexOf(0x61, i + 1)) {
    if (bytes[i + 1] === 0x76 && bytes[i + 2] === 0x63 && (bytes[i + 3] === 0x31 || bytes[i + 3] === 0x33)) return "h264"
  }
  return "other"
}

/** An https address a customer can open, or null. */
export function materialLink(raw: string): string | null {
  const value = raw.trim()
  if (!value || value.length > MATERIAL_LINK_MAX) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

/** What a customer without the file's own channel still reads: the name and the address. */
export function materialLinkText(material: { name: string; linkUrl: string | null }): string {
  return `${material.name}\n${material.linkUrl ?? ""}`.trim()
}
