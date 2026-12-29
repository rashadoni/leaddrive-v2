// @vitest-environment jsdom
// «E-qaimə göndər» (docs/mockups/e-qaime-send): the four steps, «Göndəriləcək» and the strip on an invoice — the real screens in
// jsdom, in Azerbaijani, against the real rules. The routes are e-qaime-postgres.test.ts, the portal e-qaime-extension-send.test.ts.
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { portalLines, sendGaps, type SendInvoice, type SendStage } from "@/lib/finance/e-qaime-send/draft"

const state = vi.hoisted(() => ({ role: "manager", modules: { finance: true, e_qaime_send: true } as Record<string, boolean>, query: "", went: [] as string[] }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  return { ...actual, useLocale: () => "az", useTranslations: (namespace: string) => actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }) }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ push: (to: string) => state.went.push(to) }), usePathname: () => "/" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role, modules: state.modules, orgModules: state.modules, plan: "starter" } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import { ToSendView } from "@/components/finance/e-qaime/send/list"
import { EQaimeSendPage } from "@/components/finance/e-qaime/send/page"
import { EQaimeStrip } from "@/components/finance/e-qaime/send/strip"

const own = { name: "«Nümunə Reklam» MMC", voen: "1700987651" }
type Kept = { invoice: SendInvoice; stage: SendStage; serial: string | null; refusal: string | null; inBooks?: boolean; changed?: boolean; hints?: { code: string; name: string }[] }
let base: Record<string, Kept>
let codes: Record<string, string>
let booked = 0
let asked: [string, unknown][]
let posted: { type: string; text?: string }[]
const make = (id: string, name: string, over: Partial<SendInvoice> = {}): Kept => ({ stage: "none", serial: null, refusal: null, invoice: {
  id, number: `INV-${id}`, status: "sent", currency: "AZN", day: "2026-12-26", customer: { id: `c-${id}`, name, voen: "1701100021" }, includeVat: true, taxRate: 0.18, subtotal: 400, discount: 0, vat: 72, total: 472,
  lines: [{ id: `l-${id}`, name: "Quraşdırma", quantity: 1, total: 400, unit: null, code: null }], ...over,
} })
const card = (kept: Kept) => {
  const invoice = { ...kept.invoice, lines: kept.invoice.lines.map((line) => ({ ...line, code: line.code ?? codes[line.name] ?? null })) }
  const gaps = sendGaps(invoice, own)
  return { id: invoice.id, number: invoice.number, day: invoice.day, customer: invoice.customer, what: invoice.lines[0].name, net: 400, vat: invoice.vat, total: invoice.total, gaps, stage: kept.stage, serial: kept.serial, lastSerial: kept.serial, changed: !!kept.changed, eQaimeId: kept.stage === "waits" ? "eq-1" : null, refusal: kept.refusal, inBooks: !!kept.inBooks, lines: portalLines(invoice), hints: Object.fromEntries(gaps.flatMap((gap) => (gap.kind === "code" ? [[gap.line, kept.hints ?? []]] : []))) }
}
let box: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(state, { role: "manager", modules: { finance: true, e_qaime_send: true }, query: "ids=a", went: [] })
  base = { a: make("a", "«Bərəkət Market» MMC"), b: make("b", "«Xəzər Otel» MMC", { lines: [{ id: "l-b", name: "Buklet", quantity: 1, total: 400, unit: "ədəd", code: "4911109000" }] }) }
  codes = {}; asked = []; posted = []; booked = 0
  document.documentElement.setAttribute("data-leaddrive-eqaime", "1.1.0")
  vi.spyOn(window, "postMessage").mockImplementation(((message: { type: string }) => { posted.push(message) }) as never)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (body) asked.push([`${init!.method} ${url.split("/e-qaime")[1]}`, body])
    if (url.endsWith("/code")) codes[body.name] = body.code
    else if (init?.method === "POST") for (const id of body.invoiceIds) base[id].stage = "ready"
    else if (init?.method === "PUT") base[body.invoiceId].stage = "none"
    const ids = new URL(url, "http://x").searchParams.get("ids")?.split(",")
    return Response.json({ data: init?.method && init.method !== "GET" ? null : { own, more: false, booked, rows: (ids ?? Object.keys(base)).map((id) => card(base[id])) } })
  }))
  box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
})
afterEach(async () => { await act(async () => root.unmount()); box.remove(); document.documentElement.removeAttribute("data-leaddrive-eqaime"); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)) })
const open = async (screen: ReactElement) => { await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, screen))); await settle(); await settle() }
const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => at(id)?.textContent?.replace(/\u00a0/g, " ") ?? ""
const click = async (element: HTMLElement | null) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await settle() }
const step = () => at("eqaime-send")?.dataset.step

