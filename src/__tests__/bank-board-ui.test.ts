// @vitest-environment jsdom
/**
 * «Bank» on the real screen with the real Azerbaijani words (owner 2026-12-27, docs/mockups/finance-bank — «Давай, строй»):
 * what the CRM found is confirmed at one press, the rest is asked one by one, every answer can be taken back, every payment
 * stands in one list, and the accounts, the cash desk and the statements are beside. What the server answers is
 * bank-statements-postgres.test.ts and finance-panel-postgres.test.ts.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import az from "../../messages/az.json"
import type { MoneyRow } from "@/lib/finance/money/money"
import type { MoneyList } from "@/lib/finance/money/store"
import type { BankData, BankLine } from "@/lib/finance/types"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin", modules: {} as Record<string, boolean> } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
// The address is the state of the screen: what it writes is what it reads.
vi.mock("next/navigation", async () => {
  const { useEffect, useState } = await import("react")
  return {
    useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/finance/bank",
    useSearchParams: () => {
      const [query, setQuery] = useState(() => window.location.search)
      useEffect(() => { const read = () => setQuery(window.location.search); window.addEventListener("address", read); return () => window.removeEventListener("address", read) }, [])
      return new URLSearchParams(query)
    },
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const said = vi.hoisted(() => [] as { text: string; action?: { label: string; onClick: () => void } }[])
vi.mock("sonner", () => { const say = (text: string, options?: { action?: { label: string; onClick: () => void } }) => { said.push({ text: text.replace(/\s+/g, " "), action: options?.action }) }; return { toast: { error: say, success: say, warning: say } } })

import { BankBoard } from "@/components/finance/bank/bank-board"

const w = az.bankBoard
/** A day of another year is written with its year: the page is read on the day its answers are of. */
const NOW = new Date("2026-12-28T08:00:00.000Z")
const recent = new Date(NOW.getTime() - 86_400_000).toISOString().slice(0, 10)
const line = (id: string, over: Partial<BankLine> = {}): BankLine => ({
  id, bankAccountId: "a1", bookedAt: "2026-12-28", direction: "in", amount: 1000, currency: "AZN", counterpartyName: `Şirkət ${id}`, counterpartyTaxId: null, counterpartyAccount: null, purpose: `Təyinat ${id}`, bankReference: null,
  status: "new", outcome: null, category: null, decidedAt: null, decidedWith: null, sure: false, remembered: null, suggestions: [], ...over,
})
const pays = (kind: "invoice" | "bill" | "billPayment", id: string, amount: number, reasons: BankLine["suggestions"][number]["reasons"]): BankLine["suggestions"] => [{ kind, id, score: 90, reasons, candidate: { kind, id, number: `№-${id}`, party: `Tərəf ${id}`, amount, currency: "AZN", day: null, about: "Xidmət" } }]
const SURE1 = line("s1", { sure: true, suggestions: pays("invoice", "i1", 1000, ["number", "amount"]) })
const SURE2 = line("s2", { sure: true, direction: "out", amount: 590, suggestions: pays("billPayment", "p2", 590, ["amount", "day"]) })
const PART = line("q1", { suggestions: pays("invoice", "i5", 3500, ["name"]) })
const FEE = line("q2", { direction: "out", amount: 12.4, counterpartyName: null, purpose: "Xidmət haqqı", remembered: { category: "fee", on: "2026-11-28" } })
const DARK = line("q3", { direction: "out", amount: 2300 })
const account = (id: string, over: Partial<BankData["accounts"][number]> = {}): BankData["accounts"][number] => ({ id, accountName: `Hesab ${id}`, bankName: "Nümunə Bank", accountNumber: `AZ21-${id}`, currency: "AZN", isDefault: id === "a1", balance: 13000, amount: 12740, balanceOn: recent, waiting: 0, inBooks: false, ...over } as BankData["accounts"][number])
const bank = (over: Partial<BankData> = {}): BankData => ({
  accounts: [account("a1"), account("a2", { currency: "USD", balance: 3400, amount: 3400, balanceOn: "2026-01-09" })], desk: { amount: 1320, currency: "AZN", countedAt: "2026-12-20T09:00:00.000Z", counted: 1170, inBooks: false }, books: null,
  statements: [{ id: "st1", bankAccountId: "a1", fileName: "dekabr.xlsx", format: "table", periodFrom: "2026-12-01", periodTo: "2026-12-28", lineCount: 41, addedCount: 9, uploadedAt: "2026-12-28T08:00:00.000Z", deletable: true } as BankData["statements"][number]],
  lines: [SURE1, PART, SURE2, FEE, DARK], ...over,
})
const row = (key: string, amount: number, over: Partial<MoneyRow> = {}): MoneyRow => ({ key, on: "2026-12-28", amount, currency: "AZN", who: `Kim ${key}`, what: `Nə ${key}`, doc: null, category: null, account: "a1", state: "bank", counted: true, line: null, by: "Aynur", undo: null, books: null, ...over })
const list = (over: Partial<MoneyList> = {}): MoneyList => ({
  today: "2026-12-28", period: "2026-12", periods: ["2026-12", "2026-11", "2026-10", "2026-09", "2026"], currency: "AZN", currencies: ["AZN", "USD"],
  accounts: [{ id: "a1", name: "Hesab a1", currency: "AZN" }, { id: "a2", name: "Hesab a2", currency: "USD" }, { id: "cash", name: null, currency: "AZN" }], figures: { came: 1000, went: 1830, left: -830 }, missing: 1, take: 0, total: 5,
  rows: [
    row("new", 1000, { state: "new", category: "bank:new", line: { id: "q1", sure: false }, by: null }),
    row("sure", -590, { state: "new", category: "bank:new", line: { id: "s2", sure: true }, by: null }),
    row("gone", -1240, { on: "2026-12-27", state: "missing", account: null, doc: { kind: "bill", number: "YL-1", href: "/finance/pay/bill-7" }, undo: { kind: "billPayment", id: "p7", of: "b7" } }),
    row("own", -500, { on: "2026-12-16", who: null, category: "bank:transfer", counted: false, undo: { kind: "line", id: "l9" } }),
    row("nodate", 300, { on: "2026-12-16", state: "nodate", account: null, by: null }),
  ], ...over,
})

