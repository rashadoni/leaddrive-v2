/**
 * What stands between the street and a company's candidates (src/app/api/v1/public/vacancy, src/app/is, src/proxy.ts): the
 * page is reached without an account and kept by nobody; while it is shut in the code, everything about it is one «not
 * found»; and once it is open, a letter is taken only from somebody who solved the check, a few times an address and a few
 * hundred a day a vacancy. The keeping itself is mtm-hiring-postgres.test.ts; here the store is stood in and everything
 * before it is real.
 */
import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const { page, limits, store } = vi.hoisted(() => ({ page: { open: true }, limits: { used: new Map<string, number>() }, store: { applyForVacancy: vi.fn() } }))
vi.mock("@/lib/mtm/hiring-link", async (original) => ({ ...(await original<typeof import("@/lib/mtm/hiring-link")>()), hiringPageOpen: () => page.open }))
vi.mock("@/lib/mtm/hiring-store", () => store)
vi.mock("@/lib/public-abuse-guard", () => ({
  consumePublicRateLimit: vi.fn(async (scope: string, key: string, policy: { maxRequests: number }) => {
    const used = (limits.used.get(`${scope}:${key}`) ?? 0) + 1; limits.used.set(`${scope}:${key}`, used)
    return used > policy.maxRequests ? { allowed: false, unavailable: false, retryAfterSeconds: 60 } : { allowed: true, unavailable: false, retryAfterSeconds: 0 }
  }),
}))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(() => true), hashForRateLimit: vi.fn(async () => "hash"), RATE_LIMIT_CONFIG: new Proxy({}, { get: () => ({ maxRequests: 100, windowMs: 60_000 }) }) }))
vi.mock("@/lib/auth", () => ({ auth: (callback: unknown) => callback }))

import { GET, POST } from "@/app/api/v1/public/vacancy/[token]/route"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { HIRING_PAGE_OPEN, vacancyToken } from "@/lib/mtm/hiring-link"
import proxy from "@/proxy"

process.env.NEXTAUTH_SECRET ||= "a-synthetic-secret-for-this-test"
const token = vacancyToken("org-1", "vac-1")!, context = (value: string) => ({ params: Promise.resolve({ token: value }) }), ENDPOINT = "https://app.example.test/api/v1/public/vacancy/x"
const ask = async (value = token) => { const res = await GET(new NextRequest(ENDPOINT), context(value)); return { status: res.status, body: await res.json() } }
/** The check as a browser solves it, on a page that has been open for a minute. */
async function solved(at = Date.now() - 60_000) {
  vi.useFakeTimers({ toFake: ["Date"], now: at }); const { body } = await ask(); vi.useRealTimers()
  for (let number = 0; number <= body.maxNumber; number += 1) if (createHash("sha256").update(`${body.salt}${number}`).digest("hex") === body.challenge) return { ...body, number }
  throw new Error("the check has no answer")
}
const letter = { name: "Nigar Demo", phone: "+994500000107", consent: true, source: "insta" }
async function send(input: Record<string, unknown>, over: { value?: string; ip?: string; file?: Blob } = {}) {
  const form = new FormData(); form.set("input", JSON.stringify(input)); if (over.file) form.set("file", over.file, "cv.pdf")
  const res = await POST(new NextRequest(ENDPOINT, { method: "POST", body: form, headers: { "x-forwarded-for": over.ip ?? "203.0.113.7", "x-real-ip": over.ip ?? "203.0.113.7" } }), context(over.value ?? token))
  return { status: res.status, body: await res.json() }
}
beforeEach(() => { page.open = true; limits.used.clear(); store.applyForVacancy.mockReset().mockResolvedValue({ applied: true }) })

