// @vitest-environment jsdom

/**
 * The loyalty module's forms, one question at a time (2026-12-22): promo codes, earning rules, tiers, rewards. The real
 * sections in the real Azerbaijani catalogue; the server stands at `fetch`, and what it is sent is what is checked.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { EarnRulesSection } from "@/app/(dashboard)/loyalty/builder/_sections/earn-rules-section"
import { PromosSection } from "@/app/(dashboard)/loyalty/builder/_sections/promos-section"
import { RewardsSection } from "@/app/(dashboard)/loyalty/builder/_sections/rewards-section"
import { TiersSection, tierCodeOf } from "@/app/(dashboard)/loyalty/builder/_sections/tiers-section"
import { TIER_CODE_RE } from "@/lib/loyalty/limits"
import az from "../../messages/az.json"

type Sent = { method: string; url: string; body: Record<string, unknown> | null }
let container: HTMLDivElement
let root: Root
let lists: Record<string, unknown[]>
let sent: Sent[]
let refuse: number | null

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent = []
  refuse = null
  lists = { codes: [], rules: [], tiers: [], rewards: [] }
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") {
      sent.push({ method: init.method, url, body: init.body ? JSON.parse(String(init.body)) : null })
      return refuse ? Response.json({ error: "in English, for a programmer" }, { status: refuse }) : Response.json({ ok: true })
    }
    return Response.json(lists)
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => setTimeout(done, 0)) })
async function show(section: ComponentType) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku", children: createElement(section) })))
  await settle()
}
const at = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const text = () => container.textContent ?? ""
async function click(id: string) {
  expect(at(id), id).toBeTruthy()
  await act(async () => at(id)!.click())
  await settle()
}
async function type(id: string, value: string) {
  expect(at(id), id).toBeTruthy()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(at(id), value)
    at(id)!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

const CODE = { id: "p1", code: "YAY10", description: null, discountType: "percentage", discountValue: 10, currency: null, minOrderAmount: null, usageLimit: 100, perCustomerLimit: null, validFrom: "2027-01-05T09:30:00.000Z", validUntil: null, isActive: true, redemptionCount: 12 }

describe("promo codes", () => {
  it("three steps make a code; the coupon and the till's sum follow what is typed", async () => {
    await show(PromosSection)
    await click("catalog-new")
    await click("step-next")
    expect(at("form-problem")?.textContent).toBe("Endirimi yazın.")
    await type("promo-value", "15")
    await type("promo-code", "yay 2027")
    expect(at("preview-coupon")?.textContent).toContain("−15%")
    expect(at("preview-coupon")?.textContent).toContain("YAY2027")
    await type("sample-amount", "200")
    expect(at("sample-result")?.textContent).toContain("170")
    await click("step-next")
    await click("days-own")
    await type("days-from", "2027-06-01")
    await type("days-until", "2027-05-01")
    await click("step-next")
    expect(at("form-problem")?.textContent).toContain("Son gün birinci gündən əvvəl")
    await type("days-until", "2027-06-30")
    await click("step-next")
    await type("promo-min", "50")
    await type("promo-per-customer", "1")
    expect(sent).toEqual([])
    await click("form-save")
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/promo-codes", body: { code: "YAY2027", discountType: "percentage", discountValue: 15, currency: null, minOrderAmount: 50, usageLimit: null, perCustomerLimit: 1, isActive: true } })
    // The last day works to its evening, the first from its morning — in the reader's own day.
    expect(new Date(String(sent[0].body!.validFrom)).getHours()).toBe(0)
    expect(new Date(String(sent[0].body!.validUntil)).getHours()).toBe(23)
    expect(at("promo-form")).toBeNull()
  })

  it("a letter no till can type is refused at the field, a taken code in words", async () => {
    await show(PromosSection)
    await click("catalog-new")
    await type("promo-value", "10")
    await type("promo-code", "ENDİRİM")
    await click("step-next")
    expect(at("form-problem")?.textContent).toContain("latın hərfləri")
    await type("promo-code", "SALAM10")
    await click("step-next")
    await click("step-next")
    refuse = 409
    await click("form-save")
    expect(at("catalog-refused")?.textContent).toBe("«SALAM10» kodu artıq var. Başqa kod yazın.")
    expect(at("step-card-discount")).toBeTruthy()
    expect(text()).not.toContain("programmer")
  })

  it("editing sends neither the code nor its kind, and a day not touched keeps its hour", async () => {
    lists.codes = [CODE]
    await show(PromosSection)
    expect(at("catalog-row")?.textContent).toContain("12 / 100")
    await click("row-edit")
    expect((at("promo-code") as HTMLInputElement).disabled).toBe(true)
    await type("promo-value", "12,5")
    await click("form-save")
    expect(sent[0]).toMatchObject({ method: "PATCH", url: "/api/v1/promo-codes/p1", body: { discountValue: 12.5, usageLimit: 100 } })
    for (const key of ["code", "discountType", "currency", "validFrom", "validUntil"]) expect(sent[0].body).not.toHaveProperty(key)
  })

  it("the switch in the list turns a code off; a used code is not deleted, and it says why", async () => {
    lists.codes = [CODE]
    await show(PromosSection)
    await click("row-active")
    expect(sent[0]).toEqual({ method: "PATCH", url: "/api/v1/promo-codes/p1", body: { isActive: false } })
    refuse = 409
    await click("row-delete")
    const yes = [...document.querySelectorAll("button")].filter((button) => button.textContent === "Sil").at(-1)!
    await act(async () => yes.click())
    await settle()
    expect(at("catalog-refused")?.textContent).toContain("artıq istifadə olunub")
  })
})

describe("what points are given for", () => {
  it("another reason brings its own points and name; a purchase counts by the amount, tier by tier", async () => {
    lists.tiers = [{ id: "t1", code: "bronze", name: "Bürünc", description: null, minLifetimePoints: 0, multiplier: 1, isActive: true }, { id: "t2", code: "gold", name: "Qızıl", description: null, minLifetimePoints: 1000, multiplier: 1.5, isActive: true }]
    await show(EarnRulesSection)
    await click("catalog-new")
    await click("why-birthday")
    await click("step-next")
    expect((at("rule-points") as HTMLInputElement).value).toBe("100")
    expect(at("way-rate")).toBeNull()
    await click("step-why")
    await click("why-purchase")
    await click("step-next")
    await type("rule-points", "2")
    expect(at("sample-result")?.textContent).toMatch(/Bürünc\+200.*Qızıl\+300/)
    await type("rule-min", "150")
    expect(at("sample-why")?.textContent).toContain("150")
    await click("step-next")
    await click("form-save")
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/loyalty-earn-rules", body: { name: "Alışlar üçün xal", trigger: "purchase", pointsRate: 2, pointsFlat: null, minOrderAmount: 150, applyTierMultiplier: true, validFrom: null, validUntil: null } })
  })

  it("a rule gives points one way: choosing the fixed number clears the rate, and half a point is refused", async () => {
    lists.rules = [{ id: "r1", name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, pointsFlat: null, minOrderAmount: null, productCategory: null, priority: 3, applyTierMultiplier: true, isActive: true, validFrom: null, validUntil: null }]
    await show(EarnRulesSection)
    await click("row-edit")
    await click("way-flat")
    await type("rule-points", "7,5")
    await click("form-save")
    expect(at("form-problem")?.textContent).toBe("Xal tam ədəd olmalıdır.")
    await type("rule-points", "8")
    await click("form-save")
    expect(sent[0]).toMatchObject({ method: "PATCH", url: "/api/v1/loyalty-earn-rules/r1", body: { pointsRate: null, pointsFlat: 8, priority: 3 } })
    // A ready name is shown in the reader's language: untouched, it is not written into it.
    expect(sent[0].body).not.toHaveProperty("name")
    expect(sent[0].body).not.toHaveProperty("trigger")
  })
})

describe("tiers", () => {
  it("the code is made from the name, unlike any other, and fits what the server takes", () => {
    expect(tierCodeOf("Dostlar klubu", [])).toBe("dostlar_klubu")
    expect(tierCodeOf("Gümüş", ["gumush"])).toBe("gumush_2")
    for (const name of ["Золотой клуб", "1-ci səviyyə", "★", "x".repeat(90)]) expect(tierCodeOf(name, [])).toMatch(TIER_CODE_RE)
    expect(tierCodeOf("x".repeat(90), []).length).toBeLessThanOrEqual(32)
  })

  it("a new tier stands in its place on the ladder and is saved", async () => {
    lists.tiers = [{ id: "t1", code: "vip", name: "VIP", description: null, minLifetimePoints: 5000, multiplier: 2, isActive: true }, { id: "t0", code: "start", name: "Başlanğıc", description: null, minLifetimePoints: 0, multiplier: 1, isActive: true }]
    await show(TiersSection)
    await click("catalog-new")
    await click("form-save")
    expect(at("form-problem")?.textContent).toBe("Səviyyəyə ad verin.")
    await type("tier-name", "Dostlar")
    await type("tier-from", "900")
    await type("tier-times", "1,2")
    expect(at("preview-ladder")?.textContent).toMatch(/VIP.*\+200.*Dostlar.*\+120.*Başlanğıc.*\+100/)
    await click("form-save")
    expect(sent[0]).toEqual({ method: "POST", url: "/api/v1/loyalty-tiers", body: { name: "Dostlar", description: null, code: "dostlar", minLifetimePoints: 900, multiplier: 1.2, isActive: true } })
  })
})

describe("rewards", () => {
  it("a ready example is one press; what it costs is also said in purchases", async () => {
    lists.rules = [{ trigger: "purchase", pointsRate: 2, isActive: true }]
    await show(RewardsSection)
    await click("catalog-new")
    await click("idea-freeCoffee")
    expect(at("preview-reward")?.textContent).toContain("Pulsuz qəhvə")
    expect(at("reward-means")?.textContent).toContain("50")
    await click("stock-limited")
    await click("form-save")
    expect(at("form-problem")?.textContent).toBe("Neçə ədəd olduğunu yazın.")
    await type("reward-stock", "30")
    await click("form-save")
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/loyalty-rewards", body: { name: "Pulsuz qəhvə", pointsCost: 100, stockLimit: 30, isActive: true } })
  })

  it("a refusal is said in the reader's words and nothing typed is lost", async () => {
    await show(RewardsSection)
    await click("catalog-new")
    await type("reward-name", "Termos")
    await type("reward-cost", "400")
    refuse = 500
    await click("form-save")
    expect(at("catalog-refused")?.textContent).toBe(az.slice2.common.errorGeneric)
    expect((at("reward-name") as HTMLInputElement).value).toBe("Termos")
  })
})
