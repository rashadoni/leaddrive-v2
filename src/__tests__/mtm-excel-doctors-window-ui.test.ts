// @vitest-environment jsdom
/**
 * The Excel window as «Müştərilər» opens it: on doctors, with a file's mistakes
 * in the reader's language, and the same file chosen again is sent again (the
 * reason to choose it twice is that the base was corrected in between).
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

import { MtmExcelExchangePanel } from "@/components/mtm/excel-exchange-panel"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const CHECKED = {
  data: {
    job: { id: "job-1", status: "READY", originalFileName: "h.xlsx" },
    summary: { totalRows: 1, createRows: 0, updateRows: 0, unchangedRows: 0, skippedRows: 0, errorRows: 1, warningRows: 0, requiresConflictOverride: false },
    preview: [],
    errors: [{ rowNumber: 6, columnName: "agent", errorCode: "AGENT_NOT_FOUND", message: "No active employee with code or name 'Late Agent'", rawValue: "Late Agent" }],
  },
}
let container: HTMLDivElement
let root: Root
let sent: string[]
let answer: { status: number; body: unknown }

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0)) })

async function open(locale: string) {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, messages, timeZone: "Asia/Baku" } as never,
    createElement(MtmExcelExchangePanel, { open: true, initialType: "DOCTORS", onClose: () => {} }))))
  await settle()
}
async function choose() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "h.xlsx")] })
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

beforeEach(() => {
  sent = []
  answer = { status: 201, body: CHECKED }
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      sent.push(String((init.body as FormData).get("type")))
      return new Response(JSON.stringify(answer.body), { status: answer.status })
    }
    return new Response(JSON.stringify({ data: { jobs: [], capabilities: { canImport: true } } }), { status: 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("doctors from Excel, the window", () => {
  it.each([
    ["az", "«Late Agent» kodu və ya adı ilə aktiv əməkdaş yoxdur"],
    ["ru", "Работающего сотрудника с кодом или именем «Late Agent» нет"],
    ["en", "No active employee has the code or name “Late Agent”"],
  ])("opens on doctors and says the mistake in %s", async (locale, words) => {
    await open(locale)
    expect(document.querySelector("select")!.value).toBe("DOCTORS")
    await choose()
    expect(document.body.textContent).toContain(words)
    await choose()
    expect(sent).toEqual(["DOCTORS", "DOCTORS"])
  })

  it("says in words that a file is not the template", async () => {
    answer = { status: 400, body: { error: "Required sheet 'doctors' was not found", code: "SHEET_NOT_FOUND" } }
    await open("az")
    await choose()
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Bu, seçilmiş növün şablonu deyil"))
  })
})
