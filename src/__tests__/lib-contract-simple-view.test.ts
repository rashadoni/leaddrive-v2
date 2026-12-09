/**
 * «Простой вид договоров» (owner 2026-11-30, mock «Простой вид договоров»,
 * «Давай»): the organization's switch (src/lib/clm/simple-view.ts), what the
 * contract card decides (src/lib/clm/simple-card.ts) and the clients' debt of
 * the list (src/lib/clm/contract-money.ts). The menu is checked against the
 * real menu, the next step against every role that opens a contract.
 */
import { describe, expect, it, vi } from "vitest"
import { navItems } from "@/lib/nav-items"
import { CONTRACTS_FULL_VIEW_HREFS, contractsSimpleViewOf, withContractsSimpleView, withoutFullViewEntries } from "@/lib/clm/simple-view"
import {
  approveOwnDraft,
  cardAmount,
  cardDay,
  daysLeft,
  nextStepOf,
  signingSummaryOf,
  simpleStageOf,
  trackPosition,
  type CardEnvelope,
} from "@/lib/clm/simple-card"
import { clientsDebtByCurrency } from "@/lib/clm/contract-money"

describe("the organization's switch", () => {
  it("is on until an administrator turns it off — for an organization that never opened the setting too", () => {
    expect(contractsSimpleViewOf(null)).toBe(true)
    expect(contractsSimpleViewOf({})).toBe(true)
    expect(contractsSimpleViewOf({ contracts: {} })).toBe(true)
    expect(contractsSimpleViewOf({ contracts: { simpleView: true } })).toBe(true)
    expect(contractsSimpleViewOf({ contracts: { simpleView: false } })).toBe(false)
    // only an explicit false turns it off: a broken value is not «off»
    expect(contractsSimpleViewOf({ contracts: { simpleView: "no" } })).toBe(true)
    expect(contractsSimpleViewOf({ contracts: [] })).toBe(true)
    expect(contractsSimpleViewOf("garbage")).toBe(true)
  })

  it("is written without touching anything else the organization keeps in its settings", () => {
    const settings = { invoice: { companyName: "«Nümunə» MMC" }, contracts: { numbering: "own" }, fundBalanceSource: "crm" }
    expect(withContractsSimpleView(settings, false)).toEqual({
      invoice: { companyName: "«Nümunə» MMC" },
      contracts: { numbering: "own", simpleView: false },
      fundBalanceSource: "crm",
    })
    expect(withContractsSimpleView(null, true)).toEqual({ contracts: { simpleView: true } })
    expect(contractsSimpleViewOf(withContractsSimpleView(withContractsSimpleView(settings, false), true))).toBe(true)
  })

  it("leaves six entries of the real menu's eleven: contracts, counterparties, templates, our details, deadlines, analytics", () => {
    const contracts = navItems.filter((item) => item.group === "Contracts Control")
    expect(contracts).toHaveLength(11)
    // every entry the simple view hides is an entry the menu really has
    expect(CONTRACTS_FULL_VIEW_HREFS.filter((href) => !contracts.some((item) => item.href === href))).toEqual([])
    // «Сроки и обязательства» stays since 2026-12-02 (mock «Договор после подписи»).
    // «Bizim rekvizitlər» since 2026-12-03: a Contracts-only client fills our side of the contract nowhere else.
    // «Контрагенты» since 2026-12-03: a Contracts-only client sees who they have contracts with nowhere else.
    expect(withoutFullViewEntries(contracts, true).map((item) => item.href)).toEqual(["/contracts", "/contracts/counterparties", "/contracts/templates", "/contracts/requisites", "/contracts/milestones", "/contracts/analytics"])
    expect(withoutFullViewEntries(contracts, false)).toHaveLength(11)
    // nothing outside the contracts group is touched
    const rest = navItems.filter((item) => item.group !== "Contracts Control")
    expect(withoutFullViewEntries(rest, true)).toHaveLength(rest.length)
  })
})

const signer = (fullName: string, status: string, extra: Partial<CardEnvelope["signers"][number]> = {}) => ({ fullName, role: "signer", status, ...extra })
const out: CardEnvelope = { status: "sent", signers: [signer("Rəşad Nümunəli", "signed", { signedAt: "2026-12-01T09:00:00Z" }), signer("Fərid Kaspiyev", "viewed", { viewedAt: "2026-12-01T14:05:00Z" }), { fullName: "Mühasib", role: "cc", status: "sent" }] }
const done: CardEnvelope = { status: "completed", completedAt: "2026-12-02T10:00:00Z", signers: [signer("Rəşad Nümunəli", "signed"), signer("Fərid Kaspiyev", "signed")] }

