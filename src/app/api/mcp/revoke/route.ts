import { NextRequest } from "next/server"
import { readUrlEncodedRequestWithinLimit } from "@/lib/request-body-limit"
import { endByToken } from "@/lib/mcp/connections"
import { oauthError, oauthJson } from "@/lib/mcp/http"

export const dynamic = "force-dynamic"

/** RFC 7009: a token that is already nothing is answered the same as one just ended. */
export async function POST(req: NextRequest) {
  const body = await readUrlEncodedRequestWithinLimit(req, 16 * 1024)
  if (!body.ok) return oauthError("invalid_request")
  await endByToken(body.value.get("token"))
  return oauthJson({})
}