describe("from an invoice", () => {
  it("asks for the one thing missing, then writes the draft through the extension", async () => {
    base.a.hints = [{ code: "9959121100", name: "Montaj işləri" }]
    await open(createElement(EQaimeSendPage))
    expect([step(), text("send-check")]).toEqual(["check", expect.stringMatching(/^Bir cavab çatmır/)])
    // Pressed too early: nothing leaves.
    await click(at("send-load"))
    expect([asked, posted]).toEqual([[], []])
    await click(document.querySelector('[data-code="9959121100"]'))
    expect(asked).toEqual([["PUT /send/code", { name: "Quraşdırma", code: "9959121100", codeName: "Montaj işləri" }]])
    expect(text("send-check")).toContain("Hər şey yerindədir")
    expect(text("send-sheet")).toContain("kod 9959121100")
    await click(at("send-load"))
    expect(asked.at(-1)).toEqual(["POST /send", { invoiceIds: ["a"] }])
    expect(posted.map((message) => message.type)).toEqual(["eqaime-send"])
    expect(step()).toBe("load")
  })

  it("a code is typed as ten digits, or looked for with the portal open", async () => {
    await open(createElement(EQaimeSendPage))
    const type = async (value: string) => { const input = at("code-text") as HTMLInputElement; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }) }
    await type("mo"); await click(at("code-find"))
    expect(text("code-problem")).toContain("Ən azı 3 hərf")
    await type("montaj"); await click(at("code-find"))
    const search = posted.find((message) => message.type === "eqaime-find-code") as unknown as { id: string; text: string }
    expect(search.text).toBe("montaj")
    await act(async () => { window.dispatchEvent(new MessageEvent("message", { origin: window.location.origin, data: { source: "leaddrive-extension", type: "eqaime-codes", id: search.id, answer: { ok: true, codes: [{ code: "9959121100", name: "Audiovizual montaj işləri" }] } } })) })
    expect(document.querySelector('[data-code="9959121100"]')).toBeTruthy()
    await type("4911109000"); await click(at("code-find"))
    expect(asked).toEqual([["PUT /send/code", { name: "Quraşdırma", code: "4911109000", codeName: null }]])
  })

  it("without the extension, or with the old one, it shows how to install it instead of a silent press", async () => {
    codes.Quraşdırma = "9959121100"
    document.documentElement.setAttribute("data-leaddrive-eqaime", "1.0.1")
    await open(createElement(EQaimeSendPage))
    await click(at("send-load"))
    expect([asked, posted, !!at("install-steps")]).toEqual([[], [], true])
    expect(text("send-install")).toContain("Genişlənmə köhnədir")
  })

  it("the portal's refusal is quoted; the signature and the number are said when they come", async () => {
    codes.Quraşdırma = "9959121100"
    Object.assign(base.a, { stage: "refused", refusal: "Malın kodu düzgün deyil" })
    await open(createElement(EQaimeSendPage))
    expect([step(), text("portal-refused")]).toEqual(["check", expect.stringContaining("«Malın kodu düzgün deyil»")])
    Object.assign(base.a, { stage: "loaded", serial: "MT261200461377", changed: true })
    await open(createElement(EQaimeSendPage, { key: "2" }))
    expect([step(), text("send-sign")]).toEqual(["sign", expect.stringContaining("PIN2-ni telefonda yazın")])
    expect(at("send-changed")).toBeTruthy()
    Object.assign(base.a, { stage: "waits" })
    await open(createElement(EQaimeSendPage, { key: "3" }))
    expect([step(), text("send-done")]).toEqual(["done", expect.stringContaining("MT261200461377")])
  })

  it("opened by its address, asks for an invoice and leads to the list; only where it is switched off it says so", async () => {
    state.query = ""
    await open(createElement(EQaimeSendPage))
    expect(at("send-off")).toBeNull()
    expect([text("send-pick"), at("send-pick-go")?.getAttribute("href")]).toEqual([expect.stringMatching(/^Əvvəlcə hesab seçin/), "/finance/e-qaime?side=send"])
    state.modules = { finance: true }
    await open(createElement(EQaimeSendPage))
    expect([at("send-pick"), text("send-off")]).toEqual([null, "Bu səhifə sizin şirkətdə açıq deyil."])
  })

  it("who only reads sees no buttons; a sale kept in the books is sent from there", async () => {
    state.role = "viewer"
    await open(createElement(EQaimeSendPage))
    expect([!!at("send-check"), at("send-load"), at("code-text")]).toEqual([true, null, null])
    state.role = "manager"; codes.Quraşdırma = "9959121100"; base.a.inBooks = true
    await open(createElement(EQaimeSendPage, { key: "2" }))
    await click(at("send-load"))
    expect([asked, !!at("gap-books")]).toEqual([[], true])
  })
})

