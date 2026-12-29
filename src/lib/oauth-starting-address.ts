import { NextResponse } from "next/server"
import { ownDomainOfHost } from "@/lib/brand"

/**
 * Connecting an account from the program's second addresses (lib/brand.ts).
 *
 * Meta, Google, TikTok and X send the person back to one registered address, on leaddrivecrm.org. Somebody who works
 * at `<company>.leaddrive.app` has no session there, and the callbacks rightly refuse a stranger. So the start writes
 * its own host into the state, and the proxy hands the answer over to that host: the session and the flow's cookie
 * are there, and that is where the person expects to end up. It has to be the proxy, before the sign-in is looked at:
 * without a session it would send the person to the sign-in page and the callback would never be asked.
 *
 * The host is read before the state's signature is checked. It decides only which of OUR OWN addresses answers, and
 * the callback there checks the signature, the session and the company as it always did.
 */

function hostOf(req: Request): string {
  return (req.headers?.get("host") ?? "").trim().toLowerCase().replace(/:\d+$/, "")
}

/** Every address an account connection comes back to. */
const CALLBACK = /^\/api\/v1\/(?:social\/oauth\/[a-z-]+|integrations\/(?:google|outlook)-calendar)\/callback$/

/** What the start adds to the state: nothing at the registered address, so the state there stays as it was. */
export function startingHost(req: Request): { home?: string } {
  const host = hostOf(req)
  return ownDomainOfHost(host) ? { home: host } : {}
}

/** The answer's way home, or null when it is already there. */
export function handOverToStartingAddress(req: Request): NextResponse | null {
  const { pathname, search, searchParams } = new URL(req.url)
  if (!CALLBACK.test(pathname)) return null
  try {
    const text = Buffer.from((searchParams.get("state") ?? "").split(".")[0], "base64url").toString("utf8")
    const home = (JSON.parse(text.slice(0, text.lastIndexOf("}") + 1)) as { home?: unknown }).home
    if (typeof home !== "string" || !/^[a-z0-9.-]+$/.test(home) || !ownDomainOfHost(home) || home === hostOf(req)) return null
    const response = NextResponse.redirect(`https://${home}${pathname}${search}`)
    response.headers.set("Cache-Control", "no-store")
    response.headers.set("Referrer-Policy", "no-referrer")
    return response
  } catch {
    return null
  }
}

/** Where to show the outcome: the second address it was started from, or the program's own. */
export function programOrigin(req: Request): string {
  const host = hostOf(req)
  return ownDomainOfHost(host) ? `https://${host}` : process.env.NEXTAUTH_URL || "https://app.leaddrivecrm.org"
}
