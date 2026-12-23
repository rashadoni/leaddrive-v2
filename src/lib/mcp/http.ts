import { NextResponse } from "next/server"
import { mcpBaseUrl, mcpResource, MCP_PATH, MCP_SCOPE, MCP_WRITE_SCOPE } from "./config"

const HEADERS = { "Cache-Control": "no-store", Pragma: "no-cache" }

export const oauthJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: HEADERS })
export const oauthError = (error: string, status = 400, description?: string) =>
  oauthJson({ error, ...(description ? { error_description: description } : {}) }, status)

/** RFC 9728: where a program that was refused learns whom to ask for access. */
export function askToSignIn(known: boolean): NextResponse {
  const response = oauthError(known ? "invalid_token" : "unauthorized", 401)
  response.headers.set("WWW-Authenticate",
    `Bearer resource_metadata="${mcpBaseUrl()}/.well-known/oauth-protected-resource${MCP_PATH}", scope="${MCP_SCOPE}"${known ? ', error="invalid_token"' : ""}`)
  return response
}

export const protectedResource = () => NextResponse.json({
  resource: mcpResource(), resource_name: "LeadDrive CRM", authorization_servers: [mcpBaseUrl()],
  scopes_supported: [MCP_SCOPE, MCP_WRITE_SCOPE], bearer_methods_supported: ["header"],
})

export const authorizationServer = () => {
  const base = mcpBaseUrl()
  return NextResponse.json({
    issuer: base,
    authorization_endpoint: `${base}/mcp/authorize`,
    token_endpoint: `${base}${MCP_PATH}/token`,
    registration_endpoint: `${base}${MCP_PATH}/register`,
    revocation_endpoint: `${base}${MCP_PATH}/revoke`,
    scopes_supported: [MCP_SCOPE, MCP_WRITE_SCOPE, "offline_access"],
    response_types_supported: ["code"], response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
  })
}
