// @vitest-environment jsdom
// The page the owner's letter opens (`/allow/<token>`, src/lib/access-gate; mockup — docs/mockups/demo-gate): who asks,
// how to reach them, and the answer. The real component; what the server decides is held on a real Postgres in
// demo-center-db-constraints.test.ts and trial-signup-postgres.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { DecisionView } from "@/components/access-gate/decision-view"
import type { AskView } from "@/lib/access-gate/rules"

const ASK: AskView = {
  kind: "demo", state: "waiting", company: "«Nümunə Ticarət» MMC", checked: true, abroad: null, person: "Aysel Məmmədova", jobTitle: "Satış direktoru",
  email: "aysel@numune.test", freeMail: false, phone: "+994 50 000 00 01", phoneProven: false, wants: ["Satış", "Kadr uçotu"], message: null, site: "biznesdoktoru.az",
  askedAt: "2026-12-27T10:00:00.000Z", decidedAt: null, earlier: { count: 0, openNow: false },
}

let container: HTMLDivElement
let root: Root
let sent: Array<Record<string, unknown>> = []
let answers: Array<{ status?: number; body: Record<string, unknown> }> = []
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method: string; body: string }) => {
    expect([url, init.method]).toEqual(["/api/v1/public/access-decision", "POST"])
    sent.push(JSON.parse(init.body))
    const next = answers.shift()
    if (!next) throw new Error("no answer prepared")
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})
const by = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
async function open(first: { status?: number; body: Record<string, unknown> }, refusing = false) {
  answers = [first]
  await act(async () => { root.render(createElement(DecisionView, { token: "demo.1.2.x", refusing })) })
  await settle()
}
async function press(testId: string, answer: { status?: number; body: Record<string, unknown> }) {
  answers.push(answer)
  await act(async () => { by(testId)!.click() })
  await settle()
}

describe("the owner's page of one request", () => {
  it("says who asks and how to reach them, and decides nothing by being opened", async () => {
    await open({ body: { success: true, view: ASK } })
    expect(sent).toEqual([{ token: "demo.1.2.x" }])
    expect(container.querySelector("h1")!.textContent).toBe(ASK.company)
    expect(container.textContent).toContain("Просят показать демо · с сайта biznesdoktoru.az")
    expect([...container.querySelectorAll(".ag-tags li")].map((tag) => [tag.textContent, tag.className])).toEqual([["Есть в налоговой, работает", "good"], ["Почта компании", "good"]])
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["tel:+994500000001", "mailto:aysel@numune.test"])
    expect([by("gate-allow")!.textContent, by("gate-refuse")!.textContent]).toEqual(["Разрешить демо", "Отказать"])
  })

  it("«allow»: the letter went, the access can be closed again — and refused stays open to a second thought", async () => {
    await open({ body: { success: true, view: ASK } })
    await press("gate-allow", { body: { success: true, view: { ...ASK, state: "allowed" } } })
    expect(sent.at(-1)).toEqual({ token: "demo.1.2.x", decision: "allow" })
    expect(by("gate-done")!.textContent).toContain("Демо открыто. Письмо со ссылкой ушло клиенту.")
    expect(by("gate-refuse")).toBeNull()
    await press("gate-close", { body: { success: true, view: { ...ASK, state: "refused", decidedAt: "2026-12-27T11:00:00.000Z" } } })
    expect(sent.at(-1)).toMatchObject({ decision: "close" })
    expect(by("gate-allow")!.textContent).toBe("Всё-таки разрешить")
  })

  it("a letter that did not go is said, and the button is there to press again", async () => {
    await open({ body: { success: true, view: ASK } })
    await press("gate-allow", { status: 502, body: { success: false, code: "LETTER_FAILED", view: ASK } })
    expect(by("gate-said")!.textContent).toContain("Письмо клиенту не ушло, поэтому ничего не открыто.")
    expect((by("gate-allow") as HTMLButtonElement).disabled).toBe(false)
  })

  it("somebody answered before: how it stands now, without pretending this press did it", async () => {
    await open({ body: { success: true, view: ASK } })
    await press("gate-refuse", { status: 409, body: { success: false, code: "ALREADY", view: { ...ASK, state: "allowed" } } })
    expect(by("gate-said")!.textContent).toContain("На эту заявку уже ответили.")
    expect(by("gate-card")!.dataset.state).toBe("allowed")
  })

  it("opened by «refuse» in the letter, it asks about that; the unchecked company and the private mail are marked", async () => {
    await open({ body: { success: true, view: { ...ASK, kind: "trial", checked: false, freeMail: true, phoneProven: true, earlier: { count: 2, openNow: false } } } }, true)
    expect(container.textContent).toContain("Отказать этой компании?")
    expect(by("gate-refuse")!.className).toContain("no")
    expect([...container.querySelectorAll(".ag-tags .warn")].map((tag) => tag.textContent)).toEqual(["Налоговая не ответила, компания не проверена", "Почта личная, не компании", "Компания уже просила: 2"])
  })

  it("a wrong link says so; no internet offers to try again; a client who is inside leaves nothing to press", async () => {
    await open({ status: 404, body: { success: false, code: "BAD_LINK" } })
    expect(by("gate-bad")!.textContent).toContain("Ссылка не подходит")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await open({ status: 500, body: { success: false, code: "ERROR" } })
    answers = [{ body: { success: true, view: { ...ASK, kind: "trial", state: "opened" } } }]
    await act(async () => { by("gate-offline")!.querySelector("button")!.click() })
    await settle()
    expect(by("gate-done")!.textContent).toContain("Клиент уже вошёл в программу.")
    expect(container.querySelectorAll(".ag-acts button")).toHaveLength(0)
  })
})
