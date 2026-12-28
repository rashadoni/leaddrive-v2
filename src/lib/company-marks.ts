/**
 * The company's stamp and signatures — «Настройки → Счета», block «Подпись и печать» (owner 2026-12-02, mock
 * «Печать и подпись на письмах клиенту», «Давай»).
 *
 * A stamp is what makes a letter or an invoice the company's own, so it is kept like a customer file: sealed with
 * the organization's key in a private upload directory (`company-marks/<orgId>/<kind>-<random>.png`), never in the
 * organization's settings JSON and never at a public address. The settings keep only the stored name
 * (`companyStampFile`, …); the settings page sees the picture through `/api/v1/settings/invoice/marks/<kind>`,
 * which only those who may change settings can open; a PDF gets the bytes from `readCompanyMark`.
 *
 * The page sends a picture as a `data:` URL (it cuts the white background off in the browser), sends back the
 * address it was given to keep it, and an empty string to take it away — `applyMarkChange` reads those three.
 * A settings JSON from before this module may hold a `data:` URL under the old key; it is still read, and the
 * next save turns it into a file.
 *
 * The logo (owner 2026-12-28, docs/mockups/finance-settings) is kept the same way. Unlike a stamp it is no secret inside
 * the company: whoever sees invoices sees it (`/api/v1/invoices/logo`), and the customer by the link of the invoice. Until
 * then it could only be an address typed by hand; such an address is still shown on the screen, and no file fetches it.
 */
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"

export const COMPANY_MARKS = ["stamp", "signature", "actSignature", "logo"] as const
export type CompanyMark = (typeof COMPANY_MARKS)[number]

/** The key the settings page reads and sends — a picture's address, or "" when there is none. */
export const MARK_URL_FIELD: Record<CompanyMark, string> = {
  stamp: "companyStampUrl",
  signature: "signerSignatureUrl",
  actSignature: "actSignerSignatureUrl",
  logo: "companyLogoUrl",
}
/** The key in `settings.invoice` that names the stored file. Only the server writes it. */
export const MARK_FILE_FIELD: Record<CompanyMark, string> = {
  stamp: "companyStampFile",
  signature: "signerSignatureFile",
  actSignature: "actSignerSignatureFile",
  logo: "companyLogoFile",
}

/** A stamp or a signature, as the page sends it after cutting the background: a PNG well under this. */
export const MARK_MAX_BYTES = 2 * 1024 * 1024
export const MARK_ROUTE = "/api/v1/settings/invoice/marks"
export const LOGO_ROUTE = "/api/v1/invoices/logo"

export type MarkImage = { bytes: Buffer; type: "png" | "jpeg" }
export type MarkProblem = "MARK_INVALID" | "MARK_TOO_LARGE"

function imageType(bytes: Buffer): MarkImage["type"] | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png"
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg"
  return null
}

/** A `data:image/png|jpeg;base64,…` URL as a picture — by its bytes, not by what it says it is. */
export function markImageFromDataUrl(value: string): MarkImage | MarkProblem {
  const match = /^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(value.trim())
  if (!match) return "MARK_INVALID"
  if (match[1].length > Math.ceil((MARK_MAX_BYTES * 4) / 3) + 4) return "MARK_TOO_LARGE"
  const bytes = Buffer.from(match[1], "base64")
  if (bytes.length > MARK_MAX_BYTES) return "MARK_TOO_LARGE"
  const type = imageType(bytes)
  return type ? { bytes, type } : "MARK_INVALID"
}

export function markDataUrl(image: MarkImage): string {
  return `data:image/${image.type};base64,${image.bytes.toString("base64")}`
}

/** The address the settings page shows a stored picture at; `v` changes with the file, so a browser never shows the old one. */
export function markUrl(kind: CompanyMark, fileName: string): string {
  return `${kind === "logo" ? LOGO_ROUTE : `${MARK_ROUTE}/${kind}`}?v=${createHash("sha256").update(fileName).digest("hex").slice(0, 10)}`
}

/** An address typed by hand before the logo became a file: a browser may open it, the server never does. */
const typedAddress = (value: unknown): value is string => typeof value === "string" && /^(https:\/\/|\/(?!\/))/.test(value.trim())

function marksDirectory(): string {
  return runtimePrivateUploadDirectory("company-marks")
}

/** `<orgId>/<kind>-<hex>.<ext>` of this organization, and only that shape — a settings value is never a path. */
function storedName(orgId: string, kind: CompanyMark, value: unknown): string | null {
  if (typeof value !== "string" || !isSafeOrganizationPathSegment(orgId)) return null
  const match = /^([^/]+)\/([A-Za-z]+)-[0-9a-f]{16}\.(png|jpg)$/.exec(value)
  return match && match[1] === orgId && match[2] === kind ? value : null
}

