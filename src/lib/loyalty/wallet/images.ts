/**
 * The company's mark on the wallet card: its two letters on its colour.
 *
 * Drawn here rather than taken from `Organization.logo`, which is any address
 * a person typed: the server would have to fetch it, and Apple and Google
 * would show whatever answered. A mark from the name is always there and
 * always ours.
 */
import sharp from "sharp"
import { companyInitials } from "./card-face"

const escapeXml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!)

function hexRgb(color: string): { r: number; g: number; b: number } {
  const value = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#0F766E"
  return { r: parseInt(value.slice(1, 3), 16), g: parseInt(value.slice(3, 5), 16), b: parseInt(value.slice(5, 7), 16) }
}

/** A square mark `size` pixels wide; rounded when `round`. Without fonts on the host — a plain square. */
export async function markPng(company: string, color: string, size: number, round = false): Promise<Buffer> {
  const letters = escapeXml(companyInitials(company))
  const radius = round ? size / 2 : Math.round(size * 0.22)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="${escapeXml(color)}"/>
<text x="50%" y="50%" dy="0.36em" text-anchor="middle" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-weight="700" font-size="${Math.round(size * 0.42)}" fill="#FFFFFF">${letters}</text>
</svg>`
  try {
    return await sharp(Buffer.from(svg)).png().toBuffer()
  } catch {
    return sharp({ create: { width: size, height: size, channels: 4, background: { ...hexRgb(color), alpha: 1 } } }).png().toBuffer()
  }
}

/** Apple's images for a store card: the icon in three scales, the logo in two. */
export async function applePassImages(company: string, color: string): Promise<Record<string, Buffer>> {
  const [icon, icon2, icon3, logo, logo2] = await Promise.all([
    markPng(company, color, 29),
    markPng(company, color, 58),
    markPng(company, color, 87),
    markPng(company, color, 50),
    markPng(company, color, 100),
  ])
  return { "icon.png": icon, "icon@2x.png": icon2, "icon@3x.png": icon3, "logo.png": logo, "logo@2x.png": logo2 }
}