let container: HTMLDivElement
let root: Root
let answers: Record<string, unknown>
let sent: { method: string; path: string; body: unknown }[]
let asked: string[]
let refuse: { path: string; code: string } | null
const pushState = window.history.pushState.bind(window.history)
const replaceState = window.history.replaceState.bind(window.history)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  pushState(null, "", "/finance/bank")
  window.history.pushState = (...args) => { pushState(...args); window.dispatchEvent(new Event("address")) }
  window.history.replaceState = (...args) => { replaceState(...args); window.dispatchEvent(new Event("address")) }
  sent = []; asked = []; refuse = null; said.length = 0; session.data.user.role = "admin"; session.data.user.modules = {}
  answers = {
    "GET /api/finance/envelopes/asks": [], "GET /api/finance/bank": bank(), "GET /api/finance/money": list(), "GET /api/finance/bank/expenses": { findings: [], regular: [], read: true }, "GET /api/finance/bank/lines/q1/choices": [PART.suggestions[0].candidate, { kind: "invoice", id: "i8", number: "INV-8", party: "Başqa MMC", amount: 1000, currency: "AZN", day: null, about: null }],
    "GET /api/finance/bank-accounts": [{ id: "a1", accountName: "Hesab a1", bankName: "Nümunə Bank", accountNumber: "AZ21-a1", currency: "AZN", isDefault: true, isActive: true }, { id: "a9", accountName: "Köhnə", bankName: "Başqa Bank", currency: "AZN", isDefault: false, isActive: false }],
    "POST /api/finance/bank/lines/sure": { done: 1, confirmed: ["s1"], skipped: [] },
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    if (method === "GET") asked.push(url.pathname + url.search)
    else sent.push({ method, path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body instanceof FormData ? Object.fromEntries(init.body as never) : null })
    if (refuse && url.pathname === refuse.path && method !== "GET") return new Response(JSON.stringify({ error: "refused", code: refuse.code }), { status: 409 })
    return new Response(JSON.stringify({ data: answers[`${method} ${url.pathname}`] ?? null }), { status: 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
})
afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { root.unmount() })
  container.remove()
  document.body.innerHTML = ""
  window.history.pushState = pushState
  window.history.replaceState = replaceState
  vi.unstubAllGlobals()
})

const settle = async () => { for (let turn = 0; turn < 6; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
const show = async (address = "/finance/bank") => {
  replaceState(null, "", address)
  root = createRoot(container)
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(BankBoard))) })
  await settle()
}
const find = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const press = async (target: Element | null | undefined) => { expect(target).toBeTruthy(); await act(async () => { (target as HTMLElement).click() }); await settle() }
const type = async (field: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) }) }
const text = (id: string) => find(id)?.textContent?.replace(/\s+/g, " ") ?? ""
const asking = () => find("question")?.getAttribute("data-line")

