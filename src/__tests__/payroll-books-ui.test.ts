// @vitest-environment jsdom
/** «Mühasibat və 1C üçün» drawn for real: one question per unit, the sums, the file, the accounts of the accountant. */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PayrollBooks } from "@/components/mtm/attendance-payroll-books"
import { payrollBook, readBooksSetting, unknownUnits, type BookSlip } from "@/lib/mtm/payroll-books"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const slip = (unit: string | null): BookSlip => ({ currency: "AZN", person: { name: "Elçin Nümunəvi", unit }, answers: {}, result: { gross: 100_000, withheld: 8_600, held: 0, given: 0, adjust: 0, pay: 91_400, employer: { social: 16_400, unemployment: 500, medical: 2_000 }, complete: true, notes: [], lines: [{ key: "salary", section: "paid", name: null, cents: 100_000, how: null, hand: false }, { key: "social", section: "withheld", name: null, cents: 8_600, how: null, hand: false }] } })
const slips = [slip("Satış"), slip("Anbar"), slip(null)]
let setting: ReturnType<typeof readBooksSetting>, sent: Array<Record<string, Record<string, string>>>, refuse: boolean, container: HTMLDivElement, root: Root
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
async function open(locale = "az") {
  root = createRoot(container)
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError: (error: Error) => { throw error } }, createElement(PayrollBooks, { month: "2026-11" }))))
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`), text = () => container.textContent!.replace(/\u00a0/g, " ")
const press = async (id: string) => { expect(one(id), id).not.toBeNull(); await act(async () => one(id)!.click()); await settle() }

beforeEach(() => {
  setting = readBooksSetting(null); sent = []; refuse = false; container = document.createElement("div"); document.body.append(container)
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      if (refuse) return new Response("{}", { status: 500 })
      const body = JSON.parse(init.body as string); sent.push(body); setting = readBooksSetting({ units: { ...setting.units, ...body.units }, accounts: { ...setting.accounts, ...body.accounts } })
      return new Response(JSON.stringify({ success: true, data: { ok: true } }))
    }
    return new Response(JSON.stringify({ success: true, data: { month: "2026-11", units: ["", "Anbar", "Satış"].map((unit) => ({ unit, people: 1, kind: setting.units[unit] ?? null })), accounts: setting.accounts, ownAccounts: false, book: unknownUnits(slips, setting).length ? null : payrollBook(slips, setting) } }))
  })
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("the month for the books", () => {
  it.each(["az", "ru", "en"])("asks about each unit once and then gives the file, in %s", async (locale) => {
    await open(locale)
    for (const kind of ["office", "making", "sales"]) { expect(one("books-file")).toBeNull(); await press(`books-kind-${kind}`) }
    expect(sent).toEqual([{ units: { "": "office" } }, { units: { Anbar: "making" } }, { units: { Satış: "sales" } }])
    expect(one("books-file")!.getAttribute("href")).toBe("/api/v1/mtm/attendance/payroll/file?month=2026-11&what=books")
    await press("books-names"); expect(one("books-names-warn")).not.toBeNull(); expect(one("books-file")!.getAttribute("href")).toContain("&names=1")
    await press("books-lines-open"); expect(one("books-lines")!.textContent).toContain("711.02"); expect(one("books-lines")!.textContent).not.toContain("Elçin")
  })
  it("asks again on request, and says when an answer was not kept", async () => {
    setting = readBooksSetting({ units: { "": "office", Anbar: "making", Satış: "sales" } }); await open()
    await press("books-units-again"); expect(text()).toContain("Şöbəsi yazılmayıb"); refuse = true; await press("books-kind-sales")
    expect(text()).toContain("Yadda qalmadı"); expect(one("books-ask")).not.toBeNull()
  })
  it("takes the accountant's account and shows a wrong one at its field", async () => {
    setting = readBooksSetting({ units: { "": "office", Anbar: "making", Satış: "sales" } }); await open(); await press("books-accounts-open"); expect(text()).toContain("1C-də bu hesabın adı: İnzibati işçi heyəti üzrə xərclər")
    const type = async (value: string) => { const input = container.querySelector<HTMLInputElement>("#books-people")!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }) }
    await type("53x"); await press("books-accounts-save"); expect(sent).toEqual([]); expect(text()).toContain("Hesab belə yazılır")
    await type("533"); await press("books-accounts-save"); expect(sent[0].accounts.people).toBe("533"); expect(one("books-accounts")).toBeNull()
    await press("books-lines-open"); expect(one("books-lines")!.textContent).toContain("533Maaş")
  })
})
