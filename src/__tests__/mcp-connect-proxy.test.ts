/** The real proxy before «MCP Connect»: exactly these addresses are open without a session, and nothing filed next to them. */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/auth", () => ({ auth: (callback: unknown) => callback }))

import { NextRequest } from "next/server"
import authMiddleware from "@/proxy"

const run = authMiddleware as unknown as (req: NextRequest) => Promise<Response>
const ask = (pathname: string, method = "GET", headers: Record<string, string> = {}) => {
  const req = new NextRequest(`http://app.leaddrivecrm.org${pathname}`, { method, headers: { host: "app.leaddrivecrm.org", ...headers } })
  ;(req as unknown as { auth: null }).auth = null
  return run(req)
}

describe("MCP Connect in the proxy", () => {
  it.each([
    ["/api/mcp", "POST"], ["/api/mcp/register", "POST"], ["/api/mcp/token", "POST"], ["/api/mcp/revoke", "POST"],
    ["/.well-known/oauth-protected-resource", "GET"], ["/.well-known/oauth-protected-resource/api/mcp", "GET"], ["/.well-known/oauth-authorization-server", "GET"],
  ])("lets an assistant's server reach %s", async (pathname, method) => {
    const response = await ask(pathname, method, { authorization: "Bearer ldm_a_x.1.y" })
    expect([response.status, response.headers.get("location")]).toEqual([200, null])
  })

  it.each(["/api/mcp/anything", "/api/mcp-other", "/.well-known/other", "/api/v1/mcp-connect/consent", "/api/v1/settings/mcp-connect"])("keeps %s behind the sign-in", async (pathname) => {
    // An assistant's token opens nothing but /api/mcp.
    expect((await ask(pathname, "GET", { authorization: "Bearer ldm_a_x.1.y" })).headers.get("location")).toContain("/login")
  })

  it("sends a stranger from the consent page to the sign-in and back, with everything the assistant asked", async () => {
    const back = new URL((await ask("/mcp/authorize?client_id=ldm_i_a.b&state=s1")).headers.get("location")!)
    expect(back.pathname).toBe("/login")
    expect(back.searchParams.get("callbackUrl")).toBe("/mcp/authorize?client_id=ldm_i_a.b&state=s1")
  })
})