describe("the band", () => {
  it("says what the statement brought, and what is on every account and in the desk — two currencies never in one sum", async () => {
    await show()
    expect(text("hero-fresh")).toBe("5 yeni əməliyyat")
    expect(text("hero-check")).toContain("2")
    expect(text("hero-answer")).toContain("3")
    expect(text("hero-total")).toBe("14 060,00 ₼ + 3 400,00 $")
    // a statement of January does not say what is there today
    expect(text("hero-account-a2")).toContain("köhnədir")
    expect(text("hero-account-a1")).toContain("sonra yazılanlar da nəzərə alınıb")
    expect(text("hero-account-cash")).toContain("20 dekabr sayılıb")
  })

  it("confirms what the CRM found at one press; the one unticked is asked about instead", async () => {
    await show()
    await press(find("hero-check"))
    expect(all("pick-line").map((one) => one.textContent!.replace(/\s+/g, " "))).toEqual([expect.stringContaining("Hesab-faktura №-i1: nömrə təyinatda yazılıb, məbləğ eynidir"), expect.stringContaining("Əllə yazılmış ödəniş №-p2: məbləğ eynidir, gün eynidir")])
    await press(all("pick-line")[1].querySelector("input"))
    answers["GET /api/finance/bank"] = bank({ lines: [PART, SURE2, FEE, DARK] })
    await press(find("pick-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/finance/bank/lines/sure", body: { lineIds: ["s1"] } }])
    expect(said[0].text).toBe("1 əməliyyat təsdiqləndi")
    expect(text("asks-count")).toBe("4")
    expect(find("hero-check")).toBeNull()
    // and the same press can be taken back
    await act(async () => { said[0].action!.onClick() })
    await settle()
    expect(sent[1]).toEqual({ method: "POST", path: "/api/finance/bank/lines/s1/undo", body: null })
  })

  it("the panel's «check» opens what is to be confirmed, and the word leaves the address", async () => {
    await show("/finance/bank?view=questions&check=1")
    expect(find("bank-pick")).toBeTruthy()
    expect(window.location.search).toBe("?view=questions")
  })

  it("with no account at all asks for one first, and offers no upload", async () => {
    answers["GET /api/finance/bank"] = bank({ accounts: [], statements: [], lines: [], desk: null })
    await show()
    expect(find("bank-upload")).toBeNull()
    await press(find("hero-add-account"))
    await press(find("account-save"))
    expect(document.body.textContent).toContain(az.finance.ba.need)
    expect(sent).toEqual([])
  })
})

