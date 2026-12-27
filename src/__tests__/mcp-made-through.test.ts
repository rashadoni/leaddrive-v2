// @vitest-environment jsdom
/**
 * «Создано через Claude» on a record's card: said for what an assistant created, silent in every other case, and drawn
 * on every card a creating tool leads to.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ modules: {} as Record<string, boolean> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { modules: session.modules } } }) }))
import { MadeThrough } from "@/components/mcp-connect/made-through"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
const asked = vi.fn()
const show = async (answer: () => Response | Promise<Response>, locale = "ru", props: { type: string; id: string | null } = { type: "task", id: "t1" }) => {
  asked.mockImplementation(async () => answer())
  vi.stubGlobal("fetch", asked)
  root = createRoot(document.body.appendChild(document.createElement("div")))
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
  await act(async () => { root!.render(createElement(NextIntlClientProvider, { locale, messages, timeZone: "Asia/Baku" } as never, createElement(MadeThrough, props))) })
}
const app = (name: string | null) => () => new Response(JSON.stringify({ data: { app: name } }))

beforeEach(() => { session.modules = { mcp_connect: true }; asked.mockReset() })
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("the badge", () => {
  it.each([
    ["ru", "claude", "Создано через Claude"], ["ru", "chatgpt", "Создано через ChatGPT"], ["ru", "other", "Создано через ИИ-помощника"],
    ["az", "claude", "Claude vasitəsilə yaradılıb"], ["en", "chatgpt", "Created through ChatGPT"],
  ])("names the assistant (%s, %s)", async (locale, name, words) => {
    await show(app(name), locale)
    expect(asked.mock.calls[0][0]).toBe("/api/v1/mcp-connect/made?type=task&id=t1")
    expect(document.body.textContent).toBe(words)
  })

  it("says nothing of a record made by hand, on a failure, and on a new record", async () => {
    await show(app(null))
    expect(document.body.textContent).toBe("")
    await show(() => new Response("no", { status: 500 }))
    expect(document.body.textContent).toBe("")
    await show(() => Promise.reject(new Error("offline")))
    expect(document.body.textContent).toBe("")
    asked.mockClear()
    await show(app("claude"), "ru", { type: "task", id: null })
    expect(asked).not.toHaveBeenCalled()
  })

  it("does not ask where the company has no MCP Connect", async () => {
    session.modules = {}
    await show(app("claude"))
    expect(asked).not.toHaveBeenCalled()
    expect(document.body.textContent).toBe("")
  })
})

it("stands on the card of everything an assistant creates", () => {
  const D = "src/app/(dashboard)"
  const cards: Record<string, string> = {
    task: "src/components/tasks/task-detail-view.tsx", ticket: `${D}/tickets/[id]/page.tsx`, lead: `${D}/leads/[id]/page.tsx`, contact: `${D}/contacts/[id]/page.tsx`,
    company: `${D}/companies/[id]/page.tsx`, deal: `${D}/deals/[id]/page.tsx`, quote: `${D}/quotes/[id]/page.tsx`, invoice: "src/components/invoices/card/invoice-card.tsx",
    contract: `${D}/contracts/[id]/page.tsx`, campaign: `${D}/campaigns/[id]/page.tsx`, booking: "src/components/booking/booking-detail.tsx",
    production_order: `${D}/manufacturing/orders/[id]/page.tsx`, purchase_request: `${D}/procurement/requests/[id]/page.tsx`, purchase_order: `${D}/procurement/orders/[id]/page.tsx`,
  }
  for (const [type, file] of Object.entries(cards)) expect(readFileSync(file, "utf8"), file).toContain(`<MadeThrough type="${type}"`)
  expect(readFileSync("src/components/erp/document-page.tsx", "utf8")).toContain("<MadeThrough type={`erp_document_${source.kind}`}")
})
