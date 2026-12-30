// @vitest-environment jsdom
/** Stage 8 of docs/module-plans/procurement-merge.md on the screen: an information request from its first question to a tender, the supplier's page, and what «Müqavilələr» shows of the contracts other sections ask for. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ModuleRequests, ModuleRequestsStrip } from "@/components/contracts/module-requests"
import { ContractLine } from "@/components/procurement/contract-line"
import { InfoBoard } from "@/components/procurement/info/board"
import { InfoCardPage } from "@/components/procurement/info/card"
import { NewInfo } from "@/components/procurement/info/new-info"
import { SupplierInfo } from "@/components/procurement/supplier/supplier-info"
import { suppliersForTender } from "@/lib/procurement/info/rules"
import { readAnswers, readAskedQuestions } from "@/lib/procurement/questions"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams("") }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin", modules: { contracts: true, procurement: true } } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id), { target: { value } }); await settle() }
const WORDS = { az, ru, en }
const show = async (node: React.ReactNode, locale: keyof typeof WORDS = "az") => { cleanup(); render(<NextIntlClientProvider locale={locale} messages={WORDS[locale] as never} timeZone="Asia/Baku" onError={(error) => { throw error }}>{node}</NextIntlClientProvider>); await settle() }
let answers: (url: string, method: string, body: unknown) => { status?: number; data?: unknown; code?: string; questionId?: string }, sent: { url: string; method: string; body: Record<string, unknown> }[]
beforeEach(() => {
  sent = []; push.mockReset(); sessionStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (method !== "GET") sent.push({ url, method, body })
    const { status = 200, ...out } = answers(url, method, body)
    return new Response(JSON.stringify(out), { status })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const QUESTIONS = [{ id: "q1", text: "Zəmanət verirsiniz?", kind: "yes_no", must: true }, { id: "q2", text: "Oxşar işiniz?", kind: "text", must: false }] as const
const soon = () => new Date(Date.now() + 3 * 86_400_000).toISOString()
const invite = (name: string, over: object = {}) => ({ id: name, supplier: { id: name, name }, state: "sent", email: "a@b.example", phone: null, link: "https://x/1", openedAt: null, answeredAt: null, declinedAt: null, declineReason: null, contactName: null, remindedAt: null, files: [], answers: null, fits: null, ...over })
const card = (over: object = {}) => ({ id: "i1", number: "RFI-0001", title: "Kondisionerlər", about: null, state: "open", dueAt: soon(), createdAt: soon(), createdBy: "Aynur", questions: QUESTIONS, request: null, mayWrite: true,
  invites: [invite("Alfa", { state: "answered", link: null, answeredAt: "2027-01-02T08:00:00Z", answers: { q1: "yes", q2: "Bank" } }), invite("Beta", { state: "answered", link: null, answeredAt: "2027-01-02T08:00:00Z", answers: { q1: "no" } }), invite("Qamma")], ...over })

describe("the rules", () => {
  it("reads questions and answers, and names the question that lacks one", () => {
    expect(readAskedQuestions([{ text: " Bir? ", kind: "text", must: true }, { text: "İki?", kind: "yes_no" }])).toMatchObject([{ id: "q1", text: "Bir?", must: true }, { id: "q2", kind: "yes_no", must: false }])
    expect(readAskedQuestions([{ text: "Bir?" }, { text: "bir?" }])).toBeNull()
    expect(readAnswers([...QUESTIONS], { q2: "x" })).toMatchObject({ ok: false, questionId: "q1" }); expect(readAnswers([...QUESTIONS], { q1: "yes", zz: "x" })).toEqual({ ok: true, answers: { q1: "yes" } })
  })
  it("starts a tender with those who fit, else with all who answered", () => {
    const { invites } = card() as never as { invites: Parameters<typeof suppliersForTender>[0] }
    expect(suppliersForTender(invites)).toEqual(["Alfa", "Beta"]); expect(suppliersForTender(invites.map((one) => ({ ...one, fits: one.supplier.id === "Beta" ? true : null })))).toEqual(["Beta"])
  })
})

describe("the screens of an information request", () => {
  it("explains itself while there are none, in every language", async () => {
    answers = () => ({ data: { list: [], mayWrite: true } })
    for (const locale of ["az", "ru", "en"] as const) { await show(<InfoBoard />, locale); expect(get("info-empty").textContent!.length).toBeGreaterThan(80) }
  })
  it("asks in three steps and says what is missing", async () => {
    answers = (url, method) => method === "POST" ? { data: { id: "i9", invited: 2, emailed: 2 } } : { data: { suppliers: ["s1", "s2"].map((id) => ({ id, name: id, email: `${id}@x.example` })) } }
    await show(<NewInfo />)
    await press("info-next"); expect(get("info-problem").textContent).toContain("Mövzunu")
    await type("info-title-input", "Kondisionerlər"); await press("info-next"); expect(get("info-problem").textContent).toContain("sual")
    await press("question-ready-warranty"); await type("question-own", "Neçə saata gəlirsiniz?"); await press("question-add"); await press("info-next")
    await press("info-next"); expect(get("info-problem").textContent).toContain("təchizatçı")
    await press("ask-supplier-s1"); await press("ask-supplier-s2"); await press("info-next")
    expect(get("info-check").textContent).toMatch(/2 *.*2 sual.*Qiymət soruşulmur/)
    await press("info-submit")
    expect(sent[0].body).toMatchObject({ title: "Kondisionerlər", questions: [{ text: "Zəmanət verirsiniz?", kind: "yes_no" }, { text: "Neçə saata gəlirsiniz?", kind: "text" }], suppliers: [{ supplierId: "s1", email: "s1@x.example" }, { supplierId: "s2" }] })
    expect(push).toHaveBeenCalledWith("/procurement/info/i9")
  })
  it("stands the answers side by side, marks who fits and leads to a tender with them", async () => {
    answers = (_url, method) => (method === "GET" ? { data: card() } : { data: {} })
    for (const locale of ["ru", "en", "az"] as const) await show(<InfoCardPage id="i1" />, locale)
    expect(get("answers-q1").textContent).toMatch(/Alfa.*Bəli/); expect(get("answers-q1").textContent).toMatch(/Beta.*Xeyr/); expect(get("answers-q2").textContent).toContain("Bank")
    expect(get("info-act-tender").getAttribute("href")).toBe("/procurement/tenders/new?suppliers=Alfa%2CBeta&info=i1")
    await press("info-fits-Alfa"); expect(sent.at(-1)!.body).toEqual({ act: "fits", inviteId: "Alfa", fits: true })
    await press("info-act-extend"); await press("info-plus-7"); expect(sent.at(-1)!.body).toMatchObject({ act: "extend" })
  })
  it("lets the supplier answer at the link, points at the question left out, and shows what was sent", async () => {
    let answer: object | null = null
    const view = () => ({ state: "open", number: "RFI-0001", title: "Kondisionerlər", about: "Ofis üçün", lang: "az", dueAt: soon(), today: new Date().toLocaleDateString("en-CA"), buyer: { name: "«Nümunə» MMC", phone: null, email: null, person: null }, supplier: "Alfa", questions: QUESTIONS, answer, declined: null, ownFiles: [] })
    answers = (_url, method, body) => { if (method === "GET") return { data: view() }; answer = { answers: (body as { answers: object }).answers, contactName: null, at: new Date().toISOString() }; return {} }
    await show(<SupplierInfo token={"a".repeat(64)} initialLang={null} />)
    await press("info-send"); expect(sent).toEqual([])
    fireEvent.click([...get("asked-q1").querySelectorAll("button")].find((one) => one.textContent === "Bəli")!); await settle()
    await press("info-send"); expect(sent.at(-1)!.body).toMatchObject({ action: "answer", answers: { q1: "yes" } })
    expect(get("info-page").textContent).toContain("Bəli"); expect(get("info-edit")).not.toBeNull()
  })
})

describe("the contracts other sections ask for", () => {
  const row = (over: object = {}) => ({ requestId: "r1", source: "tender", number: "TN-0001", href: "/procurement/tenders/t1", side: "buy", title: "Ofis mebeli", party: "Beta MMC", amount: 902, currency: "AZN", at: "2027-01-02T08:00:00Z", by: null, companyId: "b", lacks: ["counterparty_voen"], contract: null, dropped: null, ...over })
  it("names what is lacking, opens the wizard with it, and asks why before letting it go", async () => {
    answers = (_url, method) => (method === "GET" ? { data: { requests: [row(), row({ requestId: "r2", lacks: [], contract: { id: "c1", number: "2027-001", status: "draft" } })], mayWrite: true } } : { data: { contractId: null, lacks: ["counterparty_voen"] } })
    for (const locale of ["ru", "en", "az"] as const) await show(<><ModuleRequests /><ModuleRequestsStrip /></>, locale)
    expect(get("module-request-lacks-r1").textContent).toContain("VÖEN"); expect(get("module-request-fill-r1").getAttribute("href")).toBe("/contracts/new?request=r1")
    expect(get("module-request-contract-r2").getAttribute("href")).toBe("/contracts/c1"); expect(get("module-requests-strip").textContent).toContain("1")
    await press("module-request-retry-r1"); expect(sent.at(-1)!.body).toEqual({ act: "make" })
    await press("module-request-drop-r1"); expect(sent).toHaveLength(1)
  })
  it("says on a purchase where its contract stands", async () => {
    answers = () => ({ data: {} }); const ask = vi.fn(async () => {})
    await show(<ContractLine party={null} contract={null} onAsk={ask} />); await press("contract-ask"); expect(ask).toHaveBeenCalled()
    await show(<ContractLine party="Beta" contract={{ requestId: "r1", lacks: ["counterparty_voen"], contract: null, dropped: null } as never} />); expect(get("contract-line").textContent).toContain("VÖEN")
    await show(<ContractLine party="Beta" contract={{ requestId: "r1", lacks: [], contract: { id: "c1", number: "2027-001", status: "draft" }, dropped: null } as never} />); expect(get("contract-line").textContent).toContain("2027-001")
  })
})
