/** October of the approved mockup (docs/mockups/vat), worked out by the real `vatMonths`: the screen's tests show its figures. */
import { vatMonths, type InvoiceRow } from "@/lib/finance/vat/chain"
import type { VatView } from "@/lib/finance/vat/types"

const SUPPLIERS: [id: string, serial: string, day: string, name: string, net: number, before: number, paid: number, state?: InvoiceRow["state"]][] = [
  ["p0", "MT260810000214", "2026-08-27", "«Abşeron Təchizat» MMC", 1240000, 111600, 111600], ["p1", "MT260910000351", "2026-09-22", "«İşıq Enerji» MMC", 385050, 0, 69309],
  ["p2", "MT261010000102", "2026-10-02", "«Sahil İcarə» MMC", 500000, 0, 90000], ["p3", "MT261010000118", "2026-10-05", "«Data Server» MMC", 620000, 0, 111600],
  ["p4", "MT261010000167", "2026-10-09", "«Ofis Ləvazimat» MMC", 148000, 0, 26640], ["p5", "MT261010000204", "2026-10-14", "«Kabel Şəbəkə» MMC", 294000, 0, 26460],
  ["p6", "MT261010000231", "2026-10-19", "«Yol Logistika» MMC", 76000, 0, 13680], ["p7", "MT261010000245", "2026-10-21", "«Su Kanal» ASC", 64050, 0, 11529],
  ["p8", "MT261010000301", "2026-10-26", "«Texno Servis» MMC", 850000, 0, 0], ["p9", "MT261010000317", "2026-10-28", "«Reklam Evi» MMC", 215000, 0, 0],
  ["p-link", "MT261010000260", "2026-10-22", "«Memar Dizayn» MMC", 300000, 0, 0], ["p-approve", "MT261010000288", "2026-10-25", "«Təmiz Ofis» MMC", 100000, 0, 18000, "awaiting"],
]
const CUSTOMERS: [name: string, day: string, net: number, sale: number][] = [
  ["«Xəzər Ticarət» MMC", "2026-10-07", 1400000, 1900000], ["«Günəş Otel» MMC", "2026-10-09", 960000, 0], ["«Araz Klinika» MMC", "2026-10-16", 725000, 1790000],
  ["«Kür Anbar» MMC", "2026-10-21", 518250, 0], ["«Mavi Dəniz» MMC", "2026-10-28", 400000, 0],
]

export function vatView(): VatView {
  const row = (id: string, serial: string, direction: "inbox" | "outbox", day: string, name: string, net: number, state: InvoiceRow["state"] = "accepted"): InvoiceRow =>
    ({ id, serial, direction, kind: "defaultInvoice", state, day, party: name, name, net18: net, vat: Math.round(net * 0.18), goods18: 0, net0: 0, netExempt: 0, sources: [] })
  const cancelled = row("p-void", "MT260910000298", "inbox", "2026-09-18", "«Çap Evi» MMC", 53500)
  const payments = [
    ...SUPPLIERS.flatMap(([id, , day, , , before, paid]) => [
      ...(before ? [{ id: `${id}-0`, invoiceId: id, day: "2026-09-10", vat: before }] : []), ...(paid ? [{ id: `${id}-1`, invoiceId: id, day: day > "2026-10" ? day : "2026-10-08", vat: paid }] : []),
    ]),
    { id: "void-0", invoiceId: "p-void", day: "2026-09-20", vat: 9630 }, { id: "bank:b-1", invoiceId: null, day: "2026-10-22", vat: 54000 },
  ]
  const invoices = [
    ...SUPPLIERS.map(([id, serial, day, name, net, , , state]) => row(id, serial, "inbox", day, name, net, state)),
    ...CUSTOMERS.flatMap(([name, , , sale], i) => (sale ? [row(`s${i}`, `MT2610S${i}`, "outbox", "2026-10-03", name, sale)] : [])),
  ]
  const facts = {
    start: "2026-09", openingDebt: 1845000, payments,
    receipts: [
      ...CUSTOMERS.map(([name, day, net], i) => ({ id: `pay:${i}`, day, party: name, name, amount: net, net, old: i === 1 || i === 3 })),
      { id: "bank:b-2", day: "2026-10-26", party: "x", name: "«Şəfəq Market» MMC", amount: 236000, net: null, old: false },
    ],
    later: {}, special: { "2026-09": [] },
  }
  const [september] = vatMonths({ ...facts, declared: {}, invoices: [...invoices, cancelled] }, "2026-09")
  const months = vatMonths({ ...facts, declared: { "2026-09": { lines: september.lines, states: september.states } }, invoices: [...invoices, { ...cancelled, state: "void" }] }, "2026-10")
  const october = months[1]
  return {
    today: "2026-11-10",
    companies: [{ voen: "1400000001", name: "«Nümunə Servis» MMC", count: 23, readAt: "2026-11-10T05:40:00.000Z" }],
    profile: { ownVoen: "1400000001", ownName: "«Nümunə Servis» MMC", startMonth: "2026-09", openingDebt: 1845000, locked: true },
    months: [
      { month: "2026-07", sum: 318420, state: "sent", questions: 0 }, { month: "2026-08", sum: 190420, state: "sent", questions: 0 }, { month: "2026-09", sum: 224815, state: "moved", questions: 0 },
      { month: "2026-10", sum: october.lines["326"].vat, state: "questions", questions: 4 }, { month: "2026-11", sum: 81240, state: "running", questions: 0 },
    ],
    month: {
      month: "2026-10", state: "questions", due: "2026-11-20", ready: false, earlierOpen: null, lines: october.lines, declared: null,
      questions: [
        { kind: "payment", id: "bank:b-1", day: "2026-10-22", vat: 54000, name: "«Memar Dizayn» MMC", label: "ƏDV", likely: { id: "p-link", serial: "MT261010000260", name: "«Memar Dizayn» MMC", sure: false } },
        { kind: "awaiting", id: "p-approve", serial: "MT261010000288", name: "«Təmiz Ofis» MMC", vat: 18000 },
        { kind: "receipt", id: "bank:b-2", day: "2026-10-26", name: "«Şəfəq Market» MMC", amount: 236000, mode: "gross", label: "Avans", source: "bank" },
        { kind: "special", id: "2026-10" },
      ],
      blockers: [],
      purchases: october.purchasesView.map((p) => ({
        id: p.id, serial: p.invoice.serial, day: p.invoice.day, name: p.invoice.name, vat: p.invoice.vat, before: p.before, offset: p.offset, restored: p.restored, left: p.left, state: p.state, later: false,
        payments: payments.filter((x) => x.invoiceId === p.id).map((x) => ({ id: x.id, day: x.day, vat: x.vat })),
      })),
      receipts: october.receiptsView.map((r) => ({ id: r.id, day: r.day, name: r.name, amount: r.amount, net: r.net, advance: r.advance, foreign: false, mode: "gross", source: "bank", label: "" })),
      answers: [], said: [],
    },
  }
}
