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

  it("shows a deal without a currency as the bare amount", () => {
    expect(pipelineText([{ valueAmount: 300, currency: null }], plain)).toBe("300")
  })
})