describe("the questions", () => {
  it("one at a time: the bank's words, the guess with its reasons, and what will be left of the debt", async () => {
    await show()
    expect(asking()).toBe("q1")
    expect(text("question-of")).toBe("Sual 1, cəmi 3")
    expect(text("bank-slip")).toContain("+1 000,00 ₼")
    expect(text("question-guess")).toContain("CRM belə düşünür, çünki ad eynidir.")
    expect(text("question")).toContain("1 000,00 ₼ yazılacaq, 2 500,00 ₼ borc qalacaq.")
    answers["GET /api/finance/bank"] = bank({ lines: [SURE1, SURE2, FEE, DARK] })
    await press(find("question-yes"))
    expect(sent).toEqual([{ method: "POST", path: "/api/finance/bank/lines/q1", body: { kind: "invoice", id: "i5" } }])
    expect(said[0].text).toBe("1 000,00 ₼ yazıldı, 2 500,00 ₼ qaldı")
    expect(asking()).toBe("q2")
  })

  it("remembers what the same movement was called before, and still asks", async () => {
    await show()
    await press(find("question-skip"))
    expect(asking()).toBe("q2")
    expect(sent).toEqual([])
    expect(text("question")).toContain("Yenə «Bank komissiyası»?")
    expect(text("question")).toContain("Əvvəl eyni əməliyyata belə cavab vermisiniz: 28 noyabr.")
    // the remembered answer is not offered a second time among the others
    expect(find("answer-fee")).toBeNull()
    await press(find("question-again"))
    expect(sent[0].body).toEqual({ kind: "other", category: "fee" })
  })

  it("another document is chosen from those the money could pay", async () => {
    await show()
    await press(find("answer-document"))
    expect(all("bank-choice")).toHaveLength(2)
    await press(all("bank-choice")[1])
    expect(sent[0]).toEqual({ method: "POST", path: "/api/finance/bank/lines/q1", body: { kind: "invoice", id: "i8" } })
    expect(said[0].text).toBe(w.ask.wrote)
  })

  it("a refusal is said under the question in words, and the question stays", async () => {
    refuse = { path: "/api/finance/bank/lines/q1", code: "ALREADY_DECIDED" }
    await show()
    await press(find("question-yes"))
    expect(text("question-problem")).toBe(az.finance.bank.refused.ALREADY_DECIDED)
    expect(asking()).toBe("q1")
  })

  it("money that came in is never a salary, money that went out is never an income", async () => {
    await show()
    expect(["income", "refund", "transfer", "salary", "tax", "fee", "expense"].filter((one) => find(`answer-${one}`))).toEqual(["income", "refund", "transfer"])
    await press(all("next-answer")[1])
    expect(asking()).toBe("q3")
    expect(["income", "refund", "transfer", "salary", "tax", "fee", "expense"].filter((one) => find(`answer-${one}`))).toEqual(["transfer", "salary", "tax", "fee", "expense"])
  })

  describe("one transfer for several invoices", () => {
    const owed = (id: string, amount: number, due: string | null, over: object = {}) => ({ kind: "invoice" as const, id, number: `HF-${id}`, party: "Nümunə Mebel MMC", amount, currency: "AZN", day: null, due, about: "Mebel", ...over })
    const DOCS = [owed("101", 300, "2026-11-10"), owed("102", 500, null), owed("103", 400, "2099-01-10")]
    const MANY = line("m1", { amount: 800, counterpartyName: "Nümunə Mebel MMC", split: { why: "numbers", on: ["invoice:101", "invoice:102"], docs: DOCS } })
    const tick = (key: string) => press(document.querySelector(`[data-testid="split-doc"][data-key="${key}"] input`))
    const ticked = () => all("split-doc").filter((one) => one.querySelector("input")!.checked).map((one) => one.getAttribute("data-key"))
    const body = () => (sent.at(-1)!.body as { parts: { id: string; amount: number }[]; rest: string | null })
    const open = async (one: BankLine = MANY, lines: BankLine[] = [one, DARK]) => { answers["GET /api/finance/bank"] = bank({ lines }); await show("/finance/bank?view=questions") }

    it("the invoices are ticked, each says what it gets, and one press writes them all; then everything can be taken back", async () => {
      await open()
      expect(text("split-title")).toBe("Bu pul 2 hesabın ödənişidir?")
      expect(text("split-why")).toBe(w.split.why.numbers)
      expect(ticked()).toEqual(["invoice:101", "invoice:102"])
      expect(all("split-share").map((one) => one.textContent)).toEqual([w.split.whole, w.split.whole])
      expect(text("split-all")).toBe(w.split.all)
      expect(find("split-rest")).toBeNull()
      expect(text("split-save")).toBe("Hə, 2 hesaba yaz")
      await press(find("split-save"))
      expect(sent).toEqual([{ method: "POST", path: "/api/finance/bank/lines/m1", body: { kind: "split", parts: [{ kind: "invoice", id: "101", amount: 300 }, { kind: "invoice", id: "102", amount: 500 }], rest: null } }])
      expect(text("split-done")).toContain("Yazıldı: 2 hesab")
      expect(text("split-done")).toContain("HF-101, Mebel300,00 ₼Ödəniş günü 28 dekabr" + w.split.paid)
      expect(find("question")).toBeNull()
      await press(find("split-undo"))
      expect(sent.at(-1)).toEqual({ method: "POST", path: "/api/finance/bank/lines/m1/undo", body: null })
      expect(said.at(-1)!.text).toBe(w.split.undone)
      expect(asking()).toBe("m1")
    })

    it("a change says what it does: the explanation becomes the person's own, and the last invoice gets only a part", async () => {
      await open()
      await tick("invoice:101")
      expect(text("split-title")).toBe(w.split.titleOne)
      expect(text("split-why")).toBe(w.split.why.hand)
      expect(text("split-left")).toBe("Hələ bölünməyib: 300,00 ₼")
      await tick("invoice:103")
      expect(all("split-share").map((one) => one.textContent!.replace(/\s+/g, " "))).toEqual(["400,00 ₼ yazılır, 100,00 ₼ borc qalır", w.split.whole])
      // The money is over: another one is not ticked in silence.
      await tick("invoice:101")
      expect(ticked()).toEqual(["invoice:102", "invoice:103"])
      expect(text("split-note")).toBe(w.split.spent)
      await press(find("split-save"))
      expect(body().parts.map((one) => [one.id, one.amount]).sort()).toEqual([["102", 400], ["103", 400]])
    })

    it("one due earlier that takes everything leaves no invoice ticked for nothing", async () => {
      await open(line("m1", { amount: 600, split: { why: "oldest", on: ["invoice:102"], docs: [owed("102", 500, null), owed("108", 900, "2026-11-01")] } }))
      await tick("invoice:108")
      expect(ticked()).toEqual(["invoice:108"])
      expect(text("split-note")).toContain("HF-102 üçün pul qalmadı")
    })

    it("money over the invoices is called by its name before anything is written", async () => {
      await open(line("m1", { amount: 1000, split: { why: "over", on: ["invoice:101", "invoice:102"], docs: DOCS.slice(0, 2) } }))
      expect(text("split-rest")).toContain("200,00 ₼ artıq qalır. Bu nədir?")
      await press(find("split-save"))
      expect(sent).toEqual([])
      expect(text("split-rest")).toContain(w.split.restFirst)
      await press(find("split-rest-advance"))
      await press(find("split-save"))
      expect(body()).toMatchObject({ rest: "advance" })
      expect(text("split-done")).toContain(`${w.cat.advance}200,00 ₼${w.split.advanceIn}`)
      await press(find("split-next"))
      expect(asking()).toBe("q3")
    })

    it("another customer's invoice is added by its number; by hand the same is reached from any question", async () => {
      answers["GET /api/finance/bank/lines/q3/choices"] = [owed("7", 2000, null, { kind: "bill", own: true, party: "Tərəf" }), owed("8", 200, null, { kind: "bill", own: false, party: "Başqa MMC" })]
      await show("/finance/bank?view=questions")
      while (asking() !== "q3") await press(find("question-skip"))
      await press(find("answer-many"))
      expect(asked.at(-1)).toBe("/api/finance/bank/lines/q3/choices?many=1")
      expect(text("split-title")).toBe(w.split.titleOut)
      expect(find("split-save")).toBeNull()
      await tick("bill:7")
      await press(find("split-add"))
      await press(find("split-add-one"))
      expect(ticked()).toEqual(["bill:7", "bill:8"])
      expect(find("split-rest-expense")).toBeTruthy()
      expect(text("split-doc")).not.toContain("Başqa MMC")
      expect(all("split-doc")[1].textContent).toContain("(Başqa MMC)")
      await press(find("split-back"))
      expect(find("split-ask")).toBeNull()
      expect(find("answer-salary")).toBeTruthy()
    })

    it("a line that lost one of its payments asks only about the rest, and offers no single answer", async () => {
      answers["GET /api/finance/bank/lines/m1/choices"] = [owed("102", 500, null, { own: true })]
      await open(line("m1", { amount: 500, written: 300, suggestions: [{ kind: "invoice", id: "102", score: 90, reasons: ["amount"], candidate: owed("102", 500, null) }] }))
      expect(text("split-written")).toBe("Bu köçürmənin 300,00 ₼ hissəsi artıq yazılıb. Bölünməyib: 500,00 ₼.")
      // The bank's own words stay whole: eight hundred came.
      expect(text("bank-slip")).toContain("+800,00 ₼")
      expect(text("split-bar")).toContain("Bankdan gəlib: 800,00 ₼")
      expect(ticked()).toEqual(["invoice:102"])
      expect(find("answer-document")).toBeNull()
      await press(find("split-save"))
      expect(body()).toEqual({ kind: "split", parts: [{ kind: "invoice", id: "102", amount: 500 }], rest: null })
    })

    it("a refusal is said where it was pressed; a reader ticks nothing", async () => {
      await open()
      refuse = { path: "/api/finance/bank/lines/m1", code: "SPLIT_MOVED" }
      await press(find("split-save"))
      expect(text("question-problem")).toBe(az.finance.bank.refused.SPLIT_MOVED)
      expect(ticked()).toHaveLength(2)
      await act(async () => { root.unmount() })
      session.data.user.role = "viewer"
      await open()
      expect(all("split-doc").every((one) => one.querySelector("input")!.disabled)).toBe(true)
      expect(find("split-save")).toBeNull()
      expect(find("split-add")).toBeNull()
    })

    it("in the list it is one movement; opened, it says what it was divided between", async () => {
      answers["GET /api/finance/money"] = list({ rows: [row("split:m1", 1000, { what: null, undo: { kind: "line", id: "m1" }, parts: [{ key: "a", number: "HF-101", href: "/invoices/101", category: null, amount: 300 }, { key: "b", number: "HF-102", href: "/invoices/102", category: null, amount: 500 }, { key: "c", number: null, href: null, category: "bank:advance", amount: 200 }] })] })
      await show("/finance/bank?view=money")
      expect(all("money-row")).toHaveLength(1)
      expect(text("money-row")).toContain("2 hesab: HF-101, HF-102")
      await press(find("row-open"))
      expect(text("money-parts")).toBe(`${w.split.divided}HF-101300,00 ₼HF-102500,00 ₼${w.cat.advance}200,00 ₼`)
      expect([...find("money-parts")!.querySelectorAll("a")].map((one) => one.getAttribute("href"))).toEqual(["/invoices/101", "/invoices/102"])
    })
  })

  it("asks about an envelope the bank's payment was kept in, and only of those who may answer", async () => {
    answers["GET /api/finance/envelopes/asks"] = [{ lineId: "l-1", envelopeId: "f-tax", envelope: "Vergilər", sum: 1840, take: 1840, currency: "AZN", on: "2026-12-27", who: "Dövlət Vergi Xidməti", category: "tax", what: null }]
    await show("/finance/bank")
    expect(container.textContent!.replace(/\s+/g, " ")).toContain("1 840,00 ₼ «Vergilər» zərfindən götürülsün?")
    answers["GET /api/finance/envelopes/asks"] = []
    await press(container.querySelector('[data-testid="ask-keep"]'))
    expect(sent.at(-1)).toMatchObject({ method: "POST", path: "/api/finance/envelopes/asks/l-1", body: { answer: "keep" } })
    expect(container.querySelector('[data-testid="ask-keep"]')).toBeNull()
  })

  it("a reader sees the questions and answers nothing", async () => {
    session.data.user.role = "viewer"
    await show()
    for (const id of ["bank-upload", "hero-check", "question-yes", "answer-income", "answer-ignore"]) expect(find(id), id).toBeNull()
    expect(text("question")).toContain(w.ask.readOnly)
  })
})

