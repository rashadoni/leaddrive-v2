// «E-qaimə»: in which group an invoice stands, what the month brought, and which bill may be the same purchase
// (docs/mockups/e-qaime). The database is e-qaime-postgres.test.ts, the screens e-qaime-screens-ui.test.ts.
import { describe, expect, it } from "vitest"
import { byGroup, daysSince, eQaimeGroup, monthSides, similarBill, type EQaimeGroup } from "@/lib/finance/e-qaime-board"

const group = (direction: "inbox" | "outbox", status: string, over: { kind?: string | null; written?: boolean } = {}) => eQaimeGroup({ direction, status, kind: over.kind === undefined ? "defaultInvoice" : over.kind, written: over.written ?? false })

describe("where an invoice stands", () => {
  it("incoming: our answer first, then the payment, then nothing is left to do", () => {
    expect(["onApproval", "onApprovalEdited", "updateApproval"].map((status) => group("inbox", status))).toEqual(["answer", "answer", "answer"])
    // Written already or not, the portal still waits for an answer.
    expect(group("inbox", "onApproval", { written: true })).toBe("answer")
    expect(["approved", "approvedBySystem", "acceptedBySystem"].map((status) => group("inbox", status))).toEqual(["pay", "pay", "pay"])
    expect(group("inbox", "approved", { written: true })).toBe("done")
    expect(["returnInvoice", "advanceInvoice", "agent", "exportNoteInvoice"].map((kind) => group("inbox", "approved", { kind }))).toEqual(["done", "done", "done", "done"])
    expect(["canceled", "cancelled", "rejected", "deleted"].map((status) => group("inbox", status))).toEqual(["off", "off", "off", "off"])
  })
  it("outgoing: what the customer refused stands apart from what was cancelled", () => {
    expect(["rejected", "onApproval", "approved", "canceled"].map((status) => group("outbox", status))).toEqual(["refused", "sent", "agreed", "off"])
  })
  it("reads the longest waiting first, and what is done from the newest", () => {
    const rows = [["a", "2026-12-10"], ["b", "2026-12-01"], ["c", "2026-12-20"]].map(([number, day]) => ({ number, day, group: "answer" as EQaimeGroup }))
    expect(byGroup(rows, "answer").map((row) => row.number)).toEqual(["b", "a", "c"])
    expect(byGroup(rows.map((row) => ({ ...row, group: "done" as const })), "done").map((row) => row.number)).toEqual(["c", "a", "b"])
    expect(daysSince("2026-12-12", "2026-12-28")).toBe(16)
  })
})

it("the month counts what was bought and sold with the tax; returns take off, advances and the cancelled are left out", () => {
  const one = (direction: string, net: string, kind = "defaultInvoice", status = "approved") => ({ direction, kind, status, net, vat: String(Number(net) * 0.18) })
  expect(monthSides([one("inbox", "1000"), one("inbox", "500", "defaultInvoice", "canceled"), one("outbox", "200", "returnInvoice"), one("inbox", "700", "advanceInvoice"), one("outbox", "3000"), one("outbox", "50", "defaultInvoice", "rejected")]))
    .toEqual({ bought: { count: 2, sum: 944, vat: 144 }, sold: { count: 1, sum: 3540, vat: 540 } })
})

describe("a bill that may be this very purchase", () => {
  const invoice = { party: { name: "«Sürət Net» MMC", companyId: null as string | null }, total: 1180, day: "2026-12-20" }
  const bill = (over: object = {}) => ({ id: "b", number: "A-1158", title: "İnternet", day: "2026-12-20", vendorId: null, vendorName: "«sürət net» mmc", total: 1180, ...over })
  it("is of the same supplier, for the same sum, within 45 days", () => {
    expect(similarBill(invoice, [bill()])?.number).toBe("A-1158")
    expect(similarBill({ ...invoice, party: { name: "Başqa ad", companyId: "co-1" } }, [bill({ vendorId: "co-1" })])?.id).toBe("b")
    expect([bill({ total: 1180.01 }), bill({ vendorName: "Başqa" }), bill({ day: "2026-10-01" })].map((other) => similarBill(invoice, [other]))).toEqual([null, null, null])
  })
})
