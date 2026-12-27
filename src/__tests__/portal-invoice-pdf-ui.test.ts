// @vitest-environment jsdom
/** The invoice a customer opens from its link offers the PDF the seller's card promises — unpaid, paid or cancelled. */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

vi.mock("next/navigation", () => ({ useParams: () => ({ token: "t-1" }), useSearchParams: () => new URLSearchParams() }))
import Page from "@/app/portal/invoice/[token]/page"

const view = (status: string, balanceDue: number) => ({
  sellerName: "Nümunə", invoiceNumber: "INV-1", title: "Loqo", status, issueDate: "2026-12-01", dueDate: "2026-12-16", paidAt: null, recipientName: null, currency: "AZN", subtotal: 100,
  discountAmount: 0, taxAmount: 0, totalAmount: 100, paidAmount: 100 - balanceDue, balanceDue, items: [{ name: "Loqo", description: null, quantity: 1, unitPrice: 100, total: 100 }],
  onlinePayment: { available: false, reason: "off" },
})

describe("the customer's page of an invoice", () => {
  let host: HTMLElement
  let root: Root
  beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement("div")); root = createRoot(host) })
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })

  it.each([["sent", 100], ["paid", 0], ["cancelled", 100]])("%s: «PDF yüklə» leads to the file of this link", async (status, balance) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true, data: view(status, balance) })))
    await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, createElement(Page))) })
    const link = host.querySelector<HTMLAnchorElement>("[data-testid='invoice-pdf']")
    expect(link?.textContent).toBe("PDF yüklə")
    expect(link?.getAttribute("href")).toBe("/api/v1/public/invoices/t-1/pdf")
    expect(host.querySelectorAll("[data-testid='invoice-pdf']")).toHaveLength(1)
  })

  it("in English a day stands before the month", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true, data: { ...view("sent", 100), dueDate: "2027-01-12" } })))
    await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "Asia/Baku" } as never, createElement(Page))) })
    expect(host.textContent).toContain("12/01/2027")
  })
})
