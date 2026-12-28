// @vitest-environment jsdom
/**
 * The balances beside the previous program as their people see them (ERP card 042a; the owner's pictures docs/mockups/erp-opening-check): the figures typed and kept, where each
 * difference is looked for, the VAT somebody decides on, the signature, the trial erased or kept and the work begun. The answers are the real store's on a made-up company;
 * what the server keeps is proved in erp-opening-check-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/settings/opening/check", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-opening-check.json"
import { OpeningCheckPage } from "@/components/erp/opening-check"
import { OpeningStartPage } from "@/components/erp/opening-start"
import { OpeningVatQuestionsPage } from "@/components/erp/opening-vat-questions"
import { totalOf } from "@/lib/erp/opening-balances"
import { checkRows, countRows, readStatement, signingStops, vatQuestions } from "@/lib/erp/opening-check"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/accounting"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const refuse = (code: string, status: number, more: object = {}) => ({ status, body: { code, ...more } })

type State = { check?: object; may?: boolean; sign?: boolean; home?: object; answer?: (call: Call) => { status?: number; body: unknown } | null }
const DIFFERS = SCENE.differs as unknown as OpeningCheck, SIGNED = SCENE.signed as unknown as OpeningCheck
/** A made-up server that keeps the figures it is sent, as the store does; `answer` — what a case says first. */
const server = ({ check = DIFFERS, may = true, sign = true, answer }: State = {}) => {
  let now = check as OpeningCheck
  const read = () => ok({ check: now, mayWrite: may, maySign: sign })
  return (call: Call) => {
    const own = answer?.(call)
    if (own) return own
    const path = new URL(call.url, "http://localhost").pathname.replace(`${API}/opening`, "")
    if (path === "/check" && call.method === "GET") return read()
    if (path === "/check") {
      const { balances } = call.body as { balances: { account: string; name: string; balance: string }[] }
      const said = new Map(balances.map((one) => [one.account, one.balance]))
      const all = [...now.rows, ...now.more.filter((one) => said.has(one.account))]
      const rows = all.map((row) => ({ ...row, old: said.get(row.account) ?? null, difference: totalOf([row.entered, said.has(row.account) ? minus(said.get(row.account)!) : "0"]) }))
      now = { ...now, rows, more: now.more.filter((one) => !said.has(one.account)), others: balances.filter((one) => !all.some((row) => row.account === one.account)), counts: countRows(rows), fingerprint: "b".repeat(64), signature: now.signature && { ...now.signature, holds: false } }
      return read()
    }
    if (path === "/check/file") return ok({ balances: [{ account: "223.01", name: "Bank", balance: "64800.00" }, { account: "111.01", name: "Binalar", balance: "35000.00" }] })
    if (path === "/vat-decision") {
      const { key, decision } = call.body as { key: string; decision: "take" | "filed" | null }
      now = { ...now, questions: now.questions.map((one) => (one.key === key ? { ...one, decision, month: decision === "take" ? "2027-01" : null, authorName: decision ? "Leyla Məmmədova" : "", decidedAt: decision ? "2027-01-04T10:12:00" : "" } : one)) }
      return read()
    }
    if (path === "/sign") { now = { ...now, signature: { signedBy: "Leyla Məmmədova", signedAt: "2027-01-04T10:12:00", reason: (call.body as { reason: string }).reason, compared: now.counts.compared, differences: now.counts.differences, holds: true } }; return read() }
    if (path === "/trial") {
      const asked = call.body as { action: string; erase?: boolean; keepOpening?: boolean }
      const erased = now.trial.total
      now = { ...now, ...(asked.action === "start" ? { state: "live", startedBy: "Leyla Məmmədova", startedAt: "2027-01-04T10:20:00" } : {}), ...(asked.action === "erase" || asked.erase ? { trial: { total: 0, groups: [], earlier: 0 } } : {}), ...(asked.keepOpening === false ? { hasBalances: false, rows: [], total: "0.00", signature: null } : {}) }
      return asked.action === "start" ? read() : ok({ erased })
    }
    return null
  }
}
const minus = (sum: string) => (sum.startsWith("-") ? sum.slice(1) : `-${sum}`)

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = "organization=firm"
  nav.params = {}
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body instanceof FormData ? "file" : init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const again = async () => { await act(async () => root.unmount()); root = createRoot(container) }
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const plain = (id: string) => at(id).textContent!.replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const href = (id: string) => at(id).getAttribute("href")
const check = async (state?: State, locale = "az") => { respond = server(state); await show(createElement(OpeningCheckPage), locale) }
const start = async (state?: State, locale = "az") => { respond = server(state); await show(createElement(OpeningStartPage), locale) }
const questions = async (state?: State, locale = "az") => { respond = server(state); await show(createElement(OpeningVatQuestionsPage), locale) }
const old = (account: string) => at<HTMLInputElement>(`check-old-${account}`).value
const decided = { ...DIFFERS, questions: DIFFERS.questions.map((one) => ({ ...one, decision: "filed" as const, authorName: "Leyla Məmmədova", decidedAt: "2027-01-04T10:12:00" })) }

