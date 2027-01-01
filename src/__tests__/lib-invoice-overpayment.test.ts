import { describe, it, expect } from "vitest"
import { exceedsOutstanding } from "@/lib/invoice-calculations"

// Regression for the Strix pentest finding M-3: POST /api/v1/invoices/[id]/payments
// recorded any amount without comparing it to the balance, so paidAmount grew
// past totalAmount. The manual route now rejects a payment above the remainder.

describe("exceedsOutstanding (pentest M-3)", () => {
  it("rejects paying more than is owed", () => {
    expect(exceedsOutstanding(150, 100, 0)).toBe(true)   // 150 on a 100 invoice
    expect(exceedsOutstanding(100, 100, 100)).toBe(true) // already fully paid
    expect(exceedsOutstanding(60, 100, 50)).toBe(true)   // 50 left, paying 60
  })

  it("allows paying up to the remainder", () => {
    expect(exceedsOutstanding(100, 100, 0)).toBe(false)  // full payment
    expect(exceedsOutstanding(50, 100, 50)).toBe(false)  // exact remainder
    expect(exceedsOutstanding(40, 100, 50)).toBe(false)  // partial
  })

  it("tolerates sub-cent rounding", () => {
    expect(exceedsOutstanding(50.004, 100, 50)).toBe(false) // within a cent
    expect(exceedsOutstanding(50.02, 100, 50)).toBe(true)   // over by 2 cents
  })
})
