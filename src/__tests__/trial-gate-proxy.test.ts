/**
 * What the proxy does for a company on a trial it registered for itself (src/lib/trial): the sign-up page is public
 * and starts in Azerbaijani; a running trial is closed to nothing; once the trial is over every page goes to the page
 * where a plan is chosen, every API call but that page's own answers 403 `TRIAL_ENDED`, and nobody but the platform's
 * administrator is let through. The rule itself is lib-trial.test.ts; here it is the real proxy, with only the
 * session and the limiter stood in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => true),
  hashForRateLimit: vi.fn(async (value: string) => `hash_${value.slice(0, 8)}`),
  RATE_LIMIT_CONFIG: {
    api: { maxRequests: 100, windowMs: 60000 },
    ai: { maxRequests: 20, windowMs: 60000 },
    public: { maxRequests: 10, windowMs: 60000 },
    apiKey: { maxRequests: 300, windowMs: 60000 },
    webhook: { maxRequests: 600, windowMs: 60000 },
    inboundReadiness: { maxRequests: 3600, windowMs: 60000 },
    attendanceScreen: { maxRequests: 300, windowMs: 60000 },
    mobileAuth: { maxRequests: 300, windowMs: 60000 },
    kabinet: { maxRequests: 300, windowMs: 60000 },
  },
}))
// next-auth's `auth` wraps a callback that receives the request with `req.auth` set: here it is the callback itself.
vi.mock("@/lib/auth", () => ({ auth: (callback: unknown) => callback }))

import { NextRequest } from "next/server"
import authMiddleware from "@/proxy"

const HOST = "app.leaddrivecrm.org"
const DAY = 24 * 60 * 60_000

type Session = { user: Record<string, unknown> } | null
const run = authMiddleware as unknown as (req: NextRequest) => Promise<Response>

function request(pathname: string, auth: Session, options: { method?: string; cookies?: Record<string, string>; script?: boolean } = {}) {
  const req = new NextRequest(new URL(pathname, `http://${HOST}`), {
    method: options.method ?? "GET",
    headers: { host: HOST, ...(options.script ? { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" } : {}) },
  })
  ;(req as unknown as { auth: Session }).auth = auth
  for (const [name, value] of Object.entries(options.cookies ?? {})) req.cookies.set(name, value)
  return req
}

const person = (extra: Record<string, unknown> = {}): Session => ({
  user: { id: "u-1", organizationId: "org-numune", organizationSlug: "numune-ticaret-mmc-a1b2c3", role: "admin", modules: { crm: true, sales: true }, ...extra },
})
const running = () => person({ trialEndsAt: new Date(Date.now() + 5 * DAY).toISOString() })
const over = (extra: Record<string, unknown> = {}) => person({ trialEndsAt: new Date(Date.now() - DAY).toISOString(), ...extra })
const requestLocale = (response: Response) => response.headers.get("x-middleware-request-x-locale")

describe("the trial in the proxy", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_MARKETING_URL = "https://leaddrivecrm.org"
    process.env.NEXT_PUBLIC_APP_URL = "https://app.leaddrivecrm.org"
  })

  describe("the sign-up page", () => {
    it("is open to somebody with no account, and starts in Azerbaijani", async () => {
      const res = await run(request("/start", null))
      expect(res.status).toBe(200)
      expect(res.headers.get("location")).toBeNull()
      expect(requestLocale(res)).toBe("az")
    })

    it.each(["az", "ru", "en"])("its AZ · RU · EN switch is a link: ?lang=%s wins over the cookie", async (lang) => {
      const res = await run(request(`/start?lang=${lang}`, null, { cookies: { NEXT_LOCALE: "ru" } }))
      expect(requestLocale(res)).toBe(lang)
    })

    it("keeps the language somebody already chose, and reads a made-up one as none", async () => {
      expect(requestLocale(await run(request("/start?lang=xx", null, { cookies: { NEXT_LOCALE: "en" } })))).toBe("en")
      expect(requestLocale(await run(request("/start?lang=xx", null)))).toBe("az")
    })

    it("does not open pages that only look like it", async () => {
      for (const pathname of ["/starter", "/start-up", "/trial"]) {
        const res = await run(request(pathname, null))
        expect(res.status, pathname).toBe(307)
        expect(res.headers.get("location"), pathname).toContain("/login")
      }
    })

    it("its routes are public too: a stranger's first call is not sent to the sign-in page", async () => {
      const res = await run(request("/api/v1/public/trial/challenge", null))
      expect(res.status).toBe(200)
      expect(res.headers.get("location")).toBeNull()
    })
  })

  describe("a running trial", () => {
    it.each(["/deals", "/contacts", "/settings/users", "/trial", "/api/v1/deals", "/api/v1/trial"])("is closed to nothing: %s", async (pathname) => {
      const res = await run(request(pathname, running()))
      expect(res.status).toBe(200)
      expect(res.headers.get("location")).toBeNull()
    })
  })

  describe("a trial that is over", () => {
    it.each(["/", "/dashboard", "/deals", "/contacts/c-1", "/settings/users", "/finance?tab=bank"])("sends the page %s to where a plan is chosen", async (pathname) => {
      const res = await run(request(pathname, over()))
      expect(res.status).toBe(307)
      expect(new URL(res.headers.get("location")!).pathname).toBe("/trial")
    })

    it.each([
      ["GET", "/api/v1/deals"],
      ["POST", "/api/v1/contacts"],
      ["GET", "/api/v1/contacts/export"],
      ["GET", "/api/v1/shell/events"],
      ["GET", "/api/finance/overview"],
      ["GET", "/api/v1/trials"],
    ])("answers %s %s with 403 TRIAL_ENDED, not a page", async (method, pathname) => {
      const res = await run(request(pathname, over(), { method, script: true }))
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: "TRIAL_ENDED" })
    })

    it.each(["/trial", "/api/v1/trial", "/api/v1/trial/plan-request", "/api/v1/trial/export"])("still opens %s: the plan, the request for it, the data", async (pathname) => {
      const res = await run(request(pathname, over(), { method: pathname.endsWith("plan-request") ? "POST" : "GET" }))
      expect(res.status).toBe(200)
      expect(res.headers.get("location")).toBeNull()
    })

    it("closes everybody of the company out, whatever the role", async () => {
      for (const role of ["admin", "manager", "sales", "viewer"]) {
        const res = await run(request("/deals", over({ role })))
        expect(new URL(res.headers.get("location")!).pathname, role).toBe("/trial")
      }
    })

    it("does not close the platform's administrator, who is on no trial", async () => {
      const res = await run(request("/admin/tenants", over({ role: "superadmin" })))
      expect(res.headers.get("location")).toBeNull()
    })
  })

  it("a company on no trial is not touched", async () => {
    for (const pathname of ["/deals", "/api/v1/deals"]) {
      const res = await run(request(pathname, person()))
      expect(res.status, pathname).toBe(200)
    }
    // Its own «choose a plan» page tells it there is no trial; the proxy does not decide that.
    expect((await run(request("/trial", person()))).status).toBe(200)
  })
})
