/**
 * A file the person has chosen for «Materiallar», made ready in their browser before anything is sent: a picture is
 * made light enough for every channel, a small picture for the tile is drawn (the picture itself, the first page of
 * a PDF, a frame of the video), and a video says whether WhatsApp will play it. The server checks all of it again
 * from the bytes (lib/inbox/materials/store).
 */
import { openPdfBytes } from "@/lib/client/pdf-view"
import {
  MATERIAL_IMAGE_MAX_BYTES,
  MATERIAL_IMAGE_MAX_SIDE,
  MATERIAL_MAX_BYTES,
  MATERIAL_THUMB_MAX_BYTES,
  materialExtension,
  materialTypeOf,
  videoCodecOf,
  type MaterialKind,
} from "@/lib/inbox/materials/limits"

export interface PreparedMaterial {
  /** What is uploaded; its name carries the extension the server stores it with. */
  file: File
  /** The name of the file the person chose. */
  originalName: string
  kind: Exclude<MaterialKind, "link">
  mimeType: string
  sizeBytes: number
  videoCodec: string | null
  /** The picture weighed this before it was made lighter. */
  shrunkFrom: number | null
  thumb: Blob | null
  /** The thumb as an address of this page; the owner of the draft releases it. */
  preview: string | null
}

export type PrepareRefusal = { refused: "type" } | { refused: "unreadable" } | { refused: "too_big"; sizeBytes: number }

const THUMB_SIDE = 640
/** Read as pictures and stored as JPEG: the channels take only JPEG and PNG. */
const REDRAWN = new Set(["webp", "heic", "heif", "gif"])
/** A torn PDF or a video the browser cannot play must not hold the form: the tile is then drawn with an icon. */
const THUMB_TIMEOUT_MS = 12_000

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))

type Drawable = { source: CanvasImageSource; width: number; height: number }

function drawn({ source, width, height }: Drawable, side: number): HTMLCanvasElement | null {
  const scale = Math.min(1, side / Math.max(width, height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d")
  if (!context) return null
  // JPEG knows no transparency: a logo on nothing would turn black.
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function thumbOf(picture: Drawable): Promise<Blob | null> {
  const canvas = drawn(picture, THUMB_SIDE)
  if (!canvas) return null
  for (const quality of [0.82, 0.6, 0.4]) {
    const blob = await toJpeg(canvas, quality)
    if (blob && blob.size <= MATERIAL_THUMB_MAX_BYTES) return blob
  }
  return null
}

/** Light enough for WhatsApp, the strictest of the channels: first by the side it allows, then smaller. */
async function lightened(picture: Drawable): Promise<Blob | null> {
  for (const [side, quality] of [[MATERIAL_IMAGE_MAX_SIDE, 0.9], [3200, 0.86], [2560, 0.82], [1920, 0.8]] as const) {
    const canvas = drawn(picture, side)
    const blob = canvas ? await toJpeg(canvas, quality) : null
    if (blob && blob.size <= MATERIAL_IMAGE_MAX_BYTES) return blob
  }
  return null
}

async function pdfCover(bytes: ArrayBuffer): Promise<Blob | null> {
  const pdf = await openPdfBytes(new Uint8Array(bytes))
  try {
    const page = await pdf.getPage(1)
    const plain = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: THUMB_SIDE / Math.max(plain.width, plain.height) })
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    const context = canvas.getContext("2d")
    if (!context) return null
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context, viewport }).promise
    return thumbOf({ source: canvas, width: canvas.width, height: canvas.height })
  } finally {
    void pdf.destroy()
  }
}

function videoFrame(file: File): Promise<Blob | null> {
  const video = document.createElement("video")
  const address = URL.createObjectURL(file)
  const event = (name: string) => new Promise<void>((resolve, reject) => {
    video.addEventListener(name, () => resolve(), { once: true })
    video.addEventListener("error", () => reject(new Error("video")), { once: true })
  })
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  const run = async () => {
    const ready = event("loadeddata")
    video.src = address
    await ready
    // The first frame is often black.
    const seeked = event("seeked")
    video.currentTime = Math.min(1, (Number.isFinite(video.duration) ? video.duration : 0) / 3)
    await seeked
    return thumbOf({ source: video, width: video.videoWidth, height: video.videoHeight })
  }
  return run().finally(() => { video.removeAttribute("src"); URL.revokeObjectURL(address) })
}

