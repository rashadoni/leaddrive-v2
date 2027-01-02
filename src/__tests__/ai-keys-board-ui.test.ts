// @vitest-environment jsdom
/**
 * «Настройки → Ключи ИИ» (owner, 2027-01-02: «виджетами, чтоб было понятно, что к чему относится», «цены … не пиши
 * нигде»): the real page, in three languages. A call stands by its steps with the key under the steps it pays for, a
 * part of the CRM lights up its keys, and no amount is anywhere.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AiKeysBoard } from "@/components/settings/ai-keys-board"
import { TooltipProvider } from "@/components/ui/tooltip"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const FILE = JSON.stringify({ type: "service_account", project_id: "client-project-1", client_email: "line@client-project-1.iam.gserviceaccount.com" }, null, 2)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const LINE = [
  { provider: "anthropic", uses: ["davinci", "inbox"] }, { provider: "gemini", uses: ["voice"] }, { provider: "openai", uses: ["inbox"] },
  { provider: "voyage", uses: ["inbox"] }, { provider: "google_vision", uses: [] }, { provider: "google_speech", uses: ["phoneOrders"] }, { provider: "openrouter", uses: ["phoneOrders"] },
]
let keys: { provider: string; keyHint: string; status: string; lastCheckedAt: string | null }[]
let answer: { platformAllowed: boolean; providers: { provider: string; uses: string[] }[] }
let refuse: { status: number; code: string } | null
let closed = false
const sent: { method: string; body?: unknown; provider?: string | null }[] = []
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = new URL(String(input), "https://crm.test")
  if (url.pathname !== "/api/v1/settings/ai-keys") return json({ error: "unexpected" }, 404)
  if (closed) return json({ code: "NOT_OPENED" }, 403)
  if (init?.method === "PUT") {
    const body = JSON.parse(String(init.body)) as { provider: string; key: string }
    sent.push({ method: "PUT", body })
    if (refuse) return json({ error: "refused", code: refuse.code }, refuse.status)
    keys = [{ provider: body.provider, keyHint: "…7f2a", status: "ok", lastCheckedAt: "2027-01-02T10:00:00.000Z" }]
  }
  if (init?.method === "DELETE") { sent.push({ method: "DELETE", provider: url.searchParams.get("provider") }); keys = [] }
  return json({ data: { ...answer, keys } })
})

for (const locale of ["az", "ru", "en"] as const) {
  describe(`the AI keys page (${locale})`, () => {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
    const t = messages.aiKeys
    let container: HTMLDivElement
    let root: Root
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const at = (id: string) => container.querySelector(`[data-testid="ai-key-${id}"]`) as HTMLElement
    const press = async (label: string, within: ParentNode = document.body) => {
      const found = [...within.querySelectorAll("button")].find((b) => b.textContent === label)
      expect(found, label).toBeTruthy()
      await act(async () => { found!.click() })
      await settle()
    }
    const type = async (value: string) => {
      const box = document.querySelector("#ai-key-value") as HTMLInputElement | HTMLTextAreaElement
      const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(box, value); box.dispatchEvent(new Event("input", { bubbles: true })) })
    }
    const submit = async () => { await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) }); await settle() }
    async function render() {
      const intl = { locale, timeZone: "Asia/Baku", messages } as Parameters<typeof NextIntlClientProvider>[0]
      await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(TooltipProvider, null, createElement(AiKeysBoard)))))
      await settle()
    }

    beforeEach(() => {
      vi.stubGlobal("fetch", fetchMock)
      keys = []; refuse = null; closed = false; sent.length = 0
      answer = { platformAllowed: true, providers: LINE }
      container = document.createElement("div")
      document.body.appendChild(container)
      root = createRoot(container)
    })
    afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

    it("draws a call by its steps and says whose key each service runs on, with no amount anywhere", async () => {
      await render()
      for (const step of ["hears", "answers", "speaks"]) expect(container.textContent).toContain(t.steps[step].title)
      expect(at("openrouter").textContent).toContain(t.covers.openrouter)
      expect(at("google_speech").textContent).toContain(t.covers.google_speech)
      expect(at("openrouter").querySelector("[data-whose]")!.getAttribute("data-whose")).toBe("leaddrive")
      expect(container.textContent).not.toMatch(/[$₼€]|AZN|USD|MISSING/)
      // Nothing of this company calls Google Vision: no key is offered for it.
      expect(at("google_vision").querySelector("button")).toBeNull()
    })

    it("has no call for a company without the order line", async () => {
      answer.providers = LINE.map((p) => ({ ...p, uses: p.uses.filter((use) => use !== "phoneOrders") }))
      await render()
      expect(at("openrouter")).toBeNull()
      expect(container.textContent).not.toContain(t.call)
      expect(container.textContent).toContain(t.all)
    })

    it("lights up the keys of the pressed part", async () => {
      await render()
      await press(messages.nav.groups.Communication, container)
      const lit = [...container.querySelectorAll("[data-lit]")].filter((card) => card.getAttribute("data-lit") === "true").map((card) => card.getAttribute("data-testid"))
      expect(lit).toEqual(["ai-key-anthropic", "ai-key-openai", "ai-key-voyage"])
    })

    it("takes a key, shows its last characters, and gives the service back to LeadDrive's key", async () => {
      await render()
      await press(t.put, at("openrouter"))
      await type("sk-or-v1-a-client-key-of-its-own") // gitleaks:allow — not a key
      await submit()
      expect(sent[0]).toEqual({ method: "PUT", body: { provider: "openrouter", key: "sk-or-v1-a-client-key-of-its-own" } })
      expect(at("openrouter").querySelector("[data-whose]")!.getAttribute("data-whose")).toBe("yours")
      expect(at("openrouter").textContent).toContain("…7f2a")
      expect(document.body.textContent).not.toContain("a-client-key-of-its-own")
      await press(t.back, at("openrouter"))
      await press(t.back, document.querySelector('[role="alertdialog"], [role="dialog"]')!)
      expect(sent[1]).toEqual({ method: "DELETE", provider: "openrouter" })
      expect(at("openrouter").querySelector("[data-whose]")!.getAttribute("data-whose")).toBe("leaddrive")
    })

    it("takes the Google Cloud file whole, in a box of several lines, and keeps what was pasted when it is refused", async () => {
      refuse = { status: 400, code: "KEY_MALFORMED" }
      await render()
      await press(t.put, at("google_speech"))
      expect(document.querySelector("#ai-key-value")).toBeInstanceOf(HTMLTextAreaElement)
      await type(FILE)
      await submit()
      expect(sent[0].body).toEqual({ provider: "google_speech", key: FILE })
      expect(document.querySelector('[role="alert"]')!.textContent).toBe(t.malformed)
      expect((document.querySelector("#ai-key-value") as HTMLTextAreaElement).value).toBe(FILE)
    })

    it("says so where LeadDrive did not open it, or where nothing runs without an own key", async () => {
      closed = true
      await render()
      expect(container.textContent).toContain(t.closed)
      expect(container.textContent).not.toContain(t.put)
    })

    it("marks a service that does not run: LeadDrive's key is off and there is no own one", async () => {
      answer.platformAllowed = false
      await render()
      expect(at("anthropic").textContent).toContain(t.whose.none)
      expect(container.textContent).toContain(t.leadOwnOnly)
    })
  })
}