describe("where a contract stands", () => {
  it("reads the database's statuses as a person does", () => {
    const stage = (status: string, envelopes: CardEnvelope[] = []) => simpleStageOf({ status, envelopes })
    expect(stage("draft")).toBe("draft")
    expect(stage("pending_approval")).toBe("pending")
    expect(stage("rejected")).toBe("rejected")
    // approved is two things to a person: nothing sent yet, or out for signing
    expect(stage("approved")).toBe("approved")
    expect(stage("approved", [out])).toBe("signing")
    expect(stage("approved", [{ ...out, status: "voided" }])).toBe("approved")
    expect(stage("active", [done])).toBe("active")
    expect(stage("renewing")).toBe("active")
    for (const ended of ["expired", "renewed", "terminated", "cancelled"]) expect(stage(ended)).toBe("other")
  })

  it("places it on the track, and takes an ended contract off it", () => {
    expect((["draft", "pending", "rejected", "approved", "signing", "active", "other"] as const).map(trackPosition)).toEqual([0, 0, 0, 1, 2, 3, null])
  })

  it("counts signers, not people who only get a copy, and names who is still awaited", () => {
    expect(signingSummaryOf({ envelopes: [out] })).toEqual({ kind: "open", signed: 1, total: 2, waitingFor: "Fərid Kaspiyev", waitingOpened: true, on: null })
    expect(signingSummaryOf({ envelopes: [done] })).toMatchObject({ kind: "signed", signed: 2, total: 2, on: "2026-12-02T10:00:00Z" })
    // a contract sent again after an amendment is waiting again, whatever was finished before
    expect(signingSummaryOf({ envelopes: [done, out] }).kind).toBe("open")
    expect(signingSummaryOf({ envelopes: [], paperSignedOn: "2026-11-20T00:00:00Z" })).toMatchObject({ kind: "paper", on: "2026-11-20T00:00:00Z" })
    expect(signingSummaryOf({ envelopes: [{ ...out, status: "voided" }] }).kind).toBe("none")
  })
})

