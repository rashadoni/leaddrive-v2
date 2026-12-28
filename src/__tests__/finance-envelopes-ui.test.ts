// @vitest-environment jsdom
/**
 * «Ayrılmış pul» on the real components (owner 2026-12-28, docs/mockups/funds — «Давай, строй»): the band says how much is
 * free, every envelope says whether it fills up by its day, what the bank sent is asked about, and nothing is refused in
 * the server's own words. The server is an invented company kept in memory (fixtures/envelopes-company.ts).
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { envelopesCompany } from "./fixtures/envelopes-company"

const place = vi.hoisted(() => ({ search: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ role: "admin" }))
const said = vi.hoisted(() => [] as { kind: string; text: string; undo?: () => void }[])
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const made = new Map<string, unknown>()
  const translator = (namespace: string) => {
    if (!made.has(namespace)) made.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
    return made.get(namespace)
  }
  return { ...actual, useLocale: () => "az", useTranslations: translator }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => { place.pushed.push(to) } }), usePathname: () => "/finance/funds", useSearchParams: () => new URLSearchParams(place.search) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: session.role } }, status: "authenticated" }) }))
vi.mock("sonner", () => {
  const say = (kind: string) => (text: string, more?: { action?: { onClick: () => void } }) => { said.push({ kind, text, undo: more?.action?.onClick }) }
  return { toast: { success: say("success"), error: say("error") } }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { EnvelopeBoardPage } from "@/components/finance/funds/envelope-board"
import { EnvelopeFormPage } from "@/components/finance/funds/envelope-form"
import { EnvelopePage } from "@/components/finance/funds/envelope-page"

const TODAY = "2026-12-28"
let company: ReturnType<typeof envelopesCompany>
let sent: [string, string, Record<string, unknown> | undefined][]
let root: Root
let box: HTMLElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T08:00:00Z`) })
  company = envelopesCompany(TODAY)
  sent = []; said.length = 0; place.search = ""; place.pushed.length = 0; session.role = "admin"
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const path = String(input).split("?")[0]
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined
    if (method !== "GET") sent.push([method, path, body])
    const [status, answer] = company.answer(method, path, body)
    return new Response(JSON.stringify(answer), { status })
  }))
  box = document.createElement("div")
  document.body.appendChild(box)
  root = createRoot(box)
})
afterEach(async () => { await act(async () => { root.unmount() }); box.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })

const settle = async () => { await act(async () => { for (let turn = 0; turn < 8; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const show = async (page: ReactElement) => { await act(async () => { root.render(page) }); await settle() }
const all = (id: string, within: ParentNode = box) => [...within.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const find = (id: string, within: ParentNode = box) => all(id, within)[0] ?? null
const text = (id: string, within: ParentNode = box) => (find(id, within)?.textContent ?? "").replace(/\s+/g, " ")
const press = async (element: HTMLElement | null) => { expect(element, "nothing to press").toBeTruthy(); await act(async () => { element!.click() }); await settle() }
const type = async (id: string, value: string) => {
  const field = find(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const tile = (id: string) => box.querySelector<HTMLElement>(`[data-envelope="${id}"]`)!

describe("the screen", () => {
  it("says how much of the money is free, and from what it is counted", async () => {
    await show(createElement(EnvelopeBoardPage))
    expect(text("funds-free")).toBe("25 850,00 ₼")
    expect(text("funds-hero")).toContain("Hesablarda və kassada 48 650 ₼ var, 22 800 ₼ ayrılıb.27 dekabr tarixli çıxarışa görə.")
    expect(text("funds-cut")).toBe("Maaş9 000 ₼Vergilər6 200 ₼Ehtiyat5 000 ₼Yeni printer2 600 ₼Sərbəst25 850 ₼")
  })

  it("each envelope says how it stands and how it fills; the short one offers exactly what is missing", async () => {
    await show(createElement(EnvelopeBoardPage))
    expect(text("envelope-state", tile("f-tax"))).toBe("Vaxtında yığılacaq: 10 yanvar20 yanvara qədər 1 231 ₼ çatmır")
    expect(text("envelope-state", tile("f-pay"))).toBe("5 yanvara qədər 4 476 ₼ çatmayacaqÖzü 10 024 ₼ yığacaq, lazımdır 14 500 ₼")
    expect(text("envelope-state", tile("f-res"))).toBe("Yığılacaq: mart 202815 000 ₼ çatmır, müddəti yoxdur")
    expect(text("envelope-state", tile("f-prn"))).toBe("Yığılıb26 fevrala qədər hazırdır")
    expect(tile("f-tax").textContent).toContain("Hər müştəri ödənişindən 15%")
    expect(tile("f-prn").textContent).toContain("Yalnız özünüz ayırırsınız")
    await press(find("envelope-put", tile("f-pay")))
    expect((find("move-sum") as HTMLInputElement).value).toBe("4476")
    expect(text("move-after")).toBe("Sərbəst qalacaq: 21 374,00 ₼")
    await press(find("move-go"))
    expect(sent[0]).toEqual(["POST", "/api/finance/envelopes/f-pay/move", { direction: "in", amount: 4476, requestKey: expect.any(String) }])
    expect(said[0].text.replace(/\s+/g, " ")).toBe("«Maaş» zərfinə 4 476 ₼ ayrıldı")
    expect(text("funds-free")).toBe("21 374,00 ₼")
    expect(text("envelope-state", tile("f-pay"))).toContain("Vaxtında yığılacaq")
    // «Qaytar» in the toast.
    await act(async () => { said[0].undo!() }); await settle()
    expect(sent[1]).toEqual(["POST", "/api/finance/envelopes/f-pay/undo", { moveId: expect.any(String) }])
    expect(text("funds-free")).toBe("25 850,00 ₼")
  })

  it("a purchase paid from its envelope is not asked for again: the band offers the next one, the tile says it can be closed", async () => {
    company.world.envelopes = company.world.envelopes.map((one) => (one.id === "f-prn" ? { ...one, sum: 0, paid: 2600 } : one.id === "f-pay" || one.id === "f-tax" ? { ...one, sum: one.goal! } : one))
    await show(createElement(EnvelopeBoardPage))
    expect(find("funds-add")).toBeNull()
    expect(find("envelope-state", tile("f-prn"))!.dataset.state).toBe("paid")
    expect(text("envelope-state", tile("f-prn"))).toBe("ÖdənilibZərf öz işini görüb: onu bağlayın və ya yeni məqsəd yazın")
    expect(text("envelope-paid", tile("f-prn"))).toBe("2 600 ₼ ödənilib")
    expect(find("envelope-put", tile("f-prn"))).toBeNull()
    expect(find("envelope-open", tile("f-prn"))!.getAttribute("href")).toBe("/finance/funds/f-prn")
    expect(find("envelope-paid", tile("f-tax"))).toBeNull()
  })

  it("of a purchase half paid it asks only for the rest", async () => {
    company.world.envelopes = company.world.envelopes.map((one) => (one.id === "f-prn" ? { ...one, sum: 0, paid: 1600 } : one))
    await show(createElement(EnvelopeBoardPage))
    expect(text("envelope-put", tile("f-prn"))).toBe("1 000 ₼ əlavə et")
    expect(text("envelope-paid", tile("f-prn"))).toBe("1 600 ₼ ödənilib")
  })

  it("refuses at the field: more than is free, more than there is, and what the server says", async () => {
    await show(createElement(EnvelopeBoardPage))
    await press(find("envelope-put", tile("f-res")))
    await type("move-sum", "25850,01")
    expect(find("move-form")!.textContent!.replace(/\s+/g, " ")).toContain("Bu qədər sərbəst pul yoxdur, var: 25 850,00 ₼")
    expect((find("move-go") as HTMLButtonElement).disabled).toBe(true)
    await press(find("envelope-take", tile("f-prn")))
    await type("move-sum", "3000")
    expect(find("move-form")!.textContent!.replace(/\s+/g, " ")).toContain("Zərfdə cəmi 2 600,00 ₼ var")
    await type("move-sum", "2 600,00")
    company.world.refuse = { code: "NOT_ENOUGH", status: 409, details: { left: 1200, currency: "AZN" } }
    await press(find("move-go"))
    expect(find("move-form")!.textContent!.replace(/\s+/g, " ")).toContain("Zərfdə cəmi 1 200,00 ₼ var.")
    expect(find("move-form")!.textContent).not.toContain("NOT_ENOUGH")
  })

  it("asks what the bank sent for, and takes it only on «Hə»", async () => {
    await show(createElement(EnvelopeBoardPage))
    expect(box.textContent!.replace(/\s+/g, " ")).toContain("1 840,00 ₼ «Vergilər» zərfindən götürülsün?Bank 27 dekabr 1 840,00 ₼ köçürüb: Dövlət Vergi Xidməti, ƏDV ödənişi.")
    await press(find("ask-take"))
    expect(sent[0]).toEqual(["POST", "/api/finance/envelopes/asks/l-1", { answer: "take" }])
    expect(find("ask-take")).toBeNull()
    expect(text("envelope-sum", tile("f-tax"))).toBe("4 360 ₼")
  })

  it("«Yox, qalsın» leaves the envelope as it is and can be taken back", async () => {
    await show(createElement(EnvelopeBoardPage))
    await press(find("ask-keep"))
    expect(sent[0][2]).toEqual({ answer: "keep" })
    expect(text("envelope-sum", tile("f-tax"))).toBe("6 200 ₼")
    expect(said[0].undo).toBeTypeOf("function")
  })

  it("without a statement it names no free sum and says what to do; with less money than is set aside it says so", async () => {
    company.world.cash = null
    await show(createElement(EnvelopeBoardPage))
    expect(text("funds-free")).toBe("22 800,00 ₼")
    expect(text("funds-hero")).toContain("Ayrılan pul")
    expect(find("funds-upload")!.getAttribute("href")).toBe("/finance/bank?job=bank-statement")
    expect(find("funds-add")).toBeNull()
    await act(async () => { root.unmount() }); root = createRoot(box)
    company.world.cash = 18000
    await show(createElement(EnvelopeBoardPage))
    expect(text("funds-free")).toBe("−4 800,00 ₼")
    expect(text("funds-hero")).toContain("Ayrılan pul olandan çoxdur")
  })

  it("a reader is offered nothing that writes", async () => {
    session.role = "viewer"
    await show(createElement(EnvelopeBoardPage))
    for (const id of ["funds-new", "funds-add", "funds-more", "envelope-put", "envelope-take", "ask-take"]) expect(find(id), id).toBeNull()
    expect(text("funds-free")).toBe("25 850,00 ₼")
  })

  it("a company with no envelopes is told what they are for and where to begin", async () => {
    Object.assign(company.world, { envelopes: [], asks: [], moves: [], closed: [] })
    await show(createElement(EnvelopeBoardPage))
    expect(text("funds-first")).toContain("Hesabdakı pulun hamısı sizin deyil")
    expect(find("kind-tax")!.getAttribute("href")).toBe("/finance/funds/new?kind=tax")
    expect(find("funds-new")).toBeNull()
  })
})

describe("a new envelope", () => {
  it("begins from what the CRM knows of the tax, and the forecast moves with the hand", async () => {
    await show(createElement(EnvelopeFormPage))
    expect((find("form-goal") as HTMLInputElement).value).toBe("7431")
    expect((find("form-due") as HTMLInputElement).value).toBe("2027-01-20")
    expect((find("form-repeats") as HTMLInputElement).checked).toBe(true)
    expect(text("form-hint")).toContain("E-qaimələrə görə noyabr ayının ƏDV-si təxminən 7 431 ₼, ödəniş 20 yanvara qədər.")
    expect(text("form-outcome")).toBe("20 yanvara qədər 5 959 ₼ çatmayacaq")
    await press(find("form-enough"))
    expect(text("form-share-sum")).toBe("510 ₼")
    expect(text("form-outcome")).toMatch(/^Hamısı yığılacaq: \d+ yanvar$/)
    await press(find("form-save"))
    expect(sent[0]).toEqual(["POST", "/api/finance/envelopes", { name: "Vergilər", kind: "tax", goal: 7431, dueOn: "2027-01-20", repeats: true, how: "share", percent: 51, monthly: null, currency: "AZN", requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }])
    expect(place.pushed).toEqual(["/finance/funds"])
  })

  it("another kind takes its own beginning, and keeps what the person wrote", async () => {
    place.search = "kind=purchase"
    await show(createElement(EnvelopeFormPage))
    expect((find("form-goal") as HTMLInputElement).value).toBe("")
    expect((find("form-name") as HTMLInputElement).value).toBe("Böyük alış")
    await type("form-name", "Yeni dəzgah")
    await press(find("form-kind-salary"))
    expect((find("form-goal") as HTMLInputElement).value).toBe("14500")
    await type("form-goal", "15 000,50")
    await press(find("form-kind-loan"))
    expect((find("form-goal") as HTMLInputElement).value).toBe("15 000,50")
    expect((find("form-name") as HTMLInputElement).value).toBe("Yeni dəzgah")
    await press(find("form-save"))
    expect(sent[0][2]).toMatchObject({ name: "Yeni dəzgah", kind: "loan", goal: 15000.5, dueOn: null, repeats: false })
  })

  it("says at the field what is missing and sends nothing", async () => {
    place.search = "kind=other"
    await show(createElement(EnvelopeFormPage))
    await type("form-name", " ")
    await press(find("form-save"))
    expect([...box.querySelectorAll('[role="alert"]')].map((one) => one.textContent)).toEqual(["Adını yazın.", "Nə qədər lazım olduğunu yazın."])
    expect(document.activeElement).toBe(find("form-name"))
    expect(sent).toEqual([])
  })

  it("where nobody paid yet it promises no day", async () => {
    company.world.perDay = 0
    await show(createElement(EnvelopeFormPage))
    expect(text("form-forecast")).toContain("Özünüz ayıracaqsınız")
    await press([...box.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === "Hər ödənişdən faiz")!)
    expect(text("form-outcome")).toBe("Nə vaxt yığılacağını demək hələ tezdir")
    expect(find("envelope-bars")).toBeNull()
  })
})

describe("one envelope", () => {
  it("its rule is turned off and on where it is read", async () => {
    await show(createElement(EnvelopePage, { id: "f-tax" }))
    expect(text("envelope-outcome")).toBe("Vaxtında yığılacaq: 10 yanvar")
    expect(text("envelope-missing")).toBe("1 231 ₼")
    expect(text("rule-month")).toBe("Bu ay 2 870 ₼ ayrılıb, 9 dəfə.")
    await press(find("rule-r-tax"))
    expect(sent[0]).toEqual(["POST", "/api/finance/envelopes/f-tax/rule", { ruleId: "r-tax", active: false }])
    expect(text("envelope-outcome")).toBe("20 yanvara qədər 1 231 ₼ çatmayacaq")
    expect(text("rule-month")).toBe("Sönülüdür. Yandırsanız, yalnız ondan sonrakı ödənişlər sayılacaq.")
  })

  it("is closed only at the second press", async () => {
    await show(createElement(EnvelopePage, { id: "f-res" }))
    expect(text("envelope-close")).toContain("Bağlasanız, 5 000 ₼ yenidən sərbəst olacaq")
    await press(find("close-ask"))
    expect(sent).toEqual([])
    await press(find("close-sure"))
    expect(sent[0].slice(0, 2)).toEqual(["DELETE", "/api/finance/envelopes/f-res"])
    expect(place.pushed).toEqual(["/finance/funds"])
  })

  it("a paid one draws no days ahead, and a new sum begins the count again", async () => {
    company.world.envelopes = company.world.envelopes.map((one) => (one.id === "f-prn" ? { ...one, sum: 0, paid: 2600 } : one))
    await show(createElement(EnvelopePage, { id: "f-prn" }))
    expect(find("envelope-hero")!.dataset.state).toBe("paid")
    expect(find("envelope-missing")).toBeNull()
    expect(find("envelope-put")).toBeNull()
    expect(text("envelope-paid")).toBe("2 600 ₼")
    expect(text("envelope-bars")).not.toContain("təxmini")
    await show(createElement(EnvelopeFormPage, { id: "f-prn" }))
    expect(find("form-forecast")!.dataset.state).toBe("paid")
    await type("form-goal", "3000")
    expect(find("form-forecast")!.dataset.state).toBe("short")
  })

  it("a closed one is only read; an unknown one is said to be so", async () => {
    await show(createElement(EnvelopePage, { id: "f-old" }))
    expect(text("envelope-outcome")).toBe("Zərf bağlanıb")
    for (const id of ["envelope-put", "envelope-edit", "envelope-close", "envelope-rules"]) expect(find(id), id).toBeNull()
    await show(createElement(EnvelopePage, { id: "nobody" }))
    expect(box.textContent).toContain("Belə zərf yoxdur.")
  })

  it("edited: the same questions with its own answers", async () => {
    await show(createElement(EnvelopeFormPage, { id: "f-res" }))
    expect((find("form-monthly") as HTMLInputElement).value).toBe("1000")
    await type("form-monthly", "1500")
    await press(find("form-save"))
    expect(sent[0]).toEqual(["PUT", "/api/finance/envelopes/f-res", { name: "Ehtiyat", kind: "reserve", goal: 20000, dueOn: null, repeats: false, how: "monthly", percent: null, monthly: 1500 }])
    expect(place.pushed).toEqual(["/finance/funds/f-res"])
  })
})