const orNothing = (work: Promise<Blob | null>): Promise<Blob | null> =>
  Promise.race([work.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), THUMB_TIMEOUT_MS))])

const previewOf = (thumb: Blob | null) => (thumb && typeof URL.createObjectURL === "function" ? URL.createObjectURL(thumb) : null)
const renamed = (name: string, extension: string) => `${name.replace(/\.[^.]+$/u, "")}.${extension}`

export async function prepareMaterialFile(chosen: File): Promise<PreparedMaterial | PrepareRefusal> {
  const extension = materialExtension(chosen.name)
  const type = materialTypeOf(chosen.name)
  if (!type && !REDRAWN.has(extension)) return { refused: "type" }
  if (chosen.size === 0) return { refused: "unreadable" }

  if (!type || type.kind === "image") {
    let picture: ImageBitmap
    try {
      picture = await createImageBitmap(chosen)
    } catch {
      return { refused: "unreadable" }
    }
    const drawable: Drawable = { source: picture, width: picture.width, height: picture.height }
    try {
      const fits = !!type && chosen.size <= MATERIAL_IMAGE_MAX_BYTES && Math.max(picture.width, picture.height) <= MATERIAL_IMAGE_MAX_SIDE
      const light = fits ? null : await lightened(drawable)
      if (!fits && !light) return { refused: "unreadable" }
      const file = light ? new File([light], renamed(chosen.name, "jpg"), { type: "image/jpeg" }) : new File([chosen], renamed(chosen.name, type!.extension), { type: type!.mime })
      const thumb = await orNothing(thumbOf(drawable))
      return {
        file, originalName: chosen.name, kind: "image", mimeType: file.type, sizeBytes: file.size, videoCodec: null,
        shrunkFrom: light && light.size < chosen.size ? chosen.size : null, thumb, preview: previewOf(thumb),
      }
    } finally {
      picture.close()
    }
  }

  if (chosen.size > MATERIAL_MAX_BYTES) return { refused: "too_big", sizeBytes: chosen.size }
  let bytes: ArrayBuffer
  try {
    bytes = await chosen.arrayBuffer()
  } catch {
    return { refused: "unreadable" }
  }
  const videoCodec = type.kind === "video" ? videoCodecOf(new Uint8Array(bytes)) : null
  const thumb = type.kind === "video" ? await orNothing(videoFrame(chosen)) : type.extension === "pdf" ? await orNothing(pdfCover(bytes)) : null
  return {
    file: new File([chosen], renamed(chosen.name, type.extension), { type: type.mime }),
    originalName: chosen.name, kind: type.kind, mimeType: type.mime, sizeBytes: chosen.size, videoCodec, shrunkFrom: null, thumb, preview: previewOf(thumb),
  }
}

/**
 * A picture attached to one reply: over what WhatsApp takes, it is made lighter; otherwise it goes as it is, and so
 * does anything the browser cannot read.
 */
export async function lightPicture(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/u.test(file.type) || typeof createImageBitmap !== "function") return file
  let picture: ImageBitmap
  try {
    picture = await createImageBitmap(file)
  } catch {
    return file
  }
  try {
    if (file.size <= MATERIAL_IMAGE_MAX_BYTES && Math.max(picture.width, picture.height) <= MATERIAL_IMAGE_MAX_SIDE) return file
    const light = await lightened({ source: picture, width: picture.width, height: picture.height })
    return light ? new File([light], renamed(file.name, "jpg"), { type: "image/jpeg" }) : file
  } finally {
    picture.close()
  }
}

export function releasePrepared(prepared: PreparedMaterial | null | undefined): void {
  if (prepared?.preview && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(prepared.preview)
}

/** «plan_3_otaq-son.jpg» as «Plan 3 otaq son»: a first name for the customer to see, which the person changes. */
export function nameFromFile(fileName: string): string {
  const words = fileName.replace(/\.[^.]+$/u, "").replace(/[_-]+/gu, " ").replace(/\s+/gu, " ").trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : ""
}
