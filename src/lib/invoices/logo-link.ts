/**
 * The company's logo where nobody is signed in: in a letter with an invoice and on the page the customer opens. The link
 * is a signature of the organization and gives this one picture and nothing else; it always shows the logo of today, so a
 * letter of last month does not keep a logo the company has changed.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { markUrlForPage, LOGO_ROUTE } from "@/lib/company-marks"

const CONTEXT = "invoice-logo:v1"
const secret = () => {
  const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}
const mac = (orgId: string, key: string) => createHmac("sha256", key).update(`${CONTEXT}\n${orgId}`).digest().subarray(0, 16).toString("base64url")

/** The path of the logo for a customer; "" when the company has none (or only an address typed by hand). */
export function publicLogoPath(orgId: string, invoiceSettings: Record<string, unknown>): string {
  const key = secret()
  if (!key || !markUrlForPage(orgId, invoiceSettings, "logo").startsWith(LOGO_ROUTE)) return ""
  return `/api/v1/public/invoice-logo/${orgId}.${mac(orgId, key)}`
}

/** The organization a link belongs to, or null. */
export function organizationOfLogo(token: string): string | null {
  const key = secret()
  const match = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{22})$/.exec(token)
  if (!key || !match) return null
  const own = Buffer.from(mac(match[1], key))
  const given = Buffer.from(match[2])
  return own.length === given.length && timingSafeEqual(own, given) ? match[1] : null
}
