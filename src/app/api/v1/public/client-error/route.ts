/**
 * POST /api/v1/public/client-error — sink for the error pages' beacon
 * (src/lib/telemetry/client-error.ts): a page that broke in somebody's browser
 * becomes one `{"evt":"client_error",…}` line in the web process's error log.
 *
 * Public like the page-speed and CSP sinks: the error page may be all that is
 * left of the app, and sendBeacon is not a request a session gate can rely on.
 * Who it was is read from the session cookie when there is one — never from the
 * body. Rate-limited per address in src/proxy.ts with its own bucket. Writes one
 * log line — no DB of its own — and never throws.
 */
import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { clientErrorLogLine, parseClientErrorBeacon } from "@/lib/telemetry/client-error"

export const runtime = "nodejs"

async function whoSent(): Promise<{ org?: string; user?: string }> {
  try {
    const session = await auth()
    const user = session?.user as { id?: string; organizationId?: string } | undefined
    return { org: user?.organizationId, user: user?.id }
  } catch {
    return {}
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    // Only the CRM's own pages report; a cross-site POST is dropped silently.
    const site = req.headers.get("sec-fetch-site")
    if (site && site !== "same-origin") return new NextResponse(null, { status: 204 })
    const beacon = parseClientErrorBeacon(await req.text())
    if (beacon) console.error(clientErrorLogLine(beacon, await whoSent()))
  } catch {
    // Telemetry sink — never throw.
  }
  return new NextResponse(null, { status: 204 })
}
