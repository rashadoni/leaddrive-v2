/**
 * The administration's own address (lib/platform-admin/host.ts) as the proxy answers it: the
 * administration and nothing of the CRM, no CRM session taken along, and nobody but the proxy says
 * «this request came to that address».
 */
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const crm = vi.hoisted(() => ({ asked: 0 }))
vi.mock("@/lib/auth", () => ({ auth: (handler: (req: NextRequest) => unknown) => (req: NextRequest) => { crm.asked++; return handler(req) } }))

import proxy from "@/proxy"

const HOST = "admin.leaddrivecrm.org"
const SESSION = "__Host-ld-platform=abc"
const ask = (path: string, { host = HOST, cookie = "", headers = {}, method = "GET" }: { host?: string; cookie?: string; headers?: Record<string, string>; method?: string } = {}) =>
  proxy(new NextRequest(`https://${host}${path}`, { method, headers: { host, ...(cookie ? { cookie } : {}), ...headers } })) as Response | Promise<Response>
const forwarded = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`)

describe("the administration's own address", () => {
  beforeEach(() => { crm.asked = 0 })

  it.each(["/contacts", "/boards/b1", "/portal/login", "/register", "/q/some-token", "/api/v1/contacts", "/api/auth/callback/credentials", "/api/auth/csrf", "/api/cron/zeytun-line-warm", "/api/internal/asterisk/call-event", "/administrator", "/admin-x"])(
    "has no %s", async (path) => {
      for (const cookie of ["", SESSION]) expect((await ask(path, { cookie })).status).toBe(404)
      expect(crm.asked).toBe(0)
    },
  )

  it("sends a person without a session to the finger, and one with a session on", async () => {
    for (const path of ["/admin", "/admin/tenants/t1", "/demo-open/x", "/", "/login", "/dashboard"]) {
      const response = await ask(path)
      expect([path, response.status, response.headers.get("location")]).toEqual([path, 307, `https://${HOST}/sign-in`])
    }
    expect((await ask("/", { cookie: SESSION })).headers.get("location")).toBe(`https://${HOST}/admin`)
    expect((await ask("/admin/tenants", { cookie: SESSION })).status).toBe(200)
    expect((await ask("/sign-in")).status).toBe(200)
    expect(await (await ask("/api/auth/session", { cookie: "__Secure-authjs.session-token=crm" })).json()).toBeNull()
  })

  it("takes no CRM cookie along and says itself which address was asked", async () => {
    const response = await ask("/admin", { cookie: `__Secure-authjs.session-token=crm; ${SESSION}; NEXT_LOCALE=ru; authjs.session-token=crm2; x__Host-ld-platform=no` })
    expect(forwarded(response, "cookie")).toBe(`${SESSION}; NEXT_LOCALE=ru`)
    expect(forwarded(response, "x-platform-admin")).toBe("1")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors")
  })

  it("does not believe another address that calls itself this one", async () => {
    for (const host of ["app.leaddrivecrm.org", "zeytun.leaddrivecrm.org", "admin.leaddrivecrm.org.example.com", "xadmin.leaddrivecrm.org"]) {
      const response = await ask("/login", { host, headers: { "x-platform-admin": "1" } })
      expect(forwarded(response, "x-platform-admin"), host).toBeNull()
    }
    expect(crm.asked).toBeGreaterThan(0)
  })

  it("is the same address with a port and in capitals", async () => {
    expect((await ask("/contacts", { headers: { host: "ADMIN.leaddrivecrm.org:443" } })).status).toBe(404)
  })
})