describe("came and went", () => {
  it("stands by day, says what the bank says of each, and the figures are above it", async () => {
    await show("/finance/bank?view=money")
    expect([...document.querySelectorAll("[data-day] > h2")].map((one) => one.textContent)).toEqual(["Bu gün", "Dünən", "16 dekabr"])
    expect(all("money-row").map((one) => one.dataset.state)).toEqual(["new", "new", "missing", "bank", "nodate"])
    expect(text("money-figures")).toBe("Gəlib+1 000,00 ₼Gedib−1 830,00 ₼Fərq−830,00 ₼")
    expect(all("money-row")[3].textContent).toContain(w.state.own)
  })

  it("what is picked goes into the address and into the question; leaving the list clears it", async () => {
    await show("/finance/bank?view=money")
    await press(find("account-cash"))
    expect(window.location.search).toBe("?view=money&account=cash")
    expect(asked.at(-1)).toBe("/api/finance/money?account=cash&limit=30")
    await press(find("side-missing"))
    expect(asked.at(-1)).toContain("side=missing")
    await press(find("period-2026"))
    expect(asked.at(-1)).toContain("period=2026&")
    await press(find("view-accounts"))
    expect(window.location.search).toBe("?view=accounts")
  })

  it("a movement nobody answered goes to its question; the one the CRM is sure of — to the confirming", async () => {
    await show("/finance/bank?view=money")
    await press(all("row-check")[0])
    expect([window.location.search, asking()]).toEqual(["?view=questions", "q1"])
    await press(find("view-money"))
    await press(all("row-check")[1])
    expect(find("bank-pick")).toBeTruthy()
  })

  it("a payment is opened, leads to its document, and an administrator takes it back after a question", async () => {
    await show("/finance/bank?view=money")
    await press(all("row-open")[0])
    expect(find("money-doc")!.getAttribute("href")).toBe("/finance/pay/bill-7")
    await press(find("take-back"))
    expect(sent).toEqual([])
    await press(find("take-back-yes"))
    expect(sent).toEqual([{ method: "DELETE", path: "/api/finance/payables/b7/payments/p7", body: null }])
  })

  it("a manager is told who takes a mistake back instead of a button that would be refused", async () => {
    session.data.user.role = "manager"
    await show("/finance/bank?view=money")
    await press(all("row-open")[0])
    expect(find("take-back")).toBeNull()
    expect(text("money-details")).toContain(w.money.adminOnly)
  })
})

