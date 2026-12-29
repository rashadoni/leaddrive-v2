// @vitest-environment jsdom
/**
 * «Всё ли в учёте в порядке?» as its people see it (ERP card 048, rules D-7.12–D-7.15): what the last run found with one button to each place, the groups, the list of
 * what is asked, the night switch, and the program's own form. The answer is the real store's on a made-up company; what the base holds is proved in
 * erp-express-check-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/reports/express", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-express-check.json"
import { ExpressCheckPage } from "@/components/erp/express-check"
import type { ExpressAnswer } from "@/components/erp/express-check-state"
import { closedAccounts, EXPRESS_GROUPS, EXPRESS_KEYS, foundFirst, isMissed, isOddPair, monthToCheck, newlyFound, openingWhole, rightSides, type ExpressKey, type ExpressResult } from "@/lib/erp/express-check"
import { expressFoundNotice, expressMissedNotice } from "@/lib/notifications/crm-notice-text"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
type Answer = { status?: number; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => Answer | Promise<Answer>
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown) => ({ body: { success: true, data } })

const show = async (node: ReactNode, locale = "az") => {
  await act(async () => { root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "Asia/Baku", onError }, node)) })
  await settle()
}
const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve() }) }
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (at(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => { at(id)!.click() }); await settle() }
const hrefOf = (id: string) => at(id)!.getAttribute("href")
const sent = (method: string) => calls.filter((one) => one.method === method).map((one) => [one.url, one.body])

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  calls = []
  nav.query = ""
  nav.pushed = []
  window.localStorage.clear()
  session.user = { id: "u", role: "admin", modules: { accounting: true, warehouse: true } }
  onError.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url: String(url), body: typeof init?.body === "string" ? JSON.parse(init.body) : null }
    calls.push(call)
    const { status = 200, body } = await respond(call)
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  }))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  expect(onError.mock.calls.map(([error]) => String(error))).toEqual([])
})

type Scene = ExpressAnswer & { express: NonNullable<ExpressAnswer["express"]> & { run: NonNullable<NonNullable<ExpressAnswer["express"]>["run"]> } }
const scene = (change: (one: Scene) => void = () => {}): Scene => { const one = structuredClone(SCENE) as unknown as Scene; change(one); return one }
const found = (key: ExpressKey, more: Partial<ExpressResult>): ExpressResult => ({ key, state: "look", count: 1, sum: null, day: null, note: "", places: [], ...more })
const set = (one: Scene, ...results: ExpressResult[]) => { one.express.run.results = one.express.run.results.map((old) => results.find((next) => next.key === old.key) ?? { ...old, state: "fine", count: 0, sum: null, day: null, places: [] }) }

describe("«Всё ли в учёте в порядке?»", () => {
  const open = async (first: ExpressAnswer, more: { locale?: string; look?: "sheet"; answer?: (call: Call) => Answer | undefined } = {}) => {
    nav.query = "organization=ld&month=2026-11"
    if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
    respond = (call) => more.answer?.(call) ?? ok(first)
    await show(createElement(ExpressCheckPage), more.locale ?? "ru")
  }

  it("u4-D-7.12: what was found stands first, each place with one button to where it is put right; the rest is folded into one line", async () => {
    await open(scene())
    expect(calls[0].url).toBe("/api/v1/accounting/reports/express?organization=ld&month=2026-11")
    expect([text("express-title"), text("express-count"), text("express-when")]).toEqual(["Всё ли в учёте в порядке?", "6", "Проверено сегодня, 03:10, ночью"])
    expect(["signers", "sides", "drafts", "eqaime", "money", "vat"].map((key) => hrefOf(`express-go-${key}`))).toEqual([
      "/accounting/settings/organizations/ld", expect.stringContaining("/accounting/reports/account?from=2026-11-01&to=2026-11-30&organization=ld"), null, "/accounting/eqaime?organization=ld",
      "/accounting/month/money?organization=ld&month=2026-11", "/accounting/vat?organization=ld&month=2026-11",
    ])
    expect([text("express-signers"), text("express-sides"), text("express-money"), text("express-vat")]).toEqual([
      "Не названы: главный бухгалтер, кассирИмён не будет в кассовой книге и на печатных документахВписать", "Долг поставщику стоит с минусомKofe İdxal MMC, 354,00 ₼: похоже, переплатилиОткрыть счёт",
      "Банк не сходится с выпискойЗдесь на 120,00 ₼ меньшеСверить", "НДС ждёт зачёта: 540,00 ₼На столько меньше платить в бюджет за месяцЗачесть",
    ])
    // Documents have no page of their own: they open under the line.
    expect(at("express-places-drafts")).toBeNull()
    await press("express-go-drafts")
    expect([...at("express-places-drafts")!.querySelectorAll("a")].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/surpluses/doc-2", "/warehouse/surpluses/doc-3", "/warehouse/sales/doc-4", "/warehouse/surpluses/doc-5"])
    expect(at("express-fine")).toBeNull()
    await press("express-fine-show")
    expect([at("express-fine")!.children.length, text("express-fine-chart"), text("express-fine-invoices")]).toEqual([12, "План счетов полный", "Оплаты счетов совпадают с долгамиПродаж по счетам клиентам не было"])
    expect((["policy", "state", "own", "later"] as const).map((key) => text(`express-shelf-${key}`).match(/(\d из \d|—)$/)![0])).toEqual(["3 из 4", "4 из 5", "5 из 9", "—"])
  })

  it("u4-D-7.12: «Проверить» asks again for the month on the screen; without a run the page says so, and a person who only reads has no button", async () => {
    const clean = scene((one) => { set(one); one.express.run.night = false; one.express.run.authorName = "Aysel"; one.express.run.old = false })
    await open(scene((one) => { (one.express as { run: unknown }).run = null }), { answer: (call) => (call.method === "POST" ? ok({ express: clean.express }) : undefined) })
    expect([text("express-found").startsWith("Ноябрь 2026 ещё не проверяли"), at("express-questions")!.querySelectorAll("li").length, text("express-shelf-policy").endsWith("—"), at("express-count")]).toEqual([true, EXPRESS_KEYS.length, true, null])
    await press("express-run")
    expect(sent("POST")).toEqual([["/api/v1/accounting/reports/express", { legalEntityId: "ld", month: "2026-11" }]])
    expect([text("express-when"), at("express-found")!.querySelectorAll("li").length]).toEqual(["Проверено сегодня, 03:10, Aysel", 0])
    await act(async () => { root.unmount() }); root = createRoot(container)
    await open(scene((one) => { one.mayRun = false; one.mayNight = false }))
    expect([at("express-run"), at("express-choose"), at("express-read-only") !== null, at("express-nightly")!.hasAttribute("disabled")]).toEqual([null, null, true, true])
  })

  it("u4-D-7.12: what is not wanted is taken off the list and leaves the screen at once; a refusal is said in words", async () => {
    let refuse = false
    await open(scene(), { answer: (call) => (call.method === "PUT" ? (refuse ? { status: 403, body: { error: "Forbidden", code: "FORBIDDEN" } } : ok({ settings: { skipped: call.body!.skipped ?? [], nightly: call.body!.nightly ?? false } })) : undefined) })
    expect(at("express-list")).toBeNull()
    await press("express-choose")
    expect(at("express-list")!.querySelectorAll("input:checked").length).toBe(EXPRESS_KEYS.length)
    await press("express-ask-vat")
    expect([sent("PUT"), at("express-vat"), text("express-count")]).toEqual([[["/api/v1/accounting/reports/express", { skipped: ["vat"] }]], null, "5"])
    await press("express-chosen")
    expect(at("express-list")).toBeNull()
    refuse = true
    await press("express-nightly")
    expect([at("express-nightly")!.getAttribute("aria-checked"), /[а-я]/.test(container.querySelector("[role=alert]")?.textContent ?? "")]).toEqual(["false", true])
  })

  it("u4-D-7.13: «Таблица» is the form of the program: its groups in its order, ours the last, the errors of each check under it and what each controls", async () => {
    await open(scene(), { look: "sheet" })
    expect(text("express-title")).toBe("Экспресс-проверка ведения учета")
    expect([...container.querySelectorAll("[data-testid^=express-group-] h3")].map((one) => one.textContent)).toEqual([
      "Положения учетной политики", "Анализ состояния бухгалтерского учета", "Операции по кассе", "Ведение книги продаж по налогу на добавленную стоимость", "Ведение книги покупок по налогу на добавленную стоимость", "Проверки LeadDrive CRM",
    ])
    expect([...container.querySelectorAll("[data-testid^=express-row-]")].map((one) => one.getAttribute("data-testid")!.slice("express-row-".length))).toEqual(Object.values(EXPRESS_GROUPS).flat())
    expect([text("express-row-policy"), at("express-row-drafts")!.dataset.state, text("express-row-drafts").includes("Обнаружено ошибок: 4")]).toEqual(["Наличие учетной политики организацииОшибок не обнаружено", "look", true])
    await press("express-settings")
    expect(text("express-subject")).toBe("Есть ли у организации учётная политика на этот месяц и выбран ли в ней счёт НДС.")
    await act(async () => { at("express-sheet-ask-toClose")!.focus() })
    expect(text("express-subject")).toContain("711, 712 и 721")
  })

  it("u4-D-7.13: the judges: an account to be closed, the side of a balance, an odd pair, balances nobody has signed", () => {
    const row = (code: string, balance: string, kind: "A" | "P" | "AP" = "A", party = "") => ({ code, name: code, kind, balance, party })
    expect(closedAccounts([row("711.01", "0.00"), row("721.05", "250.00"), row("731.10", "40.00")]).places.map((one) => [one.id, one.sum])).toEqual([["721.05", "250.00"]])
    expect([["531.01", "611.10"], ["601.01.1", "731.10"], ["801", "721.05"], ["221", "221"], ["000", "531.01"], ["000", "301.09"], ["343", "000"]].map(([debit, credit]) => isOddPair({ debit, credit }))).toEqual([false, true, false, true, true, false, false])
    expect([openingWhole({ chosen: false, signed: false, drafts: [] }), openingWhole({ chosen: true, signed: false, drafts: [] }), openingWhole({ chosen: true, signed: true, drafts: [] })].map((one) => [one.state, one.note])).toEqual([["fine", "none"], ["look", "unsigned"], ["fine", ""]])
    // A debt that hides in another's: each counterparty by itself. What may stand on either side, and what takes off the revenue, is no fault.
    const sides = rightSides([row("531.01", "-1000.00", "P", "LD Bir"), row("531.01", "354.00", "P", "LD İki"), row("217", "-5.00", "AP"), row("602", "12.00", "P"), row("221.01", "0.00")])
    expect([sides.count, sides.note, sides.places.map((one) => [one.name, one.sum])]).toEqual([1, "supplier", [["LD İki", "354.00"]]])
  })

  it("u4-D-7.14: the night is one switch; a night that did not come is said; what is told is only what is new", async () => {
    await open(scene((one) => { one.express.settings.nightly = true; one.express.missed = true }), { answer: (call) => (call.method === "PUT" ? ok({ settings: { skipped: [], nightly: call.body!.nightly } }) : undefined) })
    expect([at("express-nightly")!.getAttribute("aria-checked"), text("express-missed").length > 0]).toEqual(["true", true])
    await press("express-nightly")
    expect([sent("PUT"), at("express-nightly")!.getAttribute("aria-checked"), at("express-missed")]).toEqual([[["/api/v1/accounting/reports/express", { nightly: false }]], "false", null])
    // Drafts come and go every day: they are told of when there were none, not each time there is one more.
    const drafts = (count: number) => found("drafts", { count })
    expect([newlyFound([drafts(2)], null), newlyFound([drafts(3)], [drafts(2)]), newlyFound([drafts(3), found("vat", {})], [drafts(2), { ...found("vat", {}), state: "fine" }])]).toEqual([["drafts"], [], ["vat"]])
    const now = new Date("2026-12-08T06:00:00Z"), hours = (count: number) => new Date(now.getTime() - count * 3_600_000)
    expect([isMissed(now, hours(200), hours(5)), isMissed(now, hours(200), hours(30)), isMissed(now, hours(5), null), isMissed(now, null, null)]).toEqual([false, true, false, false])
    expect(foundFirst([drafts(1), found("books", { state: "error" })]).map((one) => one.key)).toEqual(["books", "drafts"])
    expect([monthToCheck("2026-12-05", true), monthToCheck("2026-12-21", true), monthToCheck("2026-12-05", false)]).toEqual(["2026-11", "2026-12", "2026-12"])
  })

  it("u4-D-7.14: the notice names the organization, the month and how many are new", () => {
    const said = (["az", "ru", "en"] as const).map((locale) => expressFoundNotice({ organization: "Nur MMC", month: "2026-11", count: 3 })(locale).message)
    expect(said).toEqual(["Nur MMC, noyabr 2026. Yeni tapılan: 3. Nəyi düzəltmək lazım olduğu orada yazılıb.", "Nur MMC, ноябрь 2026. Новых находок: 3. Там же написано, что исправить.", "Nur MMC, November 2026. New: 3. It says there what to put right."])
    expect(expressMissedNotice({ organization: "Nur MMC", last: "2026-11-26" })("ru").message).toBe("Nur MMC. Последний раз проверяли 26 ноября. Откройте и нажмите «Проверить».")
  })

  it("u4-D-7.15: an invoice of the CRM paid not as in the books names both sides, and opens where «Финансы» are", async () => {
    const odd = scene((one) => set(one, found("invoices", { sum: "120.00", note: "crm", places: [{ kind: "invoice", id: "inv", number: "INV-7", date: "2026-11-08", name: "Kafe Nar MMC", sum: "120.00" }] })))
    session.user = { ...session.user, modules: { accounting: true, warehouse: true, finance: true } }
    await open(odd)
    expect([hrefOf("express-go-invoices"), text("express-invoices").includes("INV-7"), text("express-invoices").includes("120,00 ₼")]).toEqual(["/invoices/inv", true, true])
    await act(async () => { root.unmount() }); root = createRoot(container)
    session.user = { ...session.user, modules: { accounting: true, warehouse: true } }
    await open(odd, { locale: "az" })
    // No «Финансы»: the invoice is named, not opened.
    await press("express-go-invoices")
    expect([at("express-places-invoices")!.querySelectorAll("a").length, text("express-places-invoices").includes("INV-7")]).toEqual([0, true])
  })
})
