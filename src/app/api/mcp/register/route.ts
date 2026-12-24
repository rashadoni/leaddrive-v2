import { NextRequest } from "next/server"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { registerClient } from "@/lib/mcp/clients"
import { oauthError, oauthJson } from "@/lib/mcp/http"

export const dynamic = "force-dynamic"

/** RFC 7591. Stores nothing: the identifier carries what was registered (src/lib/mcp/clients). */
export async function POST(req: NextRequest) {
  const body = await readJsonRequestWithinLimit(req, 16 * 1024)
  const asked = body.ok && body.value && typeof body.value === "object" ? body.value as Record<string, unknown> : null
  if (!asked) return oauthError("invalid_client_metadata")
  const client = registerClient(asked.redirect_uris)
  if (!client) return oauthError("invalid_redirect_uri", 400, "Only Claude, ChatGPT and programs on the person's own computer can be connected.")
  return oauthJson({
    client_id: client.clientId, client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: client.redirectUris,
    token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    ...(typeof asked.client_name === "string" ? { client_name: asked.client_name.slice(0, 100) } : {}),
  }, 201)
}