describe("the rules the screen and the server share", () => {
  const chart = parseSupply(CHART_SUPPLY).map(({ area: _area, ...one }) => ({ id: one.code, supplied: true, ...one })) as Parameters<typeof checkRows>[0]
  it("compares the accounts of the first version, each on its side, and names the rest apart", () => {
    const { rows, others } = checkRows(chart, [{ account: "531.01", debit: "0.00", credit: "100.00" }, { account: "217.АВ", debit: "18.00", credit: "0.00" }], [{ account: "531.01", name: "", balance: "-90.00" }, { account: "221.01", name: "", balance: "5.00" }, { account: "111.01", name: "Binalar", balance: "7.00" }, { account: "20", name: "Ehtiyatlar", balance: "9.00" }])
    expect(rows.map((row) => [row.account, row.side, row.old, row.entered, row.difference])).toEqual([["217.АВ", "has", null, "18.00", "18.00"], ["221.01", "has", "5.00", "0.00", "-5.00"], ["531.01", "owes", "-90.00", "-100.00", "-10.00"]])
    expect(others.map((one) => one.account)).toEqual(["111.01", "20"])
  })
  it("reads the closing balances whatever stands before them, and counts nothing twice", () => {
    const table = [["Dövriyyə-saldo cədvəli"], ["Hesab", "Ad", "Debet", "Kredit", "Debet", "Kredit"], ["22", "", "1", "", "10", ""], ["221.01", "Kassa", "1", "", "10,50", ""], ["531.01 Təchizatçılar", "", "", "3", "", "(7)"], ["Yekun", "", "", "", "10,50", "7"]]
    expect(readStatement(table)).toEqual({ balances: [{ account: "221.01", name: "Kassa", balance: "10.50" }, { account: "531.01", name: "Təchizatçılar", balance: "7.00" }] })
    expect([readStatement([["a"]]), readStatement([["Debet", "Kredit"], ["Yekun", "1"]])]).toEqual([{ problem: "noColumns" }, { problem: "noAccounts" }])
  })
  it("asks about the VAT that is paid and not taken, and not about what the debt itself will bring", () => {
    const row = (settlementDocumentId: string, vat: string) => ({ settlementDocumentId, account: "241.03", vat, counterpartyName: "", paperNumber: "", paperDate: null })
    const asked = (debt: string) => vatQuestions([row("a", "1800.00")], [{ settlementDocumentId: "a", amount: debt }], [], []).map((one) => one.amount)
    expect([asked("11800.00"), asked("5900.00"), asked("0.00")]).toEqual([[], ["900.00"], ["1800.00"]])
    const rows = [{ account: "221.01", name: "", thing: null, side: "has" as const, old: "1.00", entered: "2.00", difference: "1.00" }]
    expect([signingStops(rows, vatQuestions([row("a", "18.00")], [], [], []), "x"), signingStops(rows, [], " "), signingStops(rows, [], "x"), signingStops([], [], "")]).toEqual(["VAT_UNDECIDED", "REASON_REQUIRED", null, null])
  })
})

