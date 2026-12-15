/**
 * The organisation's currency read for the document, and why it is never remembered on the server.
 *
 * One process renders documents for every organisation: a currency remembered there would put one company's
 * manats on another company's page. The root layout reads it per request (`readOrgCurrencyForDocument`) and the
 * browser remembers it (`rememberOrgCurrency`, a no-op here). See org-currency-on-screen-ui.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({
  prisma: { organization: { findUnique: vi.fn() }, currency: { findFirst: vi.fn() } },
}))

import { prisma } from "@/lib/prisma"
import { readOrgCurrencyForDocument, resetOrgCurrencyDocumentCache } from "@/lib/org-default-currency"
import { DEFAULT_CURRENCY, defaultCurrencyCode, getCurrencySymbol, rememberOrgCurrency } from "@/lib/currency"
import { fmtAmount } from "@/lib/utils"
import { getRlsContext } from "@/lib/rls-context"

function organisation(invoiceDefault: string | null, base: string | null) {
  vi.mocked(prisma.organization.findUnique).mockResolvedValue(
    { settings: invoiceDefault ? { invoice: { defaultCurrency: invoiceDefault } } : {} } as never,
  )
  vi.mocked(prisma.currency.findFirst).mockResolvedValue((base ? { code: base } : null) as never)
}

beforeEach(() => {
  resetOrgCurrencyDocumentCache()
  vi.mocked(prisma.organization.findUnique).mockReset()
  vi.mocked(prisma.currency.findFirst).mockReset()
})

afterEach(() => {
  rememberOrgCurrency(null)
})

describe("on the server", () => {
  it("never remembers an organisation's currency — the next document may be another company's", () => {
    rememberOrgCurrency("AZN")
    expect(defaultCurrencyCode()).toBe(DEFAULT_CURRENCY)
    expect(getCurrencySymbol()).toBe(getCurrencySymbol(DEFAULT_CURRENCY))
    expect(fmtAmount(5)).toBe(`5 ${getCurrencySymbol(DEFAULT_CURRENCY)}`)
  })
})

describe("readOrgCurrencyForDocument", () => {
  it("reads the organisation's currency inside its own tenant context", async () => {
    let readAs: string | undefined
    vi.mocked(prisma.organization.findUnique).mockImplementation((async () => {
      readAs = getRlsContext()?.orgId
      return { settings: { invoice: { defaultCurrency: "AZN" } } }
    }) as never)
    expect(await readOrgCurrencyForDocument("org-1")).toBe("AZN")
    expect(readAs).toBe("org-1")
  })

  it("falls back to the base currency, as the forms do", async () => {
    organisation(null, "EUR")
    expect(await readOrgCurrencyForDocument("org-2")).toBe("EUR")
  })

  it("keeps an answer a minute per organisation, then reads again", async () => {
    organisation("AZN", null)
    const now = 1_000_000
    expect(await readOrgCurrencyForDocument("org-1", now)).toBe("AZN")
    organisation("USD", null)
    expect(await readOrgCurrencyForDocument("org-1", now + 59_000)).toBe("AZN")
    expect(await readOrgCurrencyForDocument("org-3", now + 59_000)).toBe("USD")
    expect(await readOrgCurrencyForDocument("org-1", now + 61_000)).toBe("USD")
  })

  it("asks nothing without an organisation, and a failed read is no answer rather than an error", async () => {
    expect(await readOrgCurrencyForDocument(null)).toBeNull()
    expect(await readOrgCurrencyForDocument("")).toBeNull()
    expect(prisma.organization.findUnique).not.toHaveBeenCalled()
    vi.mocked(prisma.organization.findUnique).mockRejectedValue(new Error("database blinked"))
    expect(await readOrgCurrencyForDocument("org-1")).toBeNull()
  })
})
