import { configuredSigningBaseUrl } from "@/lib/esign/signing-base-url"

/**
 * «MCP Connect» — a client's own Claude or ChatGPT reads the CRM as the person who connected it.
 *
 * Two switches stand in front of it, both off by default: LeadDrive opens the page for a company in the client's
 * card (`MCP_FEATURE`, like any page with a switch of its own), and the company's administrator turns it on
 * (`organizations.settings.mcpConnect.enabled`).
 */
export const MCP_FEATURE = "mcp_connect"
export const MCP_SETTING = "mcpConnect"
export const MCP_PATH = "/api/mcp"
export const MCP_SCOPE = "crm:read"

export const CODE_LIFETIME_MS = 5 * 60_000
export const ACCESS_LIFETIME_MS = 60 * 60_000
/** A connection nobody uses ends by itself; one in use asks for a new sign-in every 90 days. */
export const IDLE_LIFETIME_MS = 30 * 86_400_000
export const CONNECTION_LIFETIME_MS = 90 * 86_400_000
/** A client that lost the answer to a refresh, or sent two at once, may repeat it this long. */
export const REFRESH_REPEAT_MS = 60_000
export const CALLS_PER_MINUTE = { maxRequests: 60, windowMs: 60_000 }

export function mcpTurnedOn(settings: unknown): boolean {
  const own = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[MCP_SETTING] : null
  return !!own && typeof own === "object" && (own as { enabled?: unknown }).enabled === true
}

/** The CRM's own address, from the host's settings only: a request's Host header must not name an authorization server. */
export function mcpBaseUrl(): string {
  return configuredSigningBaseUrl() ?? "https://app.leaddrivecrm.org"
}

export const mcpResource = () => `${mcpBaseUrl()}${MCP_PATH}`
