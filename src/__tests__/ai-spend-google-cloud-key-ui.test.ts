// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AiSpendPage from "@/app/(dashboard)/settings/ai-spend/page"
import { TooltipProvider } from "@/components/ui/tooltip"

/**
 * «Настройки → ИИ и расходы», the organization's own Google Cloud project.
 * Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… будем его
 * API подключать, каждый тенант отдельно». The phone line's speech services
 * take no typed key: they take a service account's JSON file, pasted whole.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const FILE = JSON.stringify({
  type: "service_account", project_id: "client-project-1", private_key_id: "0123abcd",
  private_key: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END PRIVATE KEY-----\n", // gitleaks:allow — not a key
  client_email: "line@client-project-1.iam.gserviceaccount.com",
}, null, 2)

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let keys: Array<{ provider: string; keyHint: string; status: string; lastCheckedAt: string | null }>
let refuse: { status: number; code: string } | null
const puts: Array<{ provider: string; key: string }> = []
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = new URL(String(input), "https://crm.test")
  if (url.pathname === "/api/v1/settings/ai-spend") {
    return json({ data: { granularity: "week", range: "90d", timeZone: "Asia/Baku", start: "2026-08-13T00:00:00.000Z",
      firstDay: "2026-08-13", lastDay: "2026-11-11", periods: [], rows: [], totals: { calls: 0, costUsd: 0 },
      firstCallAt: null, budget: { spent: 0, limit: null, remaining: null, resetsAt: "2027-01-01T00:00:00.000Z" } } })
  }
  if (url.pathname === "/api/v1/settings/ai-keys") {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { provider: string; key: string }
      puts.push(body)
      if (refuse) return json({ error: "refused", code: refuse.code }, refuse.status)
      keys = [{ provider: body.provider, keyHint: "client-project-1", status: "ok", lastCheckedAt: null }]
    }
    return json({ data: { platformAllowed: true, keys,
      providers: [{ provider: "google_speech", uses: ["phoneOrders"], costUsd: 0.21, calls: 252 }] } })
  }
  return json({ error: "unexpected" }, 404)
})

for (const locale of ["ru", "az", "en"] as const) {
  describe(`the Google Cloud key row (${locale})`, () => {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
    const s = messages.aiSpend as Record<string, string>
    let container: HTMLDivElement
    let root: Root
    const row = () => container.querySelector('[data-testid="ai-key-google_speech"]') as HTMLElement
    const button = (label: string) => [...row().querySelectorAll("button")].find((b) => b.textContent === label)
    async function render() {
      const intl = { locale, timeZone: "Asia/Baku", messages } as Parameters<typeof NextIntlClientProvider>[0]
      await act(async () => root.render(createElement(NextIntlClientProvider, intl,
        createElement(TooltipProvider, null, createElement(AiSpendPage)))))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    }
    async function click(label: string) {
      await act(async () => { button(label)!.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
    }
    async function paste(value: string) {
      const box = row().querySelector("textarea")!
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
      await act(async () => { setter.call(box, value); box.dispatchEvent(new Event("input", { bubbles: true })) })
    }

    beforeEach(() => {
      vi.stubGlobal("fetch", fetchMock)
      vi.stubGlobal("ResizeObserver", undefined)
      keys = []
      refuse = null
      puts.length = 0
      container = document.createElement("div")
      document.body.appendChild(container)
      root = createRoot(container)
    })
    afterEach(() => {
      act(() => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    })

    it("says what the file is and where it comes from, and takes it in a box of several lines, never a one-line field", async () => {
      await render()
      expect(row().textContent).toContain("Google Cloud")
      expect(row().textContent).toContain(s.cloudKeyNote)
      expect(row().textContent).toContain("console.cloud.google.com")
      await click(s.enterKey)
      const box = row().querySelector("textarea")!
      expect(box.getAttribute("aria-label")).toBe(s.cloudKeyPlaceholder)
      // A one-line field would drop the file's line breaks, and the private key with them.
      expect(row().querySelector("input")).toBeNull()
    })

    it("sends the file whole, and then shows the project, not a character of the key", async () => {
      await render()
      await click(s.enterKey)
      await paste(FILE)
      await click(s.keySave)
      expect(puts).toEqual([{ provider: "google_speech", key: FILE }])
      expect(row().querySelector("textarea")).toBeNull()
      expect(row().textContent).toContain(s.statusOwn.replace("{hint}", "client-project-1"))
      expect(container.textContent).not.toContain("MIIEvQIBADANBgkq")
    })

    it("says so when the pasted text is not a service-account file, and keeps what was typed", async () => {
      refuse = { status: 400, code: "KEY_MALFORMED" }
      await render()
      await click(s.enterKey)
      await paste("AIza-not-a-file")
      await click(s.keySave)
      expect(row().querySelector('[role="alert"]')?.textContent).toBe(s.keyMalformed)
      expect(row().querySelector("textarea")!.value).toBe("AIza-not-a-file")
    })
  })
}