describe("the accounts, the desk and the files", () => {
  it("the closed account stays in the list without a sum; the file is downloaded by a link", async () => {
    await show("/finance/bank?view=accounts")
    expect(all("account-row").map((one) => one.dataset.account)).toEqual(["a1", "a9"])
    expect(all("account-row")[1].textContent).toContain(w.acc.closed)
    expect(find("statement-download")!.getAttribute("href")).toBe("/api/finance/bank/statements/st1/export")
  })

  it("the desk is counted by a person: a sum as people write it, or a word at the field", async () => {
    await show("/finance/bank?view=accounts")
    await press(find("desk-count"))
    const field = document.querySelector<HTMLInputElement>("#desk-sum")!
    await type(field, "bir az")
    await press(find("desk-save"))
    expect(text("desk-form")).toContain(w.acc.countWrong)
    await type(field, "1 250,50")
    await press(find("desk-save"))
    expect(sent).toEqual([{ method: "PUT", path: "/api/finance/bank/cash", body: { amount: 1250.5, currency: "AZN" } }])
    expect(said[0].text).toBe("Kassa yazıldı: 1 250,50 ₼")
  })
})

describe("a statement", () => {
  const bring = async () => {
    const picker = find<HTMLInputElement>("statement-file")!
    Object.defineProperty(picker, "files", { configurable: true, value: [new File(["x"], "aprel.csv")] })
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
  }
  it("starts on the account whose statement is the oldest; a table seen for the first time asks what its columns are", async () => {
    answers["POST /api/finance/bank/statements"] = { kind: "columns", shape: { header: ["Tarix", "Təsvir", "Cəm"], sample: [["01.12.2026", "Server", "-320"]], guess: { date: 0 }, signature: "x" } }
    await show("/finance/bank?job=bank-statement")
    await bring()
    expect(sent[0].body).toMatchObject({ bankAccountId: "a2" })
    await press(find("columns-read"))
    expect(text("statement-problem")).toBe(w.up.need)
    const sum = find("statement-columns")!.querySelectorAll("select")[2]
    await act(async () => { sum.value = "amount"; sum.dispatchEvent(new Event("change", { bubbles: true })) })
    answers["POST /api/finance/bank/statements"] = { kind: "imported", statementId: "s", lines: 3, added: 2, known: 1, closingBalance: null, periodFrom: null, periodTo: null }
    await press(find("columns-read"))
    expect(JSON.parse(String((sent[1].body as { columns: string }).columns))).toEqual({ date: 0, amount: 2 })
    expect(said[0].text).toBe("3 sətir oxundu, 2 yenidir")
    expect(find("statement-columns")).toBeNull()
  })

  it("a file that is not a statement is refused in words, and the person tries another", async () => {
    refuse = { path: "/api/finance/bank/statements", code: "FILE_PDF" }
    await show("/finance/bank?job=bank-statement")
    await bring()
    expect(text("statement-problem")).toBe(az.finance.bank.refused.FILE_PDF)
    expect(find("choose-file")).toBeTruthy()
  })
})