describe("an application from the street", () => {
  it("is taken from somebody who solved the check, with the resume they chose", async () => {
    expect(await send({ ...letter, challenge: await solved() }, { file: new Blob(["%PDF-1.7 synthetic"]) })).toEqual({ status: 200, body: { success: true } })
    const [given, input, file] = store.applyForVacancy.mock.calls[0]; expect(given).toBe(token); expect(input).toMatchObject(letter); expect(file.bytes.toString()).toBe("%PDF-1.7 synthetic"); expect(file.fileName).toBe("cv.pdf")
  })
  it("answers a made-up link, a shut page and a closed vacancy alike", async () => {
    const challenge = await solved(), gone = { status: 404, body: { success: false, code: "GONE" } }
    expect(await ask(`${token}x`)).toEqual(gone); expect(await send({ ...letter, challenge }, { value: `${token}x` })).toEqual(gone)
    page.open = false; expect(await ask()).toEqual(gone); expect(await send({ ...letter, challenge })).toEqual(gone); expect(store.applyForVacancy).not.toHaveBeenCalled()
    page.open = true; store.applyForVacancy.mockResolvedValue({ applied: false }); expect(await send({ ...letter, challenge })).toEqual(gone)
    // Shut today: opened by the owner's word after a lawyer's answer.
    expect(HIRING_PAGE_OPEN).toBe(false)
  })
  it("tells a script nothing: a filled trap and a made-up answer look like success and are not kept", async () => {
    const challenge = await solved()
    for (const input of [{ ...letter, challenge, website: "https://spam.example" }, { ...letter, challenge: { ...challenge, number: challenge.number + 1 } }, { ...letter, challenge: { ...challenge, salt: "ffff" } }]) expect(await send(input)).toEqual({ status: 200, body: { success: true } })
    expect(await send({ ...letter })).toEqual({ status: 400, body: { success: false, code: "CHECK_AGAIN" } }); expect(store.applyForVacancy).not.toHaveBeenCalled()
  })
  it("slows down one address, one solved check and one vacancy", async () => {
    const challenge = await solved(), codes: number[] = []
    for (let n = 0; n < 7; n += 1) codes.push((await send({ ...letter, challenge })).status)
    expect(codes).toEqual([200, 200, 200, 200, 200, 429, 429])
    // The same check from other addresses is no better.
    expect((await send({ ...letter, challenge }, { ip: "203.0.113.8" })).status).toBe(429)
    limits.used.set("vacancy-all:vac-1", 300); expect((await send({ ...letter, challenge: await solved() }, { ip: "203.0.113.9" })).status).toBe(429)
  })
  it("says which field is wrong and nothing of what went wrong inside", async () => {
    const challenge = await solved(); store.applyForVacancy.mockRejectedValueOnce(new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", "consent:required", 400)); expect(await send({ ...letter, challenge })).toEqual({ status: 400, body: { success: false, code: "INVALID", problem: "consent:required" } })
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined); store.applyForVacancy.mockRejectedValueOnce(new Error("Nigar Demo +994500000107")); expect(await send({ ...letter, challenge })).toEqual({ status: 500, body: { success: false, code: "ERROR" } })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Nigar|99450/); log.mockRestore()
    expect(await send({ ...letter, challenge }, { file: new Blob([new Uint8Array(5 * 1024 * 1024 + 1)]) })).toEqual({ status: 413, body: { success: false, code: "INVALID", problem: "file:large" } })
  })
})

describe("the page in the proxy", () => {
  const run = async (path: string, cookies: Record<string, string> = {}) => { const req = new NextRequest(new URL(path, "http://app.leaddrivecrm.org"), { headers: { host: "app.leaddrivecrm.org" } }); (req as unknown as { auth: null }).auth = null; for (const [name, value] of Object.entries(cookies)) req.cookies.set(name, value); return (proxy as unknown as (req: NextRequest) => Promise<Response>)(req) }
  it("opens without an account, in Azerbaijani until somebody chooses, and is kept by no cache and no search engine", async () => {
    const res = await run(`/is/${token}?m=insta`); expect([res.status, res.headers.get("location"), res.headers.get("x-middleware-request-x-locale")]).toEqual([200, null, "az"])
    expect(res.headers.get("cache-control")).toContain("no-store"); expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow"); expect(res.headers.get("referrer-policy")).toBe("no-referrer")
    expect((await run(`/is/${token}?lang=ru`)).headers.get("x-middleware-request-x-locale")).toBe("ru")
  })
  it("lets nobody into Personnel by a likeness of the address", async () => {
    // The routes behind them ask for the session themselves, as every route of Personnel does.
    for (const path of ["/issue", "/isx/anything", "/mtm/attendance/hiring", "/mtm/attendance/hiring?candidate=c1"]) expect((await run(path)).headers.get("location"), path).toContain("/login")
  })
})
