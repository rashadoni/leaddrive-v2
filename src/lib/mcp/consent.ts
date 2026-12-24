import { clientForRedirect, type McpApp } from "./clients"
import { mcpBaseUrl, mcpResource } from "./config"
import { isCodeChallenge } from "./tokens"

export type ConsentRequest = { client: { app: McpApp; redirectUri: string; ref: string }; codeChallenge: string; state: string | null }

/**
 * The address an assistant opened for its person. Anything not in order is refused on our own page and never sent back
 * to the address it names: that address is exactly what is in doubt.
 */
export function readConsentRequest(get: (name: string) => unknown): ConsentRequest | null {
  const client = clientForRedirect(get("client_id"), get("redirect_uri"))
  const codeChallenge = get("code_challenge")
  const state = get("state") ?? null
  const resource = get("resource") ?? null
  if (!client || get("response_type") !== "code" || get("code_challenge_method") !== "S256" || !isCodeChallenge(codeChallenge)) return null
  if (state !== null && (typeof state !== "string" || state.length > 1000)) return null
  if (resource !== null && !isOurResource(resource)) return null
  return { client, codeChallenge, state }
}

/** RFC 8707: a token for this CRM is asked for this CRM. */
export const isOurResource = (value: unknown) =>
  typeof value === "string" && [mcpResource(), mcpBaseUrl()].includes(value.replace(/\/$/, ""))

export function returnAddress(request: ConsentRequest, answer: { code: string } | { error: "access_denied" }): string {
  const url = new URL(request.client.redirectUri)
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value)
  if (request.state !== null) url.searchParams.set("state", request.state)
  url.searchParams.set("iss", mcpBaseUrl())
  return url.toString()
}
