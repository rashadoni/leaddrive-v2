/**
 * A booking link opens in the language of the organization it belongs to.
 *
 * Production, 2026-12-14: `/book/biznesdoktor-makiaj`, the link of an
 * organization whose customers are written to in Azerbaijani, answered
 * `<html lang="ru">` to everybody without a language cookie — that is, to every
 * customer. The proxy cannot name a language for them: it does not know whose
 * link it is.
 *
 * The request goes here the way it goes on the server: through the real proxy,
 * whose forwarded headers are what the real request config reads
 * (src/i18n/request.ts) to answer the language and the words of the page. Only
 * the rows are stood in for; the same question to a real database, with a real
 * cancel link, is in online-booking-postgres.test.ts.
 */
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => ({ headers: new Headers() }))
const db = vi.hoisted(() => ({
  bookingPage: { findUnique: vi.fn() },
  booking: { findUnique: vi.fn() },
  organization: { findUnique: vi.fn() },
}))

vi.mock("next/headers", () => ({ headers: async () => request.headers }))
vi.mock("next-intl/server", () => ({ getRequestConfig: (read: unknown) => read }))
vi.mock("@/lib/auth", () => ({ auth: (handler: unknown) => handler }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => true,
  hashForRateLimit: async (value: string) => value,
  RATE_LIMIT_CONFIG: new Proxy({}, { get: () => ({ maxRequests: 100, windowMs: 60_000 }) }),
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import proxy from "@/proxy"
import requestConfig from "@/i18n/request"

type Config = { locale: string; messages: Record<string, Record<string, string>> }

const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).booking as Record<string, string>
const FORWARDED = "x-middleware-request-"

/** What a visitor of `path` is shown, and what the proxy does to their cookies. */
async function open(path: string, cookie?: string): Promise<Config & { setCookie: string | null }> {
  const req = new NextRequest(`https://app.leaddrivecrm.org${path}`, {
    // A browser always says which languages its owner reads; the page never went by it.
    headers: { host: "app.leaddrivecrm.org", "accept-language": "en-US,en;q=0.9", ...(cookie ? { cookie: `NEXT_LOCALE=${cookie}` } : {}) },
  })
  Object.assign(req, { auth: null })
  const response = await (proxy as unknown as (req: NextRequest) => Promise<Response>)(req)
  expect(response.status).toBe(200)
  request.headers = new Headers()
  response.headers.forEach((value, name) => {
    if (name.startsWith(FORWARDED)) request.headers.set(name.slice(FORWARDED.length), value)
  })
  const config = await (requestConfig as unknown as () => Promise<Config>)()
  return { ...config, setCookie: response.headers.get("set-cookie") }
}

const TOKEN = "t0kenOfTheCustomersOwnMeeting_-1"
const ORGANIZATIONS: Record<string, unknown> = {
  "org-az": { language: "az" },
  "org-en": { language: "en" },
  "org-unset": { timezone: "Asia/Baku" },
}
const PAGES: Record<string, { org: string; isActive: boolean }> = {
  makiaj: { org: "org-az", isActive: true },
  closed: { org: "org-az", isActive: false },
  consulting: { org: "org-en", isActive: true },
  unset: { org: "org-unset", isActive: true },
}

beforeEach(() => {
  vi.clearAllMocks()
  db.bookingPage.findUnique.mockImplementation(async ({ where }: { where: { slug: string } }) => {
    const page = PAGES[where.slug]
    return page ? { id: where.slug, organizationId: page.org, isActive: page.isActive, organization: { isActive: true, plan: "enterprise", addons: [], modules: { sales: true }, features: [] } } : null
  })
  db.booking.findUnique.mockImplementation(async ({ where }: { where: { cancelTokenHash: string } }) =>
    where.cancelTokenHash === createHash("sha256").update(TOKEN).digest("hex") ? { id: "meeting", organizationId: "org-az" } : null)
  db.organization.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id in ORGANIZATIONS ? { settings: ORGANIZATIONS[where.id] } : null)
})

describe("the language a booking link opens in", () => {
  it("is the organization's for a customer who never chose one", async () => {
    const az = await open("/book/makiaj")
    expect(az.locale).toBe("az")
    expect(az.messages.booking.pageLoading).toBe(words("az").pageLoading)
    const en = await open("/book/consulting")
    expect(en.locale).toBe("en")
    expect(en.messages.booking.pageLoading).toBe(words("en").pageLoading)
  })

  it("is the organization's on the customer's cancel link too", async () => {
    const page = await open(`/book/cancel/${TOKEN}`)
    expect(page.locale).toBe("az")
    expect(page.messages.booking.cancelTitle).toBe(words("az").cancelTitle)
    // Coming back from the bank adds a query of its own, not a language.
    expect((await open(`/book/cancel/${TOKEN}?deposit=pending`)).locale).toBe("az")
  })

  it.each(["/book/makiaj", `/book/cancel/${TOKEN}`])("is the one the link names, then the one the reader chose: %s", async (path) => {
    expect((await open(`${path}?lang=en`)).locale).toBe("en")
    expect((await open(`${path}?lang=en`, "ru")).locale).toBe("en")
    expect((await open(path, "ru")).locale).toBe("ru")
    expect(db.organization.findUnique).not.toHaveBeenCalled()
    // Neither of these is a language, so nobody has chosen one.
    expect((await open(`${path}?lang=tr`)).locale).toBe("az")
    expect((await open(path, "tr")).locale).toBe("az")
  })

  it("never writes the language cookie: a colleague checking the link keeps their own CRM language", async () => {
    for (const visit of [await open("/book/makiaj"), await open("/book/makiaj?lang=en", "ru"), await open(`/book/cancel/${TOKEN}`, "ru")]) {
      expect(visit.setCookie ?? "").not.toContain("NEXT_LOCALE")
    }
  })

  it("stays the default where the organization set none, where there is no such link, and where the database is silent", async () => {
    expect((await open("/book/unset")).locale).toBe("ru")
    expect((await open("/book/nobody")).locale).toBe("ru")
    expect((await open("/book/cancel/wrong")).locale).toBe("ru")
    expect((await open("/book/%E0%A4%A")).locale).toBe("ru")
    db.bookingPage.findUnique.mockRejectedValue(new Error("the database is restarting"))
    expect((await open("/book/makiaj")).locale).toBe("ru")
  })

  it("tells the customer of a closed service that it is closed in the organization's language", async () => {
    const page = await open("/book/closed")
    expect(page.locale).toBe("az")
    expect(page.messages.booking.notFoundTitle).toBe(words("az").notFoundTitle)
  })

  it("asks the database for booking links only", async () => {
    for (const path of ["/login", "/q/some-quote", "/legal/privacy"]) expect((await open(path)).locale).toBe("ru")
    expect(db.bookingPage.findUnique).not.toHaveBeenCalled()
    expect(db.booking.findUnique).not.toHaveBeenCalled()
    expect(db.organization.findUnique).not.toHaveBeenCalled()
  })
})
