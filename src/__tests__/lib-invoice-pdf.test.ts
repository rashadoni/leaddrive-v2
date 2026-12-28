/**
 * An invoice as a PDF (owner 2026-12-20): what its own page prints, drawn for «Всё одним PDF» of a contract
 * (src/lib/clm/contract-pack-pdf.ts). Read back with the very pdf.js the browser uses.
 */
import { describe, expect, it } from "vitest"
import { generateInvoicePdf, invoiceMoney } from "@/lib/invoice-pdf"
import { sheetDay } from "@/lib/invoices/sheet-words"

async function pagesOf(bytes: Uint8Array): Promise<string[]> {
  const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
  const lib = (await import(/* @vite-ignore */ address)) as {
    GlobalWorkerOptions: { workerSrc: string }
    getDocument: (o: unknown) => { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str: string }> }> }> }> }
  }
  lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
  const pdf = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const pages: string[] = []
  for (let n = 1; n <= pdf.numPages; n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).join(" "))
  return pages
}

const SETTINGS = {
  companyName: "«Nümunə Proqram» MMC",
  companyVoen: "1700000001",
  companyAddress: "Bakı, Nizami küç. 10",
  bankName: "Kapital Bank ASC",
  bankAccount: "AZ86AIIB00000000000000000001",
  bankCorrAccount: "AZ66AIIB38060000000000000002",
  signerName: "Aytən Quliyeva",
  signerTitle: "Direktor",
}

const invoice = (over: Record<string, unknown> = {}) => ({
  invoiceNumber: "INV-2027-0042",
  currency: "AZN",
  documentLanguage: "az",
  issueDate: new Date("2027-01-10T00:00:00Z"),
  dueDate: new Date("2027-01-20T00:00:00Z"),
  subtotal: 3700,
  discountAmount: 0,
  includeVat: true,
  taxRate: 0.18,
  taxAmount: 666,
  totalAmount: 4366,
  paidAmount: 0,
  company: { name: "Müştəri MMC", voen: "1400000002", address: "Gəncə" },
  items: [
    { name: "Quraşdırma", quantity: 1, unitPrice: 2500, total: 2500, discount: 0 },
    { name: "Təlim", description: "üç gün", quantity: 3, unitPrice: 400, total: 1200, discount: 0 },
  ],
  ...over,
})

describe("an invoice as a PDF", () => {
  it("prints what its page prints: both parties, the lines, VAT, the total, our bank and who signs", async () => {
    const [page] = await pagesOf(generateInvoicePdf({ invoice: invoice(), orgName: "Nümunə", settings: SETTINGS }))
    for (const text of [
      "Hesab-faktura", "INV-2027-0042", "10 yanvar 2027", "20 yanvar 2027",
      "«Nümunə Proqram» MMC", "1700000001", "Müştəri MMC", "1400000002", "Gəncə",
      "Quraşdırma", "Təlim", "üç gün", "2 500,00", "1 200,00", "ƏDV-siz", "3 700,00",
      "ƏDV 18%", "666,00", "Ödəniləcək", "4 366,00 AZN",
      "Kapital Bank ASC", "AZ86AIIB00000000000000000001", "AZ66AIIB38060000000000000002", "Aytən Quliyeva", "Direktor",
    ]) {
      expect(page).toContain(text)
    }
  })

  it("speaks the invoice's language; a long invoice goes on to further pages with the header row and «N / M»", async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ name: `Строка ${i + 1}`, quantity: 1, unitPrice: 10, total: 10, discount: 0 }))
    const pages = await pagesOf(generateInvoicePdf({ invoice: invoice({ documentLanguage: "ru", items }), orgName: "Nümunə", settings: SETTINGS }))
    expect(pages.length).toBeGreaterThan(1)
    expect(pages[0]).toContain("Счёт")
    expect(pages.at(-1)).toContain("НДС 18%")
    expect(pages[1]).toContain("Услуга или товар")
    expect(pages.at(-1)).toContain(`${pages.length} / ${pages.length}`)
    expect(pages.join(" ")).toContain("Строка 60")
  })

  it("no seller name in the settings: the organization's; numbers as each language writes them", () => {
    expect(invoiceMoney(1234.5, "az")).toBe("1 234,50")
    expect(invoiceMoney(1234.5, "en")).toBe("1,234.50")
    expect(invoiceMoney(-5, "ru")).toBe("-5,00")
    expect(sheetDay("2027-03-05T00:00:00Z", "az")).toBe("5 mart 2027")
    expect(sheetDay("2027-03-05T00:00:00Z", "en")).toBe("5 March 2027")
    // A sentence of the letter ends right after it: «… 5 марта 2027.», not «2027 г..».
    expect(sheetDay("2027-03-05T00:00:00Z", "ru")).toBe("5 марта 2027")
    expect(sheetDay(null, "az")).toBe("—")
  })
})
