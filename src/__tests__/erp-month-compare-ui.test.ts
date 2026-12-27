// @vitest-environment jsdom
/**
 * «Сходится ли месяц?» as its people see it (ERP card 048; the owner's pictures docs/mockups/erp-month-close): the figures typed beside ours, where a difference may come
 * from, the file with the client's own accounts, the return marked as sent, the tolerance, the signature; the ban that warns. The answers are the real store's on a
 * made-up company; what the base holds is proved in erp-month-compare-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/month", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import MONTHS from "./fixtures/erp-change-ban.json"
import SCENES from "./fixtures/erp-month-compare.json"
import { MonthClosePage } from "@/components/erp/month-close"
import type { MonthAnswer } from "@/components/erp/month-close-state"
import { MonthComparePage } from "@/components/erp/month-compare"
import type { CompareAnswer } from "@/components/erp/month-compare-state"
import { COMPARED_ACCOUNTS, compareRows, needsReason, readTurnovers, readTyped } from "@/lib/erp/month-compare"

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
const month = (name: "closed" | "held") => MONTHS[name] as unknown as MonthAnswer

const show = async (node: ReactNode, locale = "az") => {
  await act(async () => { root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "Asia/Baku", onError }, node)) })
  await settle()
}
const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve() }) }
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (at(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => { at(id)!.click() }); await settle() }
const type = async (id: string, value: string) => {
  const field = at(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const hrefOf = (id: string) => at(id)!.getAttribute("href")
const write = async (id: string, value: string) => {
  const field = at(id) as HTMLTextAreaElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const sent = (method: string) => calls.filter((one) => one.method === method).map((one) => [one.url, one.body])
const again = async () => { await act(async () => { root.unmount() }); root = createRoot(container) }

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

const scene = (name: "said" | "fresh") => structuredClone(SCENES[name]) as unknown as CompareAnswer & { compare: NonNullable<CompareAnswer["compare"]> }
const leave = async (id: string) => { await act(async () => { at(id)!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) }); await settle() }

describe("«Сходится ли месяц?»", () => {
  type Scene = ReturnType<typeof scene>
  const open = async (first: Scene, more: { locale?: string; look?: "sheet"; after?: Scene; file?: object } = {}) => {
    nav.query = "organization=ld&month=2026-11"
    if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
    let now = first
    respond = (call) => {
      if (call.url.endsWith("/file")) return ok(more.file)
      if (call.method === "GET") return ok(now)
      if (more.after) now = more.after
      return ok({ compare: now.compare })
    }
    await show(createElement(MonthComparePage), more.locale ?? "ru")
  }
  const state = (account: string) => text(`state-${account}`)

  it("u4-D-8.1, u4-D-8.2: the five everyone looks at stand first, each beside the figure of the previous program; the rest agree and are folded; a sum leads to its documents", async () => {
    await open(scene("said"))
    expect([calls[0].url, text("compare-title")]).toEqual(["/api/v1/accounting/month/compare?organization=ld&month=2026-11", "Сходится ли ноябрь?"])
    expect([...at("compare-list")!.querySelectorAll("li")].map((row) => row.dataset.testid)).toEqual(["205.01", "211.01", "223.01", "531.01", "521.02"].map((one) => `compare-row-${one}`))
    expect([state("205.01"), state("211.01"), state("531.01").replace(/ /g, " "), text("compare-rest")]).toEqual(["в допуске", "сошлось", "− 2 360,00здесь меньше", "Ещё 7 счетов без разницы"])
    // What is owed is read without a minus.
    expect([(at("said-531.01-closing") as HTMLInputElement).value.replace(/ /g, " "), text("here-521.02")]).toEqual(["2 360,00", "104,40"])
    expect(decodeURIComponent(hrefOf("here-531.01")!)).toContain('/accounting/reports/card?from=2026-11-01&to=2026-11-30&organization=ld&settings={"account":"531.01"}')
    await press("compare-all")
    expect(at("compare-list")!.querySelectorAll("li").length).toBe(12)
  })

  it("a figure is kept when the field is left, on the side of its account; what is not a number waits in its place", async () => {
    await open(scene("fresh"), { after: scene("said") })
    expect(state("531.01")).toBe("нет цифры")
    await type("said-531.01-closing", "2 360,00")
    await leave("said-531.01-closing")
    expect(sent("PUT")).toEqual([["/api/v1/accounting/month/compare", { legalEntityId: "ld", month: "2026-11", rows: [{ account: "531.01", line: "said", opening: null, debit: null, credit: null, closing: "-2360.00" }] }]])
    await type("said-205.01-closing", "много")
    await leave("said-205.01-closing")
    expect([sent("PUT").length, state("205.01"), (at("sign-run") as HTMLButtonElement).disabled]).toEqual([1, "не число", true])
  })

  it("u4-D-8.4: the sum of what is not kept here is written where the difference is explained", async () => {
    await open(scene("said"))
    expect([text("where-531.01").includes("Если здесь их не ведут, впишите сумму отдельно"), at("outside-531.01-closing")]).toEqual([true, null])
    await press("outside-531.01")
    await type("outside-531.01-closing", "2360")
    await leave("outside-531.01-closing")
    expect(sent("PUT")[0][1]).toMatchObject({ rows: [{ account: "531.01", line: "outside", closing: "-2360.00" }] })
  })

  it("u4-D-8.5: the tolerance is said with the day it was set, and a new one is for the next month", async () => {
    await open(scene("said"))
    expect(text("tolerance-said")).toBe("Разница до 5,00 ₼ не считается. Задан 20 октября.")
    await press("tolerance-edit")
    await type("tolerance-sum", "10")
    await press("tolerance-save")
    expect(sent("POST")).toEqual([["/api/v1/accounting/month/compare", { legalEntityId: "ld", month: "2026-11", action: "tolerance", amount: "10" }]])
    await again()
    await open({ ...scene("fresh"), compare: { ...scene("fresh").compare, later: { amount: "5.00", setOn: "2026-12-28" } } })
    expect(text("tolerance-said")).toBe("На этот месяц не задан. Его задают заранее: запишете сейчас, начнёт действовать со следующего месяца. Со следующего месяца: 5,00 ₼.")
  })

  it("u4-D-8.6: the return is marked as sent with its day and sum, changed and taken off", async () => {
    const fresh = scene("fresh")
    fresh.compare.filing = null
    await open(fresh, { after: scene("said") })
    await type("filing-day", "2026-12-18")
    await type("filing-sum", "2 910,00")
    await press("filing-save")
    expect(sent("POST")[0][1]).toEqual({ legalEntityId: "ld", month: "2026-11", action: "filing", filedOn: "2026-12-18", amount: "2910.00" })
    expect(text("filing-said")).toBe("Подана: 104,40 ₼")
    await press("filing-edit")
    await press("filing-off")
    expect(sent("POST")[1][1]).toMatchObject({ action: "filing", filedOn: null, amount: null })
  })

  it("u4-D-8.7: with a difference the signature asks why; signed, it stands green, and a change takes it down", async () => {
    const signed = scene("said")
    signed.compare.signature = { signedBy: "Leyla Məmmədova", signedAt: "2026-12-28T10:00:00", reason: "İdxal burada aparılmır", compared: 9, differences: 1, holds: true }
    await open(scene("said"), { after: signed })
    await press("sign-run")
    expect([sent("POST"), at("sign-reason") !== null, (at("sign-run") as HTMLButtonElement).disabled]).toEqual([[], true, true])
    await write("sign-reason", "İdxal burada aparılmır")
    await press("sign-run")
    expect(sent("POST")[0][1]).toMatchObject({ action: "sign", fingerprint: scene("said").compare.fingerprint, reason: "İdxal burada aparılmır" })
    expect([text("compare-signed").includes("Ноябрь сверен"), text("signed-reason")]).toEqual([true, "İdxal burada aparılmır"])
    await again()
    signed.compare.signature.holds = false
    await open(signed)
    expect(text("sign-void")).toContain("Leyla Məmmədova")
  })

  it("u1-A-38: the file fills the comparison; an account of the client's own is named, and the file is read again", async () => {
    const file = { figures: [{ account: "205.01", opening: null, debit: null, credit: null, closing: "4741.60" }], unknown: [{ account: "531.01.2", name: "İdxal", closing: "-200.00" }] }
    await open(scene("fresh"), { after: scene("said"), file })
    const input = at("compare-file") as HTMLInputElement
    await act(async () => { Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "osv.csv")] }); input.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
    expect(sent("PUT")[0][1]).toMatchObject({ whole: true, rows: [{ account: "205.01", line: "said", closing: "4741.60" }] })
    expect([text("compare-file-read").includes("Из ведомости прочитан 1 счёт"), at("unknown-531.01.2") !== null]).toEqual([true, true])
    await act(async () => { const field = at("name-531.01.2") as HTMLSelectElement; field.value = "531.01"; field.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
    expect([calls.some((one) => one.method === "POST" && one.body?.action === "account" && one.body.theirs === "531.01.2" && one.body.ours === "531.01"), calls.filter((one) => one.url.endsWith("/file")).length]).toEqual([true, 2])
  })

  it("the table has the four figures of each account, and the lines that explain them only where they are (rules D-8.4, D-4.3)", async () => {
    const said = scene("said")
    said.compare.rows.find((row) => row.account === "221.01")!.manual = { opening: "0.00", debit: "40.00", credit: "0.00", closing: "40.00" }
    await open(said, { look: "sheet" })
    expect(["205.01", "221.01", "531.01"].map((one) => [...at(`table-${one}`)!.querySelectorAll("tr")].map((row) => row.querySelectorAll("td")[row.querySelectorAll("td").length - 5].textContent))).toEqual([
      ["Здесь", "В прежней программе", "Разница"], ["Здесь", "из них операции, введенные вручную", "В прежней программе", "Разница"], ["Здесь", "Не ведётся здесь, по прежней программе", "В прежней программе", "Разница"]])
    await type("said-205.01-debit", "3560")
    await leave("said-205.01-debit")
    expect(sent("PUT")[0][1]).toMatchObject({ rows: [{ account: "205.01", debit: "3560.00", closing: "4741.60" }] })
    expect(hrefOf("compare-excel")).toBe("/api/v1/accounting/month/compare/export?month=2026-11&organization=ld")
  })

  it("is only read by whoever does not close the months, and is drawn in every language", async () => {
    for (const [locale, title] of [["az", "Noyabr düz gəlirmi?"], ["ru", "Сходится ли ноябрь?"], ["en", "Does November agree?"]]) {
      await open({ ...scene("said"), mayWrite: false }, { locale })
      expect([text("compare-title"), at("sign-run"), at("sign-chief") !== null, at("compare-file"), (at("said-205.01-closing") as HTMLInputElement).disabled]).toEqual([title, null, true, null, true])
      await again()
    }
  })
})

describe("the ban and the comparison", () => {
  it("u4-D-8.7: a month nobody compared can be banned, with a warning that leads to the comparison; a signed one says so", async () => {
    const closed = month("closed")
    for (const [compared, said] of [[false, "Ноябрь не сверен с прежней программой"], [true, "Ноябрь сверен с прежней программой"]] as const) {
      respond = () => ok({ ...closed, month: { ...closed.month!, compared } })
      await show(createElement(MonthClosePage), "ru")
      expect([text("ban-compared").startsWith(said), hrefOf("ban-compared"), (at("ban-set") as HTMLButtonElement).disabled]).toEqual([true, "/accounting/month/compare?month=2026-11&organization=ld", false])
      await again()
    }
  })
})

describe("the rules of the comparison", () => {
  it("reads what is typed on the side of the account, and a sheet with one pair of columns gives the closing alone", () => {
    expect([readTyped({ side: "owes" }, "closing", "1 770,00"), readTyped({ side: "owes" }, "credit", "5"), readTyped({ side: "has" }, "closing", "−5"), readTyped({ side: "has" }, "closing", " "), readTyped({ side: "has" }, "closing", "x")]).toEqual(["-1770.00", "5.00", "-5.00", "", null])
    expect(readTurnovers([["Hesab", "Debet", "Kredit"], ["223.01", "100,00", ""], ["333.01", "", "7,00"]], [])).toEqual({ figures: [{ account: "223.01", opening: null, debit: null, credit: null, closing: "100.00" }], unknown: [] })
    expect(readTurnovers([["x"]], [])).toEqual({ problem: "noColumns" })
    const empty = compareRows([], [], [], null)
    expect([empty.map((row) => row.account), needsReason(empty)]).toEqual([[...COMPARED_ACCOUNTS], false])
  })
})
