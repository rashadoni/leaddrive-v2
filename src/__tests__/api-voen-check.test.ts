/**
 * The open page «VÖEN yoxlama» asks the real route; only the station's answers are replaced. Companies are made up.
 */
import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const station = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/voip/fanum-pbx-control-transport", () => ({ secureFanumPbxControlFetch: station.fetch }))

import { OPTIONS, POST } from "@/app/api/v1/public/voen-check/route"
import { issueDemoFormChallenge } from "@/lib/demo-center/form-challenge"
import { isDemoRequestApiPath } from "@/lib/demo-request-cors"
import { _resetPublicAbuseGuardForTests } from "@/lib/public-abuse-guard"

const SITE = "https://leaddrivecrm.org"
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function solved() {
  const challenge = issueDemoFormChallenge(Date.now() - 30_000)
  for (let number = 0; ; number += 1) if (createHash("sha256").update(`${challenge.salt}${number}`).digest("hex") === challenge.challenge) return { ...challenge, number }
}

async function check(voen: unknown, options: { challenge?: unknown; origin?: string; address?: string } = {}) {
  const origin = options.origin ?? SITE
  const response = await POST(new NextRequest("https://app.leaddrivecrm.org/api/v1/public/voen-check", {
    method: "POST",
    headers: { "content-type": "application/json", origin, "x-real-ip": options.address ?? "203.0.113.5" },
    body: JSON.stringify({ voen, challenge: "challenge" in options ? options.challenge : solved() }),
  }))
  return { status: response.status, body: await response.json(), cors: response.headers.get("access-control-allow-origin") }
}

const company = (voen: string, more: Record<string, unknown> = {}) => ({ taxpayers: [{ tin: voen, active: true, vatPayer: true, legalTaxpayerStatus: { name: "\"NÜMUNƏ\" MƏHDUD MƏSULİYYƏTLİ CƏMİYYƏTİ", legitimate: "UYDURMA DİREKTOR", legalAddress: "AZ1000, BAKI ŞƏHƏRİ" }, ...more }] })
type Parts = { card?: () => Response; risk?: () => Response; history?: () => Response; debt?: () => Response }
function registry(parts: Parts = {}) {
  station.fetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    if (url.includes("payer-risk")) return parts.risk?.() ?? json({ risky: false, riskyPayerInfoList: [] })
    if (url.includes("taxpayer-history")) return parts.history?.() ?? json({ taxpayerHistory: [] })
    if (url.includes("debt-overdue")) return parts.debt?.() ?? json({ debt: 0 })
    return parts.card?.() ?? json(company(JSON.parse(init!.body!).tin))
  })
}

beforeEach(() => {
  _resetPublicAbuseGuardForTests()
  const memory = globalThis as { __voenPageAnswers?: Map<string, unknown> }
  memory.__voenPageAnswers?.clear()
  station.fetch.mockReset()
  registry()
})

describe("the open VÖEN check", () => {
  it("says what the registry says, without the director and the address, and asks it once", async () => {
    registry({
      risk: () => json({ risky: true, riskyPayerInfoList: [{ addRiskDecisionDate: "2026-11-12", removeRiskDecisionDate: null }] }),
      debt: () => json({ debt: 18460.2 }),
    })
    const first = await check("99 00 000 011")
    expect(first).toMatchObject({ status: 200, cors: SITE, body: { success: true, state: "active", name: "\"NÜMUNƏ\" MMC", vat: true, risk: { listed: true, since: "2026-11-12" }, debt: { amount: 18460.2 }, changes: [] } })
    expect(JSON.stringify(first.body)).not.toMatch(/DİREKTOR|Direktor|BAKI/)
    expect(station.fetch).toHaveBeenCalledTimes(4)
    expect((await check("9900000011")).body).toEqual(first.body)
    expect(station.fetch).toHaveBeenCalledTimes(4)
  })

  it("a closed company, one that is not there, a person's number and a silent registry are four different answers", async () => {
    registry({ card: () => json(company("9900000021", { active: false })) })
    expect((await check("9900000021")).body).toMatchObject({ state: "closed" })
    registry({ card: () => json({ debug: "tax_payer_not_found" }, 404) })
    expect((await check("9900000031")).body).toEqual({ success: true, state: "missing" })
    station.fetch.mockClear()
    expect((await check("9900000042")).body).toEqual({ success: true, state: "person" })
    expect(station.fetch).not.toHaveBeenCalled()
    registry({ card: () => json({}, 502) })
    expect((await check("9900000051")).body).toEqual({ success: true, state: "unchecked" })
    // Silence is not kept: the next question is asked again.
    registry()
    expect((await check("9900000051")).body).toMatchObject({ state: "active" })
  })

  it("never calls a company working, or a debt absent, when the registry did not say so", async () => {
    registry({ card: () => json(company("9900000061", { active: undefined })) })
    expect((await check("9900000061")).body).toEqual({ success: true, state: "unchecked" })
    registry({ debt: () => json({}, 502), risk: () => json({}, 502) })
    expect((await check("9900000071")).body).toMatchObject({ state: "active", debt: null, risk: null })
  })

  it("answers our own site only, and a solved bot check once", async () => {
    expect(await check("9900000011", { origin: "https://example.com" })).toMatchObject({ status: 403, cors: null })
    expect(await check("990", {})).toMatchObject({ status: 400, body: { code: "VOEN_REQUIRED" } })
    expect(await check("9900000011", { challenge: undefined })).toMatchObject({ status: 409, body: { code: "CHECK_AGAIN" } })
    const one = solved()
    expect(await check("9900000011", { challenge: { ...one, number: one.number + 1 } })).toMatchObject({ status: 409 })
    expect(station.fetch).not.toHaveBeenCalled()
    expect((await check("9900000011", { challenge: one })).status).toBe(200)
    expect(await check("9900000021", { challenge: one })).toMatchObject({ status: 409, body: { code: "CHECK_AGAIN" } })
  })

  it("stops one address after ten companies, not the others, and not a company already known", async () => {
    for (let n = 0; n < 10; n += 1) expect((await check(`99000001${n}1`)).status).toBe(200)
    expect(await check("9900000201")).toMatchObject({ status: 429, cors: SITE, body: { code: "SLOW_DOWN" } })
    expect((await check("9900000101")).status).toBe(200)
    expect((await check("9900000201", { address: "198.51.100.7" })).status).toBe(200)
  })

  it("two people asking about one company at once ask the registry once", async () => {
    const answers = await Promise.all([check("9900000301"), check("9900000301", { address: "198.51.100.8" })])
    expect(answers.map((x) => x.body.state)).toEqual(["active", "active"])
    expect(station.fetch).toHaveBeenCalledTimes(4)
  })

  it("lets the browser of our site ask before it sends", () => {
    const response = OPTIONS(new NextRequest("https://app.leaddrivecrm.org/api/v1/public/voen-check", { method: "OPTIONS", headers: { origin: SITE } }))
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE)
    expect(isDemoRequestApiPath("/api/v1/public/voen-check")).toBe(true)
  })
})
