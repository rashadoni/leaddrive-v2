import { jsPDF } from "jspdf"
import sharp from "sharp"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { RACK, packsDeep, rackLayout, versionSizes, type VersionShelf } from "@/lib/mtm/planogram/shelf"
import { planogramWords, shelfName, type PlanogramLocale } from "@/lib/mtm/planogram/words"

/**
 * The published planogram as the file today's field app opens on a visit: the
 * shelf with its packs, then what stands where. Drawn on the server from the
 * version itself, so the phone and the office look at the same shelf.
 */

const PICTURE_WIDTH_PX = 1500
const MAX_PICTURE_HEIGHT_PX = 2400

/** The shelf as a picture: in the PDF, and on the phone with a visit. */
export async function rackPicture(shelves: readonly VersionShelf[], widthMm: number, images: ReadonlyMap<string, Buffer>) {
  const layout = rackLayout(shelves, widthMm, versionSizes(shelves))
  const scale = Math.min(PICTURE_WIDTH_PX / layout.width, MAX_PICTURE_HEIGHT_PX / layout.height)
  const px = (mm: number) => Math.round(mm * scale)
  const U = RACK.uprightMm
  const boxes: string[] = []
  const packs: { input: Buffer; left: number; top: number }[] = []
  const ready = new Map<string, { data: Buffer; width: number; height: number }>()
  for (const row of layout.rows) {
    for (const { x, place } of row.places) {
      const item = place as VersionShelf["items"][number]
      const source = item.imageId ? images.get(item.imageId) : undefined
      if (source && !ready.has(item.productId)) {
        const { data, info } = await sharp(source)
          .resize({ width: Math.max(1, px(item.widthMm - 1)), height: Math.max(1, px(item.heightMm)), fit: "inside" })
          .png().toBuffer({ resolveWithObject: true })
        ready.set(item.productId, { data, width: info.width, height: info.height })
      }
      const pack = ready.get(item.productId)
      for (let n = 0; n < item.facings; n += 1) {
        const left = x + n * item.widthMm
        if (pack) {
          packs.push({ input: pack.data, left: px(left) + Math.max(0, Math.round((px(item.widthMm) - pack.width) / 2)), top: px(row.floor) - pack.height })
        } else {
          boxes.push(`<rect x="${left + 1}" y="${row.floor - item.heightMm}" width="${item.widthMm - 2}" height="${item.heightMm}" rx="2" fill="#f7f8fa" stroke="#8d98a8" stroke-width="1"/>`)
        }
      }
    }
  }
  const rows = layout.rows.map((row) => `<rect x="${U - 2}" y="${row.floor}" width="${widthMm + 4}" height="${RACK.boardMm}" fill="#fcfdfe"/>
<rect x="${U - 2}" y="${row.floor + RACK.boardMm - 2.5}" width="${widthMm + 4}" height="2.5" fill="#aeb8c5"/>`).join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px(layout.width)}" height="${px(layout.height)}" viewBox="0 0 ${layout.width} ${layout.height}">
<rect width="100%" height="100%" fill="#e6eaef"/>${rows}${boxes.join("")}
<rect width="${U}" height="${layout.height}" fill="#d3dae3"/><rect x="${layout.width - U}" width="${U}" height="${layout.height}" fill="#d3dae3"/>
<rect width="${layout.width}" height="8" fill="#f7f9fb"/></svg>`
  const picture = await sharp(Buffer.from(svg)).composite(packs).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer()
  return { picture, layout }
}

export async function planogramPdf(input: {
  name: string
  number: number
  widthMm: number
  depthMm: number | null
  shelves: readonly VersionShelf[]
  images: ReadonlyMap<string, Buffer>
  publishedOn: string
  locale: PlanogramLocale
}): Promise<Buffer> {
  const words = planogramWords(input.locale)
  const { picture, layout } = await rackPicture(input.shelves, input.widthMm, input.images)
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true })
  registerUnicodeFont(doc)
  const page = { left: 12, width: 186, bottom: 285 }
  let y = 18
  doc.setFont(PDF_FONT, "bold").setFontSize(17).setTextColor(26, 35, 50)
  const title = doc.splitTextToSize(input.name, page.width) as string[]
  doc.text(title, page.left, y)
  y += title.length * 7
  doc.setFont(PDF_FONT, "normal").setFontSize(10.5).setTextColor(86, 98, 115)
  doc.text(words.pdfSubtitle(input.number, input.publishedOn), page.left, y)
  y += 6

  const scale = Math.min(page.width / layout.width, 205 / layout.height)
  const left = page.left + (page.width - layout.width * scale) / 2
  doc.addImage(picture, "JPEG", left, y, layout.width * scale, layout.height * scale)
  for (const row of layout.rows) {
    for (const { x, width, place } of row.places) {
      const item = place as VersionShelf["items"][number]
      const middle = left + (x + width / 2) * scale
      if (!item.imageId) {
        doc.setFont(PDF_FONT, "normal").setFontSize(6).setTextColor(60, 72, 88)
        const lines = (doc.splitTextToSize(item.name, Math.max(8, width * scale - 2)) as string[]).slice(0, 3)
        doc.text(lines, middle, y + (row.floor - item.heightMm / 2) * scale, { align: "center" })
      }
      if (item.facings > 1) {
        doc.setFont(PDF_FONT, "bold").setFontSize(Math.max(6, Math.min(10, 13 * scale * 2.6))).setTextColor(60, 72, 88)
        doc.text(`× ${item.facings}`, middle, y + (row.floor + 13) * scale, { align: "center" })
      }
    }
  }
  y += layout.height * scale + 9

  for (const [index, shelf] of input.shelves.entries()) {
    if (!shelf.items.length) continue
    if (y > page.bottom - 14) { doc.addPage(); y = 18 }
    doc.setFont(PDF_FONT, "bold").setFontSize(11.5).setTextColor(26, 35, 50).text(shelfName(input.locale, index + 1), page.left, y)
    y += 6
    for (const item of shelf.items) {
      const deep = packsDeep(item, input.depthMm)
      const lines = doc.setFont(PDF_FONT, "normal").setFontSize(10.5).splitTextToSize(item.name, page.width - 66) as string[]
      if (y + lines.length * 5 > page.bottom) { doc.addPage(); y = 18 }
      doc.setTextColor(26, 35, 50).text(lines, page.left, y)
      doc.setTextColor(86, 98, 115).text(deep ? `${words.facings(item.facings)}, ${words.packs(deep * item.facings)}` : words.facings(item.facings), page.left + page.width, y, { align: "right" })
      y += lines.length * 5 + 1
    }
    y += 4
  }
  return Buffer.from(doc.output("arraybuffer"))
}
