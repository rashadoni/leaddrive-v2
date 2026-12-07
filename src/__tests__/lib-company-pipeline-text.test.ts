import { describe, expect, it } from "vitest"
import { pipelineText } from "@/lib/companies/pipeline-text"

const plain = (amount: number) => String(amount)

describe("the pipeline figure on a company's page", () => {
  it("keeps each currency apart instead of adding them under one sign", () => {
    expect(pipelineText([
      { valueAmount: 1000, currency: "AZN" },
      { valueAmount: 500, currency: "USD" },
      { valueAmount: 250, currency: "AZN" },
    ], plain)).toBe("1250 AZN · 500 USD")
  })

  it("is a plain zero when no open deal has money", () => {
    expect(pipelineText([], plain)).toBe("0")
    expect(pipelineText([{ valueAmount: 0, currency: "AZN" }], plain)).toBe("0")
  })

  it("adds amounts the API sends as text (Prisma's Decimal) as numbers, not as strings", () => {
    // fanumsec 2026-12-07: one 8000 AZN deal showed as «08000 AZN» — «0» + «8000».
    expect(pipelineText([{ valueAmount: "8000", currency: "AZN" }], plain)).toBe("8000 AZN")
    expect(pipelineText([
      { valueAmount: "8000", currency: "AZN" },
      { valueAmount: "1500.50", currency: "AZN" },
      { valueAmount: "0", currency: "USD" },
    ], plain)).toBe("9500.5 AZN")
  })

  it("shows a deal without a currency as the bare amount", () => {
    expect(pipelineText([{ valueAmount: 300, currency: null }], plain)).toBe("300")
  })
})
