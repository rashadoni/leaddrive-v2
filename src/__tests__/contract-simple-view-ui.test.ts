// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractNextStep, ContractSimpleSection, ContractSimpleTiles, ContractStageTrack, openSimpleSection } from "@/components/contracts/contract-simple-view"
import { nextStepOf, signingSummaryOf, type CardEnvelope } from "@/lib/clm/simple-card"
import { readHint } from "./helpers/hint"

/**
 * The contract card of «Простой вид договоров» (owner 2026-11-30, mock,
 * «Давай») on real React in jsdom: what a person sees on the track and the four
 * figures, which button «what to do now» offers to whom, and that a section is
 * a line in the simple view and the block itself in the full one. Keys stand in
 * for the translated words.
 */
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

const render = (element: ReturnType<typeof createElement>) => act(async () => root.render(element))
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const click = (el: Element | null) => act(async () => (el as HTMLElement).click())
const typeInto = (el: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })

const out: CardEnvelope = { status: "sent", signers: [{ fullName: "Rəşad Nümunəli", role: "signer", status: "signed" }, { fullName: "Fərid Kaspiyev", role: "signer", status: "viewed" }] }
const none = signingSummaryOf({ envelopes: [] })
const open = signingSummaryOf({ envelopes: [out] })

describe("the track of statuses", () => {
  it("marks what is behind, where the contract is now, and what the wait is for", async () => {
    await render(createElement(ContractStageTrack, { stage: "signing", signing: open, endDate: "2027-11-30T00:00:00.000Z" }))
    const steps = [...container.querySelectorAll("[data-step]")].map((el) => [el.getAttribute("data-step"), el.getAttribute("data-state")])
    expect(steps).toEqual([["draft", "done"], ["approved", "done"], ["signed", "now"], ["active", "ahead"]])
    expect(container.querySelector('[data-state="now"]')?.textContent).toContain('noteSigning{"signed":1,"total":2}')
    expect(container.querySelector('[aria-current="step"]')?.getAttribute("data-step")).toBe("signed")
  })

  it("says a draft is waiting for the director, and is not drawn for a contract that has ended", async () => {
    await render(createElement(ContractStageTrack, { stage: "pending", signing: none, endDate: null }))
    expect(container.querySelector('[data-state="now"]')?.textContent).toContain("notePending")
    await render(createElement(ContractStageTrack, { stage: "other", signing: none, endDate: null }))
    expect(q("contract-track")).toBeNull()
  })
})

describe("the four figures", () => {
  const base = { valueAmount: 14400, currency: "AZN", startDate: "2026-12-01T00:00:00.000Z", endDate: "2027-11-30T00:00:00.000Z", signing: open }

  it("shows the amount, the term, who has signed and what the client owes, each with a hint", async () => {
    await render(createElement(ContractSimpleTiles, { ...base, canSeeMoney: true, money: { currency: "AZN", invoiced: 2400, invoicedCount: 2, paid: 1200, debt: 1200 } }))
    expect(q("tile-amount")?.textContent).toContain("14 400,00 AZN")
    expect(q("tile-term")?.textContent).toContain('termUntil{"date":"30.11.2027"}')
    expect(q("tile-term")?.textContent).toContain('termFrom{"date":"01.12.2026"}')
    expect(q("tile-signed")?.textContent).toContain('signedOpen{"signed":1,"total":2}')
    expect(q("tile-signed")?.textContent).toContain('signedWaiting{"name":"Fərid Kaspiyev"}')
    expect(q("tile-debt")?.textContent).toContain("1 200,00 AZN")
    expect(q("tile-debt")?.textContent).toContain('debtSub{"invoiced":"2 400,00","paid":"1 200,00"}')
    expect(await readHint(q("tile-debt")!)).toBe("hintDebt")
    expect(await readHint(q("tile-amount")!)).toBe("hintAmount")
  })

  it("a contract with no amount, no end date and no invoices says so in words, not as zeros", async () => {
    await render(createElement(ContractSimpleTiles, { valueAmount: null, currency: "AZN", startDate: null, endDate: null, signing: none, canSeeMoney: true, money: { currency: "AZN", invoiced: 0, invoicedCount: 0, paid: 0, debt: 0 } }))
    expect(q("tile-amount")?.textContent).toContain("amountNone")
    expect(q("tile-term")?.textContent).toContain("termOpen")
    expect(q("tile-signed")?.textContent).toContain("signedNone")
    expect(q("tile-debt")?.textContent).toContain("debtNone")
    expect(q("tile-debt")?.textContent).not.toContain("0,00")
  })

  it("money that could not be read says so — neither «…» for ever nor a dash that reads as «no debt» (audit 2026-12-05)", async () => {
    await render(createElement(ContractSimpleTiles, { ...base, canSeeMoney: true, money: null, moneyKnown: false, moneyFailed: true }))
    expect(q("tile-debt")?.textContent).toContain("debtUnread")
    expect(q("tile-debt")?.textContent).toContain("debtUnreadSub")
    expect(q("tile-debt")?.textContent).not.toContain("…")
    expect(q("tile-debt")?.textContent).not.toContain("—")
    expect(q("tile-debt")?.textContent).not.toContain("debtNone")
  })

  it("a person who does not see invoices is shown three figures, not a fourth with a dash", async () => {
    await render(createElement(ContractSimpleTiles, { ...base, canSeeMoney: false, money: null }))
    expect(q("tile-debt")).toBeNull()
    expect(container.querySelectorAll('[data-testid^="tile-"]')).toHaveLength(3)
  })
})

