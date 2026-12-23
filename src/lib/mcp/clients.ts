import { createHash } from "node:crypto"
import { openSigned, signed } from "./tokens"

/**
 * Which programs may ask for a connection. Registration (RFC 7591) is open to the internet by its nature, so it
 * stores nothing: the `client_id` itself carries the return addresses, signed by us. And a program cannot choose
 * what it is called: the consent page names it by where its sign-in returns to, and only the assistants' own
 * addresses and this computer are accepted.
 */
export type McpApp = "claude" | "chatgpt" | "local"

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

export function appOfRedirect(raw: unknown): McpApp | null {
  if (typeof raw !== "string" || raw.length > 300) return null
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if (url.username || url.password || url.hash || url.search) return null
  if (LOOPBACK.has(url.hostname)) return url.protocol === "http:" ? "local" : null
  if (url.protocol !== "https:" || url.port) return null
  if ((url.hostname === "claude.ai" || url.hostname === "claude.com") && url.pathname === "/api/mcp/auth_callback") return "claude"
  if (url.hostname === "chatgpt.com"
    && (url.pathname === "/connector_platform_oauth_redirect" || /^\/connector\/oauth\/[A-Za-z0-9_-]{1,100}$/.test(url.pathname))) return "chatgpt"
  return null
}

export function registerClient(redirectUris: unknown): { clientId: string; redirectUris: string[] } | null {
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 5) return null
  if (!redirectUris.every((uri) => appOfRedirect(uri))) return null
  const uris = redirectUris as string[]
  return { clientId: signed("client", Buffer.from(JSON.stringify(uris)).toString("base64url")), redirectUris: uris }
}

/** The program and the address it returns to, or null when either is not one we signed. */
export function clientForRedirect(clientId: unknown, redirectUri: unknown): { app: McpApp; redirectUri: string; ref: string } | null {
  const app = appOfRedirect(redirectUri)
  const body = openSigned("client", clientId)
  if (!app || !body || typeof redirectUri !== "string") return null
  let uris: unknown
  try { uris = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) } catch { return null }
  if (!Array.isArray(uris) || !uris.some((uri) => uri === redirectUri || (app === "local" && sameLoopback(uri, redirectUri)))) return null
  return { app, redirectUri, ref: clientRef(clientId as string) }
}

export const clientRef = (clientId: string) => createHash("sha256").update(clientId).digest("base64url")

/** RFC 8252: a program on this computer listens on whatever port is free that minute. */
function sameLoopback(registered: unknown, presented: string): boolean {
  if (typeof registered !== "string" || appOfRedirect(registered) !== "local") return false
  const a = new URL(registered)
  const b = new URL(presented)
  return a.hostname === b.hostname && a.pathname === b.pathname
}
