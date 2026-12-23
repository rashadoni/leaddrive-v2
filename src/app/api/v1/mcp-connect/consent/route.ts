import { NextResponse } from "next/server"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { mcpBaseUrl } from "@/lib/mcp/config"
import { approveConnection } from "@/lib/mcp/connections"
import { readConsentRequest, returnAddress } from "@/lib/mcp/consent"
import { readMcpPerson } from "@/lib/mcp/person"

/** «Allow» or «Refuse» on the consent page (/mcp/authorize). Answers where to send the person back to. */
export const POST = withRlsSessionAuth(async (req, auth) => {
  // Pressed on our own page, not posted from somebody else's: a missing header is a refusal too.
  if (req.headers.get("origin") !== mcpBaseUrl()) return NextResponse.json({ code: "WRONG_PAGE" }, { status: 403 })
  const body = await readJsonRequestWithinLimit(req, 16 * 1024)
  const sent = body.ok && body.value && typeof body.value === "object" ? body.value as { request?: unknown; allow?: unknown; write?: unknown } : {}
  const fields = sent.request && typeof sent.request === "object" ? sent.request as Record<string, unknown> : {}
  const request = readConsentRequest((name) => fields[name])
  if (!request) return NextResponse.json({ code: "BAD_REQUEST" }, { status: 400 })
  if (sent.allow !== true) return NextResponse.json({ data: { redirect: returnAddress(request, { error: "access_denied" }) } })

  const read = await readMcpPerson(auth.orgId, auth.userId)
  if (!read.ok) return NextResponse.json({ code: read.reason }, { status: 403 })
  const code = await approveConnection(read.person, request.client, request.codeChallenge, sent.write === true)
  return NextResponse.json({ data: { redirect: returnAddress(request, { code }) } })
})
