import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { CALLS_PER_MINUTE, mcpBaseUrl } from "@/lib/mcp/config"
import { admitAccessToken, noteCall } from "@/lib/mcp/connections"
import { askToSignIn, oauthError } from "@/lib/mcp/http"
import { answerMcp } from "@/lib/mcp/protocol"

export const dynamic = "force-dynamic"

const ORIGINS = ["https://claude.ai", "https://claude.com", "https://chatgpt.com"]

/** «MCP Connect»: the address a client's Claude or ChatGPT reads the CRM at (src/lib/mcp). No cookie is looked at. */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin")
  if (origin && origin !== mcpBaseUrl() && !ORIGINS.includes(origin)) return oauthError("invalid_origin", 403)

  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return askToSignIn(false)
  const admitted = await admitAccessToken(token)
  if (!admitted.ok) {
    return admitted.reason === "gone" ? askToSignIn(true)
      : oauthError("access_denied", 403, "MCP Connect is not available to this person right now. The company's CRM administrator can tell why.")
  }
  if (!checkRateLimit(`mcp-connection:${admitted.connectionId}`, CALLS_PER_MINUTE)) {
    const slow = oauthError("too_many_requests", 429)
    slow.headers.set("Retry-After", "60")
    return slow
  }

  const body = await readJsonRequestWithinLimit(req, 64 * 1024)
  if (!body.ok) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: body.reason === "too_large" ? 413 : 400 })
  const reply = await answerMcp(body.value, req.headers, admitted.person)
  if (reply.called) await noteCall(admitted.person, admitted.connectionId, reply.called.tool, reply.called.entity, reply.called.ok)
  const headers = { "Cache-Control": "no-store" }
  return reply.body === null ? new NextResponse(null, { status: reply.status, headers }) : NextResponse.json(reply.body, { status: reply.status, headers })
}

/** There is no stream to listen to and no session to end. */
const notHere = () => new NextResponse(null, { status: 405, headers: { Allow: "POST" } })
export const GET = notHere
export const DELETE = notHere