// «Xərclərə nəzər» (owner 2026-12-27, docs/mockups/owner-money): what is worth a look, and the answer to it.
describe("the expense check", () => {
  const paid = (id: string, on: string, amount: number, purpose = "Daşınma, hesab 311") => ({ id, on, amount, purpose })
  const twice = { key: "double:a:b", kind: "double", name: "«Yol Logistika» MMC", currency: "AZN", amount: 1240, lines: [paid("a", "2026-12-03", 1240), paid("b", "2026-12-03", 1240)], answer: null as string | null }
  const dearer = { key: "dearer:n:x:2026-12", kind: "dearer", name: "«Sürət Net» MMC", currency: "AZN", amount: 47, was: 130, now: 177, percent: 36, months: 4, lines: [paid("c", "2026-11-05", 130, "İnternet"), paid("d", "2026-12-05", 177, "İnternet")], answer: null }
  const monthly = { key: "monthly:n:foto", kind: "monthly", name: "Foto Stok Pro", currency: "USD", amount: 89, months: 9, total: 801, dayOfMonth: 5, lines: [paid("e", "2026-12-05", 89, "Kart")], answer: null }
  const regular = [{ key: "r1", name: "Plaza", purpose: "Icarə", currency: "AZN", amount: 2400, dayOfMonth: 1, months: 12 }, { key: "r2", name: "Foto Stok Pro", purpose: null, currency: "USD", amount: 89, dayOfMonth: 5, months: 9 }]
  const path = "/api/finance/bank/expenses"
  const has = (findings: unknown[]) => { answers[`GET ${path}`] = { findings, regular, read: true } }

  it("counts them on its tab, says each in words, never adds currencies, and remembers the answer", async () => {
    has([twice, dearer, monthly])
    await show()
    expect(text("look-count")).toBe("3")
    await press(find("view-expenses"))
    expect(window.location.search).toBe("?view=expenses")
    expect(text("expenses-headline")).toBe("3 xərcə baxmaq lazımdır")
    expect(text("expenses-monthly")).toBe("2 400 ₼ · 89 $")
    const cards = all("expense").map((card) => card.textContent!.replace(/\s+/g, " "))
    expect(cards[0]).toContain("3 dekabr eyni alana, eyni təyinatla eyni məbləğ iki dəfə çıxıb.")
    expect(cards[1]).toContain("4 ay 130 ₼ idi, indi 177 ₼: 36% artıb. İldə 564 ₼ edir.")
    expect(cards[2]).toContain("9 aydır hər ay çıxır, cəmi 801 $.")
    has([{ ...twice, answer: "act" }, dearer, monthly])
    await press(find("expense-act"))
    expect(sent).toEqual([{ method: "PUT", path, body: { key: "double:a:b", answer: "act" } }])
    expect([text("look-count"), text("expenses-back")]).toEqual(["2", "1 240 ₼"])
    expect(text("expenses-answered")).toContain("Geri istəyəcəyəm")
    await press(find("expense-undo"))
    expect(sent[1].body).toEqual({ key: "double:a:b", answer: null })
  })

  it("a reader has no buttons, a refusal is said, and nothing found is said plainly", async () => {
    has([twice]); refuse = { path, code: "x" }
    await show("/finance/bank?view=expenses")
    await press(find("expense-fine"))
    expect(said.map((one) => one.text)).toEqual(["Cavab yadda qalmadı. Yenidən yoxlayın."])
    await act(async () => { root.unmount() })
    session.data.user.role = "viewer"; has([])
    await show("/finance/bank?view=expenses")
    expect([find("expense-act"), text("expenses-headline")]).toEqual([null, "Şübhəli xərc tapılmadı"])
  })
})