describe("the one thing to do now", () => {
  const director = { isAdmin: true, canWrite: true, canInvoice: true }
  const manager = { isAdmin: false, canWrite: true, canInvoice: true }
  const sales = { isAdmin: false, canWrite: false, canInvoice: false }

  it("a director sends a draft for signature at once; a manager asks the director; a reader is offered nothing", () => {
    expect(nextStepOf({ stage: "draft", ...director })?.actions).toEqual(["send_for_signature", "paper"])
    expect(nextStepOf({ stage: "draft", ...manager })?.actions).toEqual(["ask_approval"])
    expect(nextStepOf({ stage: "draft", ...sales })?.actions).toEqual([])
  })

  // A contract made by accepting a quote has its prices but no text (owner 2026-12-05): writing it comes first.
  it("a draft without text asks for its text before anything else — even before its documents", () => {
    expect(nextStepOf({ stage: "draft", ...director, hasText: false, documents: "some" })).toMatchObject({ text: "nextWriteText", actions: ["write_text"] })
    expect(nextStepOf({ stage: "approved", ...manager, hasText: false, documents: "none" })?.actions).toEqual(["write_text"])
    expect(nextStepOf({ stage: "draft", ...sales, hasText: false })?.actions).toEqual([])
    expect(nextStepOf({ stage: "draft", ...director, hasText: true, documents: "some" })?.actions).toEqual(["send_for_signature", "paper"])
  })

  // A contract in two parts has its Əlavə №1 from the wizard; its advance is the next document (owner 2026-12-08).
  it("a contract in two parts whose advance has no invoice offers «Создать документы» for it — to whoever may invoice", () => {
    expect(nextStepOf({ stage: "draft", ...director, documents: "advance" })).toMatchObject({ text: "nextMakeDocuments", why: "nextMakeAdvanceWhy", actions: ["make_documents", "send_for_signature", "paper"] })
    expect(nextStepOf({ stage: "draft", ...manager, documents: "advance" })?.actions).toEqual(["make_documents", "ask_approval"])
    // without the right to invoice the advance is not this person's: they go on to signing
    expect(nextStepOf({ stage: "draft", isAdmin: false, canWrite: true, canInvoice: false, documents: "advance" })?.actions).toEqual(["ask_approval"])
    // the text still comes first
    expect(nextStepOf({ stage: "draft", ...director, hasText: false, documents: "advance" })?.actions).toEqual(["write_text"])
  })

  it("only a director answers a request; the manager who asked waits", () => {
    expect(nextStepOf({ stage: "pending", ...director })?.actions).toEqual(["approve", "return"])
    expect(nextStepOf({ stage: "pending", ...manager })).toMatchObject({ text: "nextPendingWaiting", actions: [] })
  })

  it("a returned contract goes back to draft by whoever may change it", () => {
    expect(nextStepOf({ stage: "rejected", ...manager })?.actions).toEqual(["reopen"])
    expect(nextStepOf({ stage: "rejected", ...sales })?.actions).toEqual([])
  })

  it("an approved contract goes for signature; one out for signature shows who signed; one in force leads to its documents", () => {
    expect(nextStepOf({ stage: "approved", ...manager })?.actions).toEqual(["send_for_signature", "paper"])
    expect(nextStepOf({ stage: "approved", ...sales })?.actions).toEqual([])
    expect(nextStepOf({ stage: "signing", ...sales })?.actions).toEqual(["show_signing"])
    expect(nextStepOf({ stage: "active", ...director })?.actions).toEqual(["create_invoice", "show_documents"])
    // a person who does not see invoices is not offered to issue one
    expect(nextStepOf({ stage: "active", ...sales })?.actions).toEqual(["show_documents"])
    expect(nextStepOf({ stage: "other", ...director })).toBeNull()
  })

  // Owner 2026-12-07: after «Создать документы» and the signature the main button was «Выставить счёт», and it made a
  // second invoice for the same 18 000 while the pack's own sat in drafts.
  it("a contract in force with a draft invoice asks to send that one, not to issue another", () => {
    expect(nextStepOf({ stage: "active", ...director, invoice: { draft: true, refusal: "FULLY_INVOICED" } }))
      .toMatchObject({ text: "nextSendInvoice", actions: ["open_invoice", "show_documents"] })
    expect(nextStepOf({ stage: "active", ...director, invoice: { draft: false, refusal: "FULLY_INVOICED" } }))
      .toMatchObject({ text: "nextAllInvoiced", actions: ["show_documents"] })
    expect(nextStepOf({ stage: "active", ...director, invoice: { draft: false, refusal: "MONTH_ALREADY_INVOICED" } }))
      .toMatchObject({ text: "nextMonthInvoiced", actions: ["show_documents"] })
    expect(nextStepOf({ stage: "active", ...director, invoice: { draft: false, refusal: "USE_PAYMENT_SCHEDULE" } }))
      .toMatchObject({ text: "nextActive", why: "nextUseScheduleWhy", actions: ["show_documents"] })
    expect(nextStepOf({ stage: "active", ...director, invoice: { draft: false, refusal: null } })?.actions).toEqual(["create_invoice", "show_documents"])
    // invoices not read yet — as before
    expect(nextStepOf({ stage: "active", ...director, invoice: null })?.actions).toEqual(["create_invoice", "show_documents"])
    // a person who does not see invoices is told nothing about them
    expect(nextStepOf({ stage: "active", ...sales, invoice: { draft: true, refusal: null } })?.actions).toEqual(["show_documents"])
    // a deadline still comes first
    expect(nextStepOf({ stage: "active", ...director, deadline: { party: "ours", state: "overdue" }, invoice: { draft: true, refusal: null } })?.text).toBe("nextOurOverdue")
  })

  // Owner 2026-12-07: a renewal brings the old prices as a draft protocol; until it is signed nothing is invoiced monthly.
  it("a contract in force whose price protocol waits for signature asks for that before an invoice", () => {
    expect(nextStepOf({ stage: "active", ...director, protocolToSign: true, invoice: { draft: false, refusal: null } }))
      .toMatchObject({ text: "nextSignProtocol", why: "nextSignProtocolWhy", actions: ["show_documents"] })
    // a draft invoice waiting to go out still comes first; a deadline before both
    expect(nextStepOf({ stage: "active", ...director, protocolToSign: true, invoice: { draft: true, refusal: null } })?.text).toBe("nextSendInvoice")
    expect(nextStepOf({ stage: "active", ...director, protocolToSign: true, deadline: { party: "ours", state: "soon" } })?.text).toBe("nextDeadlineSoon")
    // someone who cannot write contracts is not asked to send it for signing
    expect(nextStepOf({ stage: "active", ...sales, protocolToSign: true })?.text).toBe("nextActive")
  })

  // Owner 2026-12-07, «пофикси»: a letter proposing to end the contract by agreement went out — the card asks whether
  // the other side agreed, before anything else about a contract that is ending.
  it("a proposal to end it by agreement, still open, comes first on a contract in force", () => {
    expect(nextStepOf({ stage: "active", ...director, terminationOffer: true, autoRenewDecide: true, deadline: { party: "counterparty", state: "overdue" }, invoice: { draft: true, refusal: null } }))
      .toMatchObject({ text: "nextTerminationOffer", why: "nextTerminationOfferWhy", actions: ["terminate_by_letter"] })
    // someone who cannot write contracts is not asked to end it
    expect(nextStepOf({ stage: "active", ...sales, terminationOffer: true })?.text).toBe("nextActive")
    // only a contract in force
    expect(nextStepOf({ stage: "signing", ...director, terminationOffer: true })?.text).toBe("nextSigning")
  })

  it("a director's own draft: filed, then approved, in that order — and nothing is approved that was not filed", async () => {
    const calls: string[] = []
    const file = vi.fn(async () => { calls.push("file"); return true })
    const approve = vi.fn(async () => { calls.push("approve"); return true })
    expect(await approveOwnDraft({ file, approve })).toBe("approved")
    expect(calls).toEqual(["file", "approve"])

    const refused = vi.fn(async () => true)
    expect(await approveOwnDraft({ file: async () => false, approve: refused })).toBe("not_filed")
    expect(refused).not.toHaveBeenCalled()
    // filed and not approved: the contract waits for approval, and the caller must not open the signing window
    expect(await approveOwnDraft({ file: async () => true, approve: async () => false })).toBe("not_approved")
  })
})