function storedPath(fileName: string): string {
  return path.join(marksDirectory(), ...fileName.split("/"))
}

/** Seals the picture with the organization's key and writes it; the stored name goes into the settings. */
export async function writeCompanyMark(orgId: string, kind: CompanyMark, image: MarkImage): Promise<string> {
  if (!isSafeOrganizationPathSegment(orgId)) throw new Error("unsafe organization id")
  const fileName = `${orgId}/${kind}-${randomBytes(8).toString("hex")}.${image.type === "png" ? "png" : "jpg"}`
  await mkdir(path.join(marksDirectory(), orgId), { recursive: true })
  await writeFile(storedPath(fileName), sealTenantFile(orgId, image.bytes), { mode: 0o600 })
  return fileName
}

export async function removeCompanyMark(orgId: string, kind: CompanyMark, fileName: unknown): Promise<void> {
  const name = storedName(orgId, kind, fileName)
  if (name) await unlink(storedPath(name)).catch(() => {})
}

/** The picture a PDF puts on — the stored file, else a `data:` URL an older save left in the settings; null when there is none. */
export async function readCompanyMark(orgId: string, invoiceSettings: Record<string, unknown>, kind: CompanyMark): Promise<MarkImage | null> {
  const name = storedName(orgId, kind, invoiceSettings[MARK_FILE_FIELD[kind]])
  if (name) {
    try {
      const bytes = await openTenantFileBytes(orgId, await readFile(storedPath(name)))
      const type = imageType(bytes)
      return type ? { bytes, type } : null
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
      throw error
    }
  }
  const legacy = invoiceSettings[MARK_URL_FIELD[kind]]
  if (typeof legacy === "string" && legacy.startsWith("data:")) {
    const image = markImageFromDataUrl(legacy)
    return typeof image === "string" ? null : image
  }
  return null
}

/** What the settings page is given for a picture: its address, the old `data:` URL as it was, or "". */
export function markUrlForPage(orgId: string, invoiceSettings: Record<string, unknown>, kind: CompanyMark): string {
  const name = storedName(orgId, kind, invoiceSettings[MARK_FILE_FIELD[kind]])
  if (name) return markUrl(kind, name)
  const legacy = invoiceSettings[MARK_URL_FIELD[kind]]
  if (kind === "logo" && typedAddress(legacy)) return legacy.trim()
  return typeof legacy === "string" && legacy.startsWith("data:image/") ? legacy : ""
}

export type MarkChange =
  | { kind: CompanyMark; action: "keep" }
  | { kind: CompanyMark; action: "remove" }
  | { kind: CompanyMark; action: "replace"; image: MarkImage }

/**
 * What the page asked for one picture: nothing sent or its own address back — keep; "" — take it away; a
 * `data:` URL — a new picture. Anything else is refused, so a typo never empties a stamp.
 */
export function markChangeOf(kind: CompanyMark, value: unknown): MarkChange | MarkProblem {
  if (value === undefined || value === null) return { kind, action: "keep" }
  if (typeof value !== "string") return "MARK_INVALID"
  if (value === "") return { kind, action: "remove" }
  if (value.startsWith(`${MARK_ROUTE}/${kind}?`) || value === `${MARK_ROUTE}/${kind}`) return { kind, action: "keep" }
  if (kind === "logo" && typedAddress(value)) return { kind, action: "keep" }
  if (value.startsWith("data:")) {
    const image = markImageFromDataUrl(value)
    return typeof image === "string" ? image : { kind, action: "replace", image }
  }
  return "MARK_INVALID"
}

/**
 * `settings.invoice` for a paper the customer keeps, with the pictures themselves — a file cannot point at an address that
 * needs a session. `signed` — the signature and the stamp stand on it; without it only the logo does.
 */
export async function invoiceSettingsWithPictures(orgId: string, invoiceSettings: Record<string, unknown>, signed: boolean): Promise<Record<string, unknown>> {
  const picture = async (kind: CompanyMark) => {
    const image = await readCompanyMark(orgId, invoiceSettings, kind).catch((error: unknown) => {
      console.error(`[company-marks] ${kind} unreadable`, error instanceof Error ? error.name : typeof error)
      return null
    })
    return image ? markDataUrl(image) : ""
  }
  const [logo, stamp, signature] = await Promise.all([picture("logo"), signed ? picture("stamp") : "", signed ? picture("signature") : ""])
  return { ...invoiceSettings, companyLogoUrl: logo || (typedAddress(invoiceSettings.companyLogoUrl) ? invoiceSettings.companyLogoUrl : ""), companyStampUrl: stamp, signerSignatureUrl: signature }
}