describe("beside «Mühasibat»", () => {
  const b = az.financeBooks
  const there = { lines: [], books: { waiting: 9 }, desk: { amount: 842.5, currency: "AZN", countedAt: null, counted: null, inBooks: true } }

  it("an account the books keep is asked about there: no questions, no upload form, one way to the statement", async () => {
    session.data.user.modules = { accounting: true }
    answers["GET /api/finance/bank"] = bank({ ...there, accounts: [account("a1", { inBooks: true })] })
    await show()
    expect(text("hero-there")).toBe("9 əməliyyat cavab gözləyir")
    expect([find("hero-there-go"), find("bank-upload-there")].map((one) => one!.getAttribute("href"))).toEqual(["/accounting/bank/statement", "/accounting/bank/statement"])
    for (const id of ["bank-upload", "hero-upload", "view-questions", "asks-count"]) expect(find(id), id).toBeNull()
    expect(text("hero-account-cash")).toContain(b.bank.desk)
  })

  it("with an account of its own left, «Bank» asks about that one and names what waits there", async () => {
    session.data.user.modules = { accounting: true }
    answers["GET /api/finance/bank"] = bank({ ...there, accounts: [account("a1", { inBooks: true }), account("a2", { currency: "USD" })], lines: [line("u1", { bankAccountId: "a2", currency: "USD" })] })
    await show("/finance/bank?view=accounts")
    expect(text("bank-books")).toContain("9 əməliyyat orada cavab gözləyir")
    expect(find("bank-books-go")!.getAttribute("href")).toBe("/accounting/bank/statement")
    expect(text("asks-count")).toBe("1")
    expect([find("account-there")!.getAttribute("href"), find("desk-there")!.getAttribute("href"), find("desk-count")]).toEqual(["/accounting/bank/statement", "/accounting/cash", null])
  })

  it("each movement says where it stands with the books, and leads there; a person they are closed to is told whose work it is", async () => {
    const rows = [
      row("asks", 1000, { state: "new", category: "bank:new", by: null, books: { wants: "answer", href: "/accounting/bank/statement" } }),
      row("card", 118, { state: "hand", doc: { kind: "invoice", number: "INV-1", href: "/invoices/1" }, books: { wants: "take", href: "/accounting/bank/in/new?crmPayment=p1" } }),
      row("paid", -700, { state: "hand", by: null, doc: { kind: "books", number: "LD00-000041", href: "/accounting/bank/out/x" }, books: { wants: null, href: "/accounting/bank/out/x" } }),
    ]
    answers["GET /api/finance/bank"] = bank({ ...there, accounts: [account("a1", { inBooks: true })] })
    answers["GET /api/finance/money"] = list({ rows, take: 1, total: 3 })
    session.data.user.modules = { accounting: true }
    await show("/finance/bank?view=money")
    const at = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
    expect([at("asks"), at("card")].map((one) => [one.querySelector("[data-testid=row-books]")!.textContent, one.querySelector("a")!.getAttribute("href")])).toEqual([[b.money.answer, "/accounting/bank/statement"], [b.money.take, "/accounting/bank/in/new?crmPayment=p1"]])
    expect(at("card").textContent).toContain(b.money.notTaken)
    expect(at("paid").textContent).toContain(b.money.written)
    await press(at("paid").querySelector("[data-testid=row-open]"))
    expect(find("money-doc")!.getAttribute("href")).toBe("/accounting/bank/out/x")
    await press(find("side-take"))
    expect(asked.at(-1)).toContain("side=take")

    await act(async () => { root.unmount() })
    session.data.user.modules = {}
    await show("/finance/bank?view=money")
    expect([find("row-books"), find("hero-there-go"), find("bank-upload-there")]).toEqual([null, null, null])
    await press(at("asks").querySelector("[data-testid=row-open]"))
    expect(text("money-details")).toContain(b.accountant)
  })
})