describe("figures as the card writes them", () => {
  it("writes a sum as the contract's text does, and as English does in English", () => {
    expect(cardAmount(14400, "az")).toBe("14 400,00")
    expect(cardAmount(1250.5, "ru")).toBe("1 250,50")
    expect(cardAmount(1234567.891, "en")).toBe("1,234,567.89")
    expect(cardAmount(0, "az")).toBe("0,00")
  })

  it("writes a day as 30.11.2026 and counts whole days to the last one", () => {
    expect(cardDay("2026-11-30T00:00:00.000Z")).toBe("30.11.2026")
    expect(cardDay(null)).toBeNull()
    expect(cardDay("not a date")).toBeNull()
    const now = new Date("2026-12-01T15:30:00.000Z")
    expect(daysLeft("2027-11-30T00:00:00.000Z", now)).toBe(364)
    expect(daysLeft("2026-12-01T00:00:00.000Z", now)).toBe(0)
    expect(daysLeft("2026-11-30T00:00:00.000Z", now)).toBe(-1)
    expect(daysLeft(null, now)).toBeNull()
  })
})

describe("clients' debt on the list", () => {
  it("adds what is owed per currency and never one currency to another", () => {
    const debt = clientsDebtByCurrency([
      { status: "sent", balanceDue: 1200, currency: "AZN" },
      { status: "overdue", balanceDue: 7250.4, currency: "AZN" },
      { status: "partially_paid", balanceDue: 600, currency: "USD" },
      // nothing is owed on these
      { status: "paid", balanceDue: 0, currency: "AZN" },
      { status: "draft", balanceDue: 900, currency: "AZN" },
      { status: "cancelled", balanceDue: 500, currency: "AZN" },
      { status: "refunded", balanceDue: 300, currency: "EUR" },
      { status: "sent", balanceDue: -40, currency: "EUR" },
    ])
    expect(debt).toEqual([
      { currency: "AZN", debt: 8450.4 },
      { currency: "USD", debt: 600 },
    ])
    expect(clientsDebtByCurrency([])).toEqual([])
  })
})
