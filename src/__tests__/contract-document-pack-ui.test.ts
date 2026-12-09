// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(",")})` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractDocumentPack } from "@/components/contracts/contract-document-pack"

/**
 * «Создать документы» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): the panel on real React in
 * jsdom, the server stood in by `fetch`; keys stand in for the translated words. What is checked: it starts from the
 * server's lines, the act follows the invoice, the totals follow the typing, a bad line stops the press and says which,
 * without «Finance» only the annex is made, and the request carries exactly the ticked documents and the lines.
 */
let container: HTMLDivElement
let root: Root
const posted: Array<Record<string, unknown>> = []
let defaults: Record<string, unknown>
let answer: { status: number; body: unknown }

const DEFAULTS = {
  contract: { id: "ctr-1", contractNumber: "2026-041", title: "Xidmət müqaviləsi", status: "draft", currency: "AZN" },
  refusal: null,
  exists: { protocol: false, invoice: false },
  lines: [
    { productId: null, name: "Внедрение CRM", unit: null, quantity: 1, unitPrice: 2500 },
    { productId: null, name: "Обучение сотрудников", unit: null, quantity: 3, unitPrice: 400 },
  ],
  dealLines: null,
  vatRate: 0.18,
  paymentDays: 10,
  actDate: "2026-12-31",
  today: "2026-12-04",
  finance: "ok",
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  posted.length = 0
  defaults = structuredClone(DEFAULTS)
  answer = { status: 201, body: { success: true, data: { protocol: { id: "doc-p", number: 1 }, invoice: { id: "inv-1", invoiceNumber: "INV-1" }, act: { id: "doc-a", number: 1 } } } }
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)))
      return { ok: answer.status < 400, status: answer.status, json: async () => answer.body } as Response
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: defaults }) } as Response
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (testId: string) => document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click() })
async function type(el: Element | null, value: string) {
  const input = el as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function open(onMade = vi.fn()) {
  await act(async () => root.render(createElement(ContractDocumentPack, { contractId: "ctr-1", onClose: vi.fn(), onMade })))
  await flush()
  return onMade
}

describe("«Создать документы»", () => {
  it("starts from the server's lines with all three ticked and the totals with VAT", async () => {
    await open()
    expect((q("contract-pack-name-1") as HTMLInputElement).value).toBe("Обучение сотрудников")
    for (const kind of ["protocol", "invoice", "act"]) expect((q(`contract-pack-take-${kind}`) as HTMLInputElement).checked).toBe(true)
    expect(q("contract-pack-net")?.textContent).toBe("3 700,00 AZN")
    expect(q("contract-pack-gross")?.textContent).toBe("4 366,00 AZN")
    expect(q("contract-pack-make")?.textContent).toBe("makeN(3)")
  })

  it("the invoice is held against the contract's amount, VAT included: equal — no note; typed over — says by how much", async () => {
    // Prod walk 2026-12-04: a 1 000 contract got an invoice for 1 180 and the card read «сверх договора на 180».
    defaults = { ...structuredClone(DEFAULTS), contract: { ...DEFAULTS.contract, amount: 1000 }, lines: [{ productId: null, name: "Xidmət müqaviləsi № 2026-041", unit: null, quantity: 1, unitPrice: 847.46 }] }
    await open()
    expect(q("contract-pack-gross")?.textContent).toBe("1 000,00 AZN")
    expect(q("contract-pack-contract-amount")?.textContent).toBe("1 000,00 AZN")
    expect(q("contract-pack-off")).toBeNull()
    await type(q("contract-pack-price-0"), "1000")
    expect(q("contract-pack-off")?.textContent).toBe("overContract(180,00 AZN)")
    // no invoice ticked — nothing to hold against the amount
    await click(q("contract-pack-take-invoice"))
    expect(q("contract-pack-contract-amount")).toBeNull()
    expect(q("contract-pack-off")).toBeNull()
  })

  it("the act follows the invoice: no invoice — no act; ticking the act brings the invoice back", async () => {
    await open()
    await click(q("contract-pack-take-invoice"))
    expect((q("contract-pack-take-act") as HTMLInputElement).checked).toBe(false)
    expect(q("contract-pack-gross")).toBeNull()
    expect(q("contract-pack-make")?.textContent).toBe("makeProtocolOnly")
    await click(q("contract-pack-take-act"))
    expect((q("contract-pack-take-invoice") as HTMLInputElement).checked).toBe(true)
  })

  it("the sums follow the typing, a comma is a decimal point", async () => {
    await open()
    await type(q("contract-pack-quantity-1"), "2,5")
    expect(q("contract-pack-sum-1")?.textContent).toBe("1 000,00")
    expect(q("contract-pack-net")?.textContent).toBe("3 500,00 AZN")
  })

  it("a line without a name stops the press and says which line", async () => {
    await open()
    await type(q("contract-pack-name-0"), "  ")
    expect(q("contract-pack-message")?.textContent).toBe("problemLineName(1)")
    expect((q("contract-pack-make") as HTMLButtonElement).disabled).toBe(true)
    expect(q("contract-pack-name-0")?.getAttribute("aria-invalid")).toBe("true")
  })

  it("a new line takes the cursor; a removed one is gone from the totals", async () => {
    await open()
    await click(q("contract-pack-add"))
    expect(document.activeElement).toBe(q("contract-pack-name-2"))
    await click(q("contract-pack-remove-0"))
    expect(q("contract-pack-net")?.textContent).toBe("1 200,00 AZN")
  })

  it("one press sends the ticked documents and the lines as numbers, then hands the made ones to the card", async () => {
    const onMade = await open()
    await type(q("contract-pack-price-0"), "2 600,50")
    await click(q("contract-pack-make"))
    await flush()
    expect(posted).toEqual([
      {
        protocol: true,
        invoice: true,
        act: true,
        lines: [
          { productId: null, name: "Внедрение CRM", unit: null, quantity: 1, unitPrice: 2600.5 },
          { productId: null, name: "Обучение сотрудников", unit: null, quantity: 3, unitPrice: 400 },
        ],
      },
    ])
    expect(onMade).toHaveBeenCalledWith({ protocol: { id: "doc-p", number: 1 }, invoice: { id: "inv-1", invoiceNumber: "INV-1" }, act: { id: "doc-a", number: 1 } })
  })

  it("without «Finance» the invoice and the act are locked with the reason, and the annex alone is made", async () => {
    defaults = { ...structuredClone(DEFAULTS), finance: "FINANCE_MODULE_OFF" }
    await open()
    expect(q("contract-pack-take-invoice")).toBeNull()
    expect(q("contract-pack-locked-invoice")?.textContent).toContain("lockFinanceChip")
    await click(q("contract-pack-locked-act"))
    expect(q("contract-pack-why")?.textContent).toBe("lockFinance")
    expect(q("contract-pack-make")?.textContent).toBe("makeProtocolOnly")
    await click(q("contract-pack-make"))
    await flush()
    expect(posted[0]).toMatchObject({ protocol: true, invoice: false, act: false })
  })

  it("what the contract already has is shown as there and not made again", async () => {
    defaults = { ...structuredClone(DEFAULTS), exists: { protocol: true, invoice: false } }
    await open()
    expect(q("contract-pack-there-protocol")).not.toBeNull()
    expect(q("contract-pack-make")?.textContent).toBe("makeN(2)")
  })

  it("a second press elsewhere: the server's refusal is said in words", async () => {
    answer = { status: 409, body: { success: false, code: "DOCUMENTS_EXIST" } }
    const onMade = await open()
    await click(q("contract-pack-make"))
    await flush()
    expect(q("contract-pack-message")?.textContent).toBe("errExists")
    expect(onMade).not.toHaveBeenCalled()
  })

  describe("a contract in two parts (owner 2026-12-08)", () => {
    const PARTS = {
      protocol: { id: "doc-p", number: 1, status: "draft" },
      currency: "AZN",
      oneTime: 6372,
      monthly: 1359.36,
      months: 12,
      open: false,
      billingDay: 10,
      advance: { stageId: "st-1", percent: 60, amount: 3823.2, invoiced: false },
      rest: [{ percent: 40, trigger: "act", eventText: null, amount: 2548.8 }],
    }

    it("offers the advance alone, and says when the rest comes — the monthly invoices, the share after the act, no act now", async () => {
      defaults = { ...structuredClone(DEFAULTS), exists: { protocol: true, invoice: false }, parts: PARTS }
      const onMade = await open()
      expect(q("contract-pack-there-protocol")?.textContent).toContain("partsProtocol(1)")
      expect(q("contract-pack-there-protocol")?.textContent).toContain("partsOneTime(6 372,00 AZN)")
      expect(q("contract-pack-advance")?.textContent).toContain("partsAdvance(60)")
      expect(q("contract-pack-advance-amount")?.textContent).toBe("partsAdvanceNote(3 823,20 AZN)")
      const later = q("contract-pack-later")!.textContent!
      expect(later).toContain("partsMonthlyLater(10,12)")
      expect(later).toContain("partsShare(40,2 548,80 AZN,partsWhenAct)")
      expect(q("contract-pack-no-act")?.textContent).toBe("partsNoAct")
      // no lines to type: the annex already holds them
      expect(q("contract-pack-line-0")).toBeNull()
      expect(q("contract-pack-make")?.textContent).toBe("partsMake")
      await click(q("contract-pack-make"))
      await flush()
      expect(posted).toEqual([{ advance: true }])
      expect(onMade).toHaveBeenCalledTimes(1)
    })

    it("an advance already invoiced, or none in the order, leaves nothing to press", async () => {
      defaults = { ...structuredClone(DEFAULTS), parts: { ...PARTS, advance: { ...PARTS.advance, invoiced: true } } }
      await open()
      expect(q("contract-pack-there-advance")).not.toBeNull()
      expect(q("contract-pack-message")?.textContent).toBe("partsAdvanceThere")
      expect((q("contract-pack-make") as HTMLButtonElement).disabled).toBe(true)

      await act(async () => root.unmount())
      root = createRoot(container)
      defaults = { ...structuredClone(DEFAULTS), parts: { ...PARTS, advance: null } }
      await open()
      expect(q("contract-pack-message")?.textContent).toBe("partsNoAdvance")
      expect((q("contract-pack-make") as HTMLButtonElement).disabled).toBe(true)
    })

    it("without «Finance» the advance is locked with the reason", async () => {
      defaults = { ...structuredClone(DEFAULTS), parts: PARTS, finance: "FINANCE_MODULE_OFF" }
      await open()
      expect(q("contract-pack-message")?.textContent).toBe("lockFinance")
      expect((q("contract-pack-make") as HTMLButtonElement).disabled).toBe(true)
    })
  })
})