describe("«Köhnə proqramla tutuşdurma»", () => {
  it("shows each thing in both programs, what agrees and by how much the rest does not, with the way to it", async () => {
    await check()
    expect([plain("check-old-205.01") === "", old("205.01"), plain("check-here-205.01"), plain("check-state-205.01")]).toEqual([true, "48 200,00", "48 200,00", "düz gəlir"])
    expect([plain("check-state-223.01"), plain("check-state-241.03"), old("531.01"), plain("check-here-531.01")]).toEqual(["− 500,00burada azdır", "− 450,00burada azdır", "17 700,00", "17 700,00"])
    expect([at("check-agreement").querySelector("h2")!.textContent, plain("check-hint-223.01").includes("500,00 ₼ çatmır"), href("check-go-223.01")]).toEqual([`${DIFFERS.counts.compared} rəqəmdən ${DIFFERS.counts.agreed} düz gəlir`, true, "/accounting/settings/opening/money?organization=firm"])
    // The VAT is asked about in one line, whatever its account differs by.
    expect([find("check-hint-241.03"), href("check-questions")]).toEqual([null, "/accounting/settings/opening/check/vat?organization=firm"])
    // What the program does not keep yet is folded.
    expect([plain("check-others").includes("daha 2 hesab"), plain("check-others").includes("Binalar")]).toEqual([true, false])
    await press("check-others-open")
    expect(plain("check-others")).toContain("111.01 Binalar35 000,00")
  })

  it("keeps a figure as soon as its field is left; what is not a number waits in its place", async () => {
    await check()
    await type("check-old-223.01", "abc")
    expect([sent("PUT"), plain("check-state-223.01")]).toEqual([undefined, "Rəqəm deyil"])
    await type("check-old-223.01", "64800")
    const { balances } = sent("PUT")!.body as { balances: { account: string; balance: string }[] }
    // The debt keeps its side, and the accounts that are not kept here go with the rest.
    expect(["223.01", "531.01", "111.01"].map((code) => balances.find((one) => one.account === code)?.balance)).toEqual(["64800.00", "-17700.00", "35000.00"])
    expect([plain("check-state-223.01"), plain("check-saving")]).toEqual(["düz gəlir", "Yadda saxlanıldı"])
    // An account that was not there is added by its name.
    await press("check-add")
    await press("check-add-243.01")
    await type("check-old-243.01", "10")
    expect([plain("check-state-243.01"), (sent("PUT")!.body as { balances: { account: string; balance: string }[] }).balances.find((one) => one.account === "243.01")?.balance]).toEqual(["− 10,00burada azdır", "10.00"])
  })

  it("is signed only when the VAT is decided, and with a difference only when it is said why", async () => {
    await check()
    expect([at<HTMLButtonElement>("check-sign").disabled, plain("check-stop").includes("ƏDV")]).toEqual([true, true])
    await again()
    await check({ check: decided })
    await press("check-sign")
    expect([sent(), at<HTMLButtonElement>("check-sign").disabled]).toEqual([undefined, true])
    const field = at<HTMLTextAreaElement>("check-reason")
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Bank düzəldəcək"); field.dispatchEvent(new Event("input", { bubbles: true })) })
    await press("check-sign")
    expect(sent()!.body).toEqual({ legalEntityId: "firm", fingerprint: DIFFERS.fingerprint, reason: "Bank düzəldəcək" })
    expect([plain("check-signed").includes("Leyla Məmmədova"), plain("check-signed").includes("4 yanvar"), plain("check-signed-reason").includes("Bank düzəldəcək"), href("check-next"), href("check-print")]).toEqual([true, true, true, "/accounting/settings/opening/start?organization=firm", "/api/v1/accounting/opening/check/export?organization=firm"])
    // A figure changed under the signature takes it away, and the screen says whose it was.
    await type("check-old-223.01", "1")
    expect([find("check-signed"), plain("check-void").includes("Leyla Məmmədova")]).toEqual([null, true])
  })

  it("the press right after the last figure is not lost: the signature waits until it is kept, and signs that", async () => {
    const last = SIGNED.rows.find((row) => row.account === "223.01")!
    const rows = SIGNED.rows.map((row) => (row === last ? { ...row, old: null } : row))
    await check({ check: { ...decided, rows, counts: countRows(rows), others: [], questions: [] } })
    const answers = globalThis.fetch
    let kept = () => {}
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { if (init?.method === "PUT") await new Promise<void>((resolve) => { kept = resolve }); return answers(url, init) }))
    await type("check-old-223.01", last.old!)
    await press("check-sign")
    expect(sent()).toBeUndefined()
    await act(async () => kept())
    for (let turn = 0; turn < 3; turn += 1) await settle(5)
    expect(calls.slice(-2).map((one) => one.method)).toEqual(["PUT", "POST"])
    expect([(sent()!.body as { fingerprint: string }).fingerprint, find("check-signed") !== null]).toEqual(["b".repeat(64), true])
  })

  it("what changed meanwhile is said and read again; a draft and a reader do not sign", async () => {
    await check({ check: { ...decided, rows: SIGNED.rows, counts: SIGNED.counts, others: [], questions: [] }, answer: (call) => (call.url.endsWith("/opening/sign") ? refuse("BALANCES_CHANGED", 409) : null) })
    const reads = calls.length
    await press("check-sign")
    expect([plain("opening-failed").includes("dəyişib"), calls.slice(reads).map((one) => one.method)]).toEqual([true, ["POST", "GET"]])
    await again()
    await check({ check: { ...decided, drafts: 2 } })
    expect([plain("check-stop").includes("2 bölmə"), at<HTMLButtonElement>("check-sign").disabled]).toEqual([true, true])
    await again()
    await check({ may: false, sign: false })
    expect([find("check-sign"), find("check-file"), find("check-add"), at<HTMLInputElement>("check-old-223.01").disabled, plain("check-chief").includes("Baş mühasib")]).toEqual([null, null, null, true, true])
  })

  it("the turnover sheet fills the figures; a wrong file says what it lacks", async () => {
    const pick = async () => { const input = at<HTMLInputElement>("check-file"); Object.defineProperty(input, "files", { value: [new File(["x"], "osv.xlsx")], configurable: true }); await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) }); for (let turn = 0; turn < 4; turn += 1) await settle(5) }
    await check()
    await pick()
    expect([plain("check-file-read"), old("223.01"), old("205.01"), plain("check-state-205.01")]).toEqual(["2 hesab oxundu", "64 800,00", "", "rəqəmi yazın"])
    await again()
    await check({ answer: (call) => (call.url.endsWith("/check/file") ? refuse("STATEMENT_NO_COLUMNS", 400) : null) })
    await pick()
    expect(plain("opening-failed")).toContain("«Debet» və «Kredit»")
  })

  it("«Cədvəl»: the chart's accounts by debit and credit in both programs, with the totals", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    await check()
    expect([at<HTMLInputElement>("sheet-has-223.01").value, at<HTMLInputElement>("sheet-owes-223.01").value, plain("sheet-difference-223.01"), at<HTMLInputElement>("sheet-owes-531.01").value]).toEqual(["65 300,00", "", "−500,00", "17 700,00"])
    expect(plain("sheet-totals").endsWith("−950,00")).toBe(true)
    // The side a person types on is the side it is kept on.
    await type("sheet-owes-223.01", "20")
    expect([(sent("PUT")!.body as { balances: { account: string; balance: string }[] }).balances.find((one) => one.account === "223.01")?.balance, at<HTMLInputElement>("sheet-has-223.01").value]).toEqual(["-20.00", ""])
  })
})