describe("«what to do now»", () => {
  const noop = () => {}
  const paper = createElement("button", { "data-testid": "paper-slot" }, "paper")
  const reopen = createElement("button", { "data-testid": "reopen-slot" }, "reopen")
  const props = (stage: Parameters<typeof nextStepOf>[0]["stage"], who: { isAdmin: boolean; canWrite: boolean; canInvoice: boolean }) => ({
    step: nextStepOf({ stage, ...who }),
    values: { name: "Fərid Kaspiyev", date: "30.11.2026" },
    busy: null,
    onAction: noop,
    onReturn: noop,
    paperSlot: paper,
    reopenSlot: reopen,
  })
  const director = { isAdmin: true, canWrite: true, canInvoice: true }
  const manager = { isAdmin: false, canWrite: true, canInvoice: true }

  it("a director's draft: one filled button «send for signature», and the paper button beside it", async () => {
    const onAction = vi.fn()
    await render(createElement(ContractNextStep, { ...props("draft", director), onAction }))
    expect(q("contract-next-text")?.textContent).toContain("nextDraftDirector")
    expect(q("paper-slot")).not.toBeNull()
    expect(q("next-ask_approval")).toBeNull()
    await click(q("next-send_for_signature"))
    expect(onAction).toHaveBeenCalledWith("send_for_signature")
  })

  // Owner 2026-12-07: after «Создать документы» and the signature the main button made a second invoice for 18 000.
  it("a contract in force with the pack's draft invoice: «open the invoice» names it, and no «issue an invoice»", async () => {
    const onAction = vi.fn()
    const step = nextStepOf({ stage: "active", ...director, invoice: { draft: true, refusal: "FULLY_INVOICED" } })
    await render(createElement(ContractNextStep, { ...props("active", director), step, values: { name: "INV-2026-00002" }, onAction }))
    expect(q("contract-next-text")?.textContent).toContain("nextSendInvoice")
    expect(q("contract-next-text")?.textContent).toContain("INV-2026-00002")
    expect(q("next-create_invoice")).toBeNull()
    expect(q("next-open_invoice")?.textContent).toContain("btnOpenInvoice")
    await click(q("next-open_invoice"))
    expect(onAction).toHaveBeenCalledWith("open_invoice")

    // everything invoiced and sent: nothing to issue, the documents to look at
    await render(createElement(ContractNextStep, { ...props("active", director), step: nextStepOf({ stage: "active", ...director, invoice: { draft: false, refusal: "FULLY_INVOICED" } }) }))
    expect(q("contract-next-text")?.textContent).toContain("nextAllInvoiced")
    expect(q("next-create_invoice")).toBeNull()
    expect(q("next-show_documents")).not.toBeNull()
  })

  it("a manager's draft: «ask the director», and no way to send it for signature themselves", async () => {
    const onAction = vi.fn()
    await render(createElement(ContractNextStep, { ...props("draft", manager), onAction }))
    expect(q("next-send_for_signature")).toBeNull()
    expect(q("paper-slot")).toBeNull()
    await click(q("next-ask_approval"))
    expect(onAction).toHaveBeenCalledWith("ask_approval")
  })

  it("the director approves in one click, or returns it with a remark that cannot be empty", async () => {
    const onAction = vi.fn()
    const onReturn = vi.fn()
    await render(createElement(ContractNextStep, { ...props("pending", director), onAction, onReturn }))
    await click(q("next-approve"))
    expect(onAction).toHaveBeenCalledWith("approve")

    expect(q("next-return-form")).toBeNull()
    await click(q("next-return"))
    const confirm = q("next-return-confirm") as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    await typeInto(container.querySelector<HTMLTextAreaElement>("#contract-return-reason")!, "  Məbləği düzəldin  ")
    expect((q("next-return-confirm") as HTMLButtonElement).disabled).toBe(false)
    await click(q("next-return-confirm"))
    expect(onReturn).toHaveBeenCalledWith("Məbləği düzəldin")
  })

  it("the manager who asked is told to wait and offered nothing to press", async () => {
    await render(createElement(ContractNextStep, props("pending", manager)))
    expect(q("contract-next-text")?.textContent).toContain("nextPendingWaiting")
    expect(container.querySelectorAll("button")).toHaveLength(0)
  })

  it("a returned contract shows the director's remark and the way back to draft", async () => {
    await render(createElement(ContractNextStep, { ...props("rejected", manager), detail: "Məbləği düzəldin" }))
    expect(q("contract-next-detail")?.textContent).toBe("Məbləği düzəldin")
    expect(q("reopen-slot")).not.toBeNull()
  })

  it("names the signer still awaited, and every button waits while one action runs", async () => {
    await render(createElement(ContractNextStep, { ...props("signing", manager) }))
    expect(q("contract-next-text")?.textContent).toContain('"name":"Fərid Kaspiyev"')
    await render(createElement(ContractNextStep, { ...props("active", director), busy: "create_invoice" }))
    expect([...container.querySelectorAll("button")].every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
  })

  it("is not drawn for a contract off the track", async () => {
    await render(createElement(ContractNextStep, props("other", director)))
    expect(q("contract-next-step")).toBeNull()
  })
})

describe("a section of the card", () => {
  const block = createElement("div", { "data-testid": "the-block" }, "block")

  it("is a closed line with one fact in the simple view, and opens in place", async () => {
    await render(createElement(ContractSimpleSection, { simple: true, id: "simple-sign", order: 4, title: "secSign", hint: "hintSecSign", summary: "sumSignNone", children: block }))
    const section = q("simple-sign") as HTMLDetailsElement
    expect(section.tagName).toBe("DETAILS")
    expect(section.open).toBe(false)
    expect(section.style.order).toBe("4")
    expect(q("simple-sign-summary")?.textContent).toBe("sumSignNone")
    // the block is there to be opened, not loaded later
    expect(q("the-block")).not.toBeNull()
    section.scrollIntoView = vi.fn()
    await act(async () => openSimpleSection("simple-sign"))
    expect(section.open).toBe(true)
    expect(section.scrollIntoView).toHaveBeenCalled()
  })

  it("starts open when the card says this is where the contract is", async () => {
    await render(createElement(ContractSimpleSection, { simple: true, id: "simple-docs", order: 5, title: "secDocs", hint: "h", summary: "s", defaultOpen: true, children: block }))
    expect((q("simple-docs") as HTMLDetailsElement).open).toBe(true)
  })

  it("is the block itself, with nothing around it, in the full view", async () => {
    await render(createElement(ContractSimpleSection, { simple: false, id: "simple-sign", order: 4, title: "secSign", hint: "h", summary: "s", children: block }))
    expect(q("simple-sign")).toBeNull()
    expect(container.querySelector("details")).toBeNull()
    expect(q("the-block")).not.toBeNull()
  })
})
