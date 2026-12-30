/**
 * Under whose name the program stands: LeadDrive or StaffDrive (owner, 2026-12-27, mock docs/mockups/staffdrive-name —
 * «Давай, строй»). The program, the database and the people are one; the ADDRESS decides the name:
 *
 *  - `<company>.staffdrive.app` (and `app.staffdrive.app`) — StaffDrive;
 *  - `<company>.leaddrive.app` and `<company>.leaddrivecrm.org` — LeadDrive (the first is the name people are told
 *    since 2026-12-29, the second is where everything registered with Meta and Google lives, and keeps working), except for a company that is StaffDrive's own client
 *    (lib/product-line.ts): it has nothing else, so it reads StaffDrive wherever it opens the program.
 *
 * Safe in the proxy and in the browser: no database, no Node.
 */
export type Brand = "leaddrive" | "staffdrive"

export const BRAND_NAME: Record<Brand, string> = { leaddrive: "LeadDrive CRM", staffdrive: "StaffDrive" }

/** The addresses' domain. The bare domain and `www` are the selling site, a Cloudflare Worker, and never get here. */
export const STAFFDRIVE_DOMAIN = "staffdrive.app"

/** LeadDrive's own short name. The bare domain and `www` are its selling site, a Worker too. */
export const LEADDRIVE_APP_DOMAIN = "leaddrive.app"

const BASE_DOMAIN = () => (process.env.NEXT_PUBLIC_BASE_DOMAIN || "leaddrivecrm.org").replace(/^\./, "")

/** A host as the header or `location` gives it: lower case, no port. */
function bareHost(host: string | null | undefined): string {
  return (host ?? "").trim().toLowerCase().replace(/:\d+$/, "")
}

/** Whether the program was opened at a StaffDrive address. */
export function isStaffDriveHost(host: string | null | undefined): boolean {
  return bareHost(host).endsWith(`.${STAFFDRIVE_DOMAIN}`)
}

/**
 * The domain of an address the program answers at besides its configured one, or null. A session, a redirect and a
 * link of such an address stay on it.
 */
export function ownDomainOfHost(host: string | null | undefined): string | null {
  const bare = bareHost(host)
  return [STAFFDRIVE_DOMAIN, LEADDRIVE_APP_DOMAIN].find((domain) => bare.endsWith(`.${domain}`)) ?? null
}

export function brandOfHost(host: string | null | undefined): Brand {
  return isStaffDriveHost(host) ? "staffdrive" : "leaddrive"
}

/**
 * The company's own address, as its administrator is told it: leaddrive.app since 2026-12-30, open to every company.
 * An installation with a domain of its own keeps that one. `<company>.leaddrivecrm.org` keeps answering.
 */
export function companyAddress(slug: string, brand: Brand): string {
  const base = BASE_DOMAIN()
  return `https://${slug}.${brand === "staffdrive" ? STAFFDRIVE_DOMAIN : base === "leaddrivecrm.org" ? LEADDRIVE_APP_DOMAIN : base}`
}

/**
 * The session cookie names the domain it lives on (`COOKIE_DOMAIN=.leaddrivecrm.org`, lib/auth.ts), and a browser
 * throws away a cookie that names somebody else's domain — on a StaffDrive address nobody could sign in. Auth.js
 * takes one domain for the whole server, so the answer is corrected on its way out: at a StaffDrive address the same
 * cookie names `.staffdrive.app`, at a leaddrive.app one `.leaddrive.app`. Every other cookie and every other address is left exactly as it was.
 */
export function withSessionCookieOfHost<T extends Response>(response: T, host: string | null | undefined): T {
  const configured = process.env.COOKIE_DOMAIN
  const own = ownDomainOfHost(host)
  if (!configured || !own) return response
  const cookies = response.headers.getSetCookie?.() ?? []
  if (!cookies.length) return response
  const foreign = configured.replace(/^\./, "").toLowerCase()
  const domainOf = (part: string) => part.trim().match(/^domain=\.?(.+)$/i)?.[1].toLowerCase()
  const corrected = cookies.map((cookie) => cookie.split(";")
    .map((part) => (domainOf(part) === foreign ? ` Domain=.${own}` : part)).join(";"))
  if (corrected.every((cookie, index) => cookie === cookies[index])) return response
  response.headers.delete("set-cookie")
  for (const cookie of corrected) response.headers.append("set-cookie", cookie)
  return response
}