describe("«Göndəriləcək»", () => {
  it("those ready go together, the rest say what they lack, one may be left out", async () => {
    base.c = make("c", "«Mərkəz Plaza» MMC", { lines: base.b.invoice.lines })
    base.d = { ...make("d", "«Sahil Kafe» MMC"), stage: "loaded" }
    await open(createElement(ToSendView, { canWrite: true }))
    expect(["send-ready", "send-asks", "send-portal"].map((id) => at(id)!.querySelectorAll('[data-testid="send-row"]').length)).toEqual([2, 1, 1])
    expect(text("send-asks")).toContain("Vergi kodu lazımdır")
    await click(at("send-ready")!.querySelector<HTMLElement>('[data-id="c"] [data-testid="send-pick"]'))
    await click(at("send-picked"))
    expect(state.went).toEqual(["/finance/e-qaime/send?ids=b"])
  })
})

it("sales kept in the books are not said to have an e-qaimə: the list says where they are sent from", async () => {
  base = {}; booked = 20
  await open(createElement(ToSendView, { canWrite: true }))
  expect(text("to-send")).toContain("Buradan göndəriləcək hesab yoxdur")
  expect(text("to-send")).not.toContain("Bütün hesabların e-qaiməsi var")
  expect([text("send-booked"), at("send-booked")!.querySelector("a")!.getAttribute("href")]).toEqual([expect.stringContaining("20 satış «Mühasibat uçotu»nda aparılır"), "/accounting/eqaime"])
})

describe("on the card of an invoice", () => {
  const strip = (over = {}) => createElement(EQaimeStrip, { invoice: { id: "a", status: "sent", currency: "AZN", ...over } })
  it("says there is none and leads to it, then shows its number", async () => {
    await open(strip())
    expect([at("eqaime-strip")!.dataset.stage, (at("eqaime-send-go") as HTMLAnchorElement).getAttribute("href")]).toEqual(["none", "/finance/e-qaime/send?ids=a"])
    Object.assign(base.a, { stage: "waits", serial: "MT261200461377" })
    await open(createElement("div", { key: "2" }, strip()))
    expect([text("eqaime-strip"), at("eqaime-open")!.getAttribute("href")]).toEqual([expect.stringContaining("MT261200461377"), "/finance/e-qaime/eq-1"])
  })
  it("asks nothing where it is switched off, for a draft and for one who may not write", async () => {
    state.modules = { finance: true }
    await open(strip())
    state.modules = { finance: true, e_qaime_send: true }
    await open(createElement("div", { key: "2" }, strip({ status: "draft" })))
    state.role = "viewer"
    await open(createElement("div", { key: "3" }, strip()))
    expect([at("eqaime-strip"), vi.mocked(fetch).mock.calls.length]).toEqual([null, 0])
  })
})
