// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string) => key,
}))

import { StarterTemplatesSection } from "@/components/contracts/starter-templates-section"

/**
 * «Hazır şablonlar» on the templates page (owner 2026-11-30): on real React in
 * jsdom with the server stood in by `fetch` — the ready-made templates are
 * listed with a button of words, the copy is asked for by its key, and the
 * list above is read again only when the copy was made.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; body: unknown }> = []
let copyStatus = 201
const onCopied = vi.fn()

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  copyStatus = 201
  onCopied.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (!init) {
        return json({
          success: true,
          data: {
            starters: [
              { key: "service", name: "Договор оказания услуг", description: "Одна сторона оказывает услуги", clauseCount: 10 },
              { key: "lease", name: "Договор аренды", description: "Аренда офиса или склада", clauseCount: 9 },
            ],
          },
        })
      }
      return copyStatus < 400 ? json({ success: true, data: { id: "tpl-new" } }, copyStatus) : json({ error: "Forbidden" }, copyStatus)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)) })

async function mount() {
  await act(async () => root.render(createElement(StarterTemplatesSection, { onCopied })))
  await flush()
}

describe("ready-made templates on the templates page", () => {
  it("lists them in the person's language, each with a button that says what it does", async () => {
    await mount()
    expect(sent[0].url).toBe("/api/v1/contract-templates/starters?lang=ru")
    const rows = [...container.querySelectorAll('[data-testid^="starter-template-"]')]
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["starter-template-service", "starter-template-lease"])
    expect(rows[1].textContent).toContain("Договор аренды")
    expect(rows[1].textContent).toContain("Аренда офиса или склада")
    expect(container.querySelector('[data-testid="starter-copy-lease"]')?.textContent).toBe("starterCopy")
    expect(container.textContent).toContain("startersHint")
  })

  it("copies one by its key, says so, and has the list above read again", async () => {
    await mount()
    await act(async () => (container.querySelector('[data-testid="starter-copy-lease"]') as HTMLElement).click())
    await flush()
    expect(sent.at(-1)).toEqual({ url: "/api/v1/contract-templates/starters", body: { key: "lease" } })
    expect(toastSuccess).toHaveBeenCalledWith("starterCopied")
    expect(onCopied).toHaveBeenCalledTimes(1)
  })

  it("a refused copy is said to have failed, and the list is not read again", async () => {
    copyStatus = 403
    await mount()
    await act(async () => (container.querySelector('[data-testid="starter-copy-service"]') as HTMLElement).click())
    await flush()
    expect(toastError).toHaveBeenCalledWith("starterCopyError")
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(onCopied).not.toHaveBeenCalled()
  })

  it("shows nothing when the ready-made templates cannot be read: the page is the library as it was", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response))
    await mount()
    expect(container.querySelector('[data-testid="starter-templates"]')).toBeNull()
  })
})
