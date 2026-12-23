import { NextRequest } from "next/server"
import { readUrlEncodedRequestWithinLimit } from "@/lib/request-body-limit"
import { clientRef } from "@/lib/mcp/clients"
import { MCP_SCOPE } from "@/lib/mcp/config"
import { exchangeCode, refreshConnection } from "@/lib/mcp/connections"
import { isOurResource } from "@/lib/mcp/consent"
import { oauthError, oauthJson } from "@/lib/mcp/http"
import { openSigned } from "@/lib/mcp/tokens"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest) {
  const body = await readUrlEncodedRequestWithinLimit(req, 16 * 1024)
  if (!body.ok) return oauthError("invalid_request")
  const get = (name: string) => body.value.get(name)
  const clientId = get("client_id")
  if (!openSigned("client", clientId)) return oauthError("invalid_client", 401)
  const resource = get("resource")
  if (resource !== null && !isOurResource(resource)) return oauthError("invalid_target")

  const client = clientRef(clientId as string)
  const grant = get("grant_type")
  const tokens = grant === "authorization_code"
    ? await exchangeCode({ code: get("code"), clientRef: client, redirectUri: get("redirect_uri"), verifier: get("code_verifier") }, MCP_SCOPE)
    : grant === "refresh_token" ? await refreshConnection({ token: get("refresh_token"), clientRef: client }, MCP_SCOPE) : undefined
  if (tokens === undefined) return oauthError("unsupported_grant_type")
  if (tokens === "later") return oauthError("temporarily_unavailable", 503)
  return tokens ? oauthJson(tokens) : oauthError("invalid_grant")
}
