import { createHash } from "node:crypto"
import sharp from "sharp"

/**
 * A pack's picture made ready to stand on a shelf: turned upright, the plain
 * background taken away, cropped to the pack and shrunk. No service and no AI —
 * only a background that touches the picture's edges and is one even colour goes.
 */

const MAX_INPUT_PIXELS = 64_000_000
const WORK_SIZE = 900
const OUTPUT_SIZE = 480
/** How far a pixel may be from the background's colour, per channel on average. */
const TOLERANCE = 20
export const MAX_PACK_IMAGE_BYTES = 12 * 1024 * 1024

export type PackImage = { data: Buffer; sha256: string; widthPx: number; heightPx: number }

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

/** Makes the even background transparent in place; false when there is none to take away. */
export function clearBackground(pixels: Uint8Array, width: number, height: number): boolean {
  const border: number[] = []
  for (let x = 0; x < width; x += 1) border.push(x, (height - 1) * width + x)
  for (let y = 1; y < height - 1; y += 1) border.push(y * width, y * width + width - 1)
  // Already cut out by whoever made the file.
  if (border.filter((index) => pixels[index * 4 + 3] < 128).length > border.length / 4) return false
  const background = [0, 1, 2].map((channel) => median(border.map((index) => pixels[index * 4 + channel])))
  const distance = (index: number) =>
    (Math.abs(pixels[index * 4] - background[0]) + Math.abs(pixels[index * 4 + 1] - background[1]) + Math.abs(pixels[index * 4 + 2] - background[2])) / 3
  const plain = border.filter((index) => distance(index) <= TOLERANCE)
  if (plain.length < border.length * 0.8) return false

  const cleared = new Uint8Array(width * height)
  const queue = plain
  for (const index of queue) cleared[index] = 1
  let count = queue.length
  while (queue.length) {
    const index = queue.pop()!
    const x = index % width
    for (const next of [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width]) {
      if (next < 0 || next >= cleared.length || cleared[next] || distance(next) > TOLERANCE) continue
      cleared[next] = 1
      count += 1
      queue.push(next)
    }
  }
  // All of it, or next to nothing: the pack is the background's colour — leave the photo as it is.
  if (count > cleared.length * 0.97 || count < cleared.length * 0.02) return false
  for (let index = 0; index < cleared.length; index += 1) {
    if (cleared[index]) {
      pixels[index * 4 + 3] = 0
      continue
    }
    const x = index % width
    const edge = (x > 0 && cleared[index - 1]) || (x < width - 1 && cleared[index + 1]) || cleared[index - width] || cleared[index + width]
    // The rim is a mix of pack and background: fade it by how close it still is.
    if (edge) pixels[index * 4 + 3] = Math.min(pixels[index * 4 + 3], Math.round(255 * Math.min(1, distance(index) / (TOLERANCE * 2.5))))
  }
  return true
}

function packBounds(pixels: Uint8Array, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] < 24) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      bottom = y
    }
  }
  return right < left ? null : { left, top, width: right - left + 1, height: bottom - top + 1 }
}

/** Null when the file is not a picture we can read (HEIC, PDF, a broken file). */
export async function preparePackImage(input: Buffer, options: { keepBackground?: boolean } = {}): Promise<PackImage | null> {
  if (input.byteLength < 1 || input.byteLength > MAX_PACK_IMAGE_BYTES) return null
  try {
    const { data, info } = await sharp(input, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS, animated: false })
      .rotate()
      .resize({ width: WORK_SIZE, height: WORK_SIZE, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    if (info.channels !== 4) return null
    if (!options.keepBackground) clearBackground(data, info.width, info.height)
    const bounds = packBounds(data, info.width, info.height)
    if (!bounds || bounds.width < 8 || bounds.height < 8) return null
    const output = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .extract(bounds)
      .resize({ width: OUTPUT_SIZE, height: OUTPUT_SIZE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, alphaQuality: 90 })
      .toBuffer({ resolveWithObject: true })
    return {
      data: output.data,
      sha256: createHash("sha256").update(output.data).digest("hex"),
      widthPx: output.info.width,
      heightPx: output.info.height,
    }
  } catch {
    return null
  }
}