describe("«Bu ƏDV ilə nə edək?»", () => {
  const [paid, gap] = DIFFERS.questions
  it("asks of each sum, says who answered, and takes the answer back", async () => {
    await questions()
    expect([plain(`vat-question-${paid.key}`).includes("qaimə № 198, 9 oktyabr"), plain(`vat-take-${paid.key}`), plain(`vat-filed-${paid.key}`)]).toEqual([true, "Yanvarda əvəzləşdir", "Artıq bəyannamədə verilib"])
    // A difference stands on no invoice: it is found and added, or was filed.
    expect([find(`vat-take-${gap.key}`), href(`vat-invoice-${gap.key}`), plain(`vat-question-${gap.key}`).includes("450,00 ₼")]).toEqual([null, "/accounting/settings/opening/suppliers?organization=firm", true])
    await press(`vat-take-${paid.key}`)
    expect([sent()!.body, plain(`vat-said-${paid.key}`), find("vat-done")]).toEqual([{ legalEntityId: "firm", key: paid.key, amount: "720.00", decision: "take" }, "Qərar: Leyla Məmmədova, 4 yanvar · Geri götür", null])
    await press(`vat-undo-${paid.key}`)
    expect((sent()!.body as { decision: null }).decision).toBeNull()
    await press(`vat-filed-${paid.key}`)
    await press(`vat-filed-${gap.key}`)
    expect(href("vat-done")).toBe("/accounting/settings/opening/check?organization=firm")
  })
  it("a sum entered beyond the previous program is corrected or left; whoever does not decide only reads", async () => {
    await questions({ sign: false, check: { ...DIFFERS, questions: [{ ...gap, amount: "-60.00", old: "840.00", entered: "900.00" }] } }, "ru")
    expect([plain(`vat-invoice-${gap.key}`), plain(`vat-filed-${gap.key}`), at<HTMLButtonElement>(`vat-filed-${gap.key}`).disabled]).toEqual(["Исправить накладные", "Оставить как внесли", true])
    await again()
    await questions({ check: { ...DIFFERS, questions: [] } })
    expect(plain("vat-none")).toContain("Belə məbləğ yoxdur")
  })
})

describe("«İşə başlayın»", () => {
  it("nothing is chosen beforehand; what goes and what stays is counted before the press, and the press is asked once more", async () => {
    await start({ check: SIGNED })
    expect([plain("trial-receipts"), plain("trial-money"), at<HTMLButtonElement>("start-press").disabled, find("start-goes"), plain("start-note").includes("seçin")]).toEqual(["3gəliş", "1ödəniş", true, null, true])
    await press("start-erase")
    expect([plain("start-goes").includes("4 sənəd"), plain("start-stays").includes("31 dekabr üçün qalıqlar"), plain("start-stays").includes("148 mal, 36 şirkət, 5 müqavilə"), plain("start-press")]).toEqual([true, true, true, "Sil və işə başla"])
    await press("start-press")
    expect([sent(), plain("start-sure").includes("4 sənədi silib")]).toEqual([undefined, true])
    await press("start-no")
    expect(find("start-sure")).toBeNull()
    await press("start-press")
    await press("start-yes")
    expect(sent()!.body).toEqual({ legalEntityId: "firm", action: "start", erase: true, seen: 4 })
    expect([plain("start-working").includes("1 yanvar 2027 tarixindən işləyirik"), href("work-receipt"), find("start-begin"), find("document-steps")]).toEqual([true, "/warehouse/receipts/new", null, null])
  })

  it("the trial kept: a document before the first day is warned about", async () => {
    await start({ check: { ...SIGNED, trial: { ...SIGNED.trial, earlier: 1 } } })
    await press("start-keep")
    expect([plain("start-earlier").includes("1 sənəd"), plain("start-stays").includes("4 öyrənmə vaxtı yaranan sənəd"), plain("start-press")]).toEqual([true, true, "İşə başla"])
    await press("start-press")
    await press("start-yes")
    expect((sent()!.body as { erase: boolean }).erase).toBe(false)
  })

  it("without a signature it does not begin; the trial is erased without beginning, with the balances or without them", async () => {
    await start({ check: { ...SIGNED, signature: null } })
    await press("start-erase")
    expect([at<HTMLButtonElement>("start-press").disabled, plain("start-note").includes("imzalayın"), href("start-checked-go")]).toEqual([true, true, "/accounting/settings/opening/check?organization=firm"])
    await press("start-more")
    await press("erase-trial")
    expect(plain("start-sure")).toContain("Başlanğıc qalıqlar qalacaq")
    await press("start-yes")
    expect([sent()!.body, plain("start-no-trial").includes("Sınaq sənədi yoxdur")]).toEqual([{ action: "erase", legalEntityId: "firm", keepOpening: true, seen: 4 }, true])
    await press("start-more")
    if (!find("erase-all")) await press("start-more")
    await press("erase-all")
    expect(plain("start-sure")).toContain("Hamısını silək: yazdığınız qalıqlar?")
    await press("start-yes")
    expect([(sent()!.body as { keepOpening: boolean }).keepOpening, plain("start-balances").includes("Hələ qalıq yoxdur")]).toEqual([false, true])
  })

  it("the accountant sees it and presses nothing; without the day it is chosen first", async () => {
    await start({ check: SIGNED, sign: false })
    expect([find("start-press"), find("start-more"), at<HTMLButtonElement>("start-erase").disabled, plain("start-chief").includes("baş mühasib")]).toEqual([null, null, true, true])
    await again()
    await start({ answer: () => refuse("OPENING_DAY_REQUIRED", 409) })
    expect(at("start-no-day").querySelector("a")!.getAttribute("href")).toBe("/accounting/settings/opening?organization=firm")
  })
})

it("speaks three languages: no word is missing on any of the screens", async () => {
  for (const locale of ["az", "ru", "en"]) {
    for (const scene of [DIFFERS, SIGNED, { ...SIGNED, state: "live" as const, startedBy: "Leyla", startedAt: "2027-01-04T10:20:00" }]) {
      for (const page of [OpeningCheckPage, OpeningVatQuestionsPage, OpeningStartPage]) {
        respond = server({ check: scene })
        await show(createElement(page), locale)
        expect(container.textContent!.length).toBeGreaterThan(100)
        await again()
      }
    }
  }
})
