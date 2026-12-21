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

import { ContractNextStep, ContractSimpleSection, ContractSimpleTabs, ContractSimpleTiles, ContractStageTrack, openSimpleSection } from "@/components/contracts/contract-simple-view"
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

describe("the card's sections as tabs (owner 2026-12-09)", () => {
  const block = (id: string) => createElement("div", { "data-testid": `block-${id}` }, `block ${id}`)
  type Props = Parameters<typeof ContractSimpleSection>[0]
  const section = (props: Partial<Props> & { id: string }) =>
    createElement(ContractSimpleSection, { simple: true, order: 4, title: `title-${props.id}`, hint: `hint-${props.id}`, summary: `sum-${props.id}`, children: block(props.id), ...props } as Props)
  // Written in the page's own order, not the bar's: the signature block comes last there.
  const card = (extra: { docs?: Partial<Props>; deadlines?: Partial<Props>; sign?: Partial<Props> } = {}) =>
    createElement(ContractSimpleTabs, null,
      section({ id: "simple-docs", order: 5, badge: { text: "2" }, ...extra.docs }),
      section({ id: "simple-deadlines", order: 5, label: "tabDeadlines", ...extra.deadlines }),
      section({ id: "simple-history", order: 7 }),
      section({ id: "simple-sign", order: 4, ...extra.sign }),
    )
  const tabs = () => [...container.querySelectorAll<HTMLElement>('[role="tab"]')]
  const shown = () => [...container.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter((panel) => !panel.hidden).map((panel) => panel.dataset.testid)

  it("one bar names every section in the contract's own order, with what each holds; under it stands one open", async () => {
    await render(card({ sign: { badge: { text: "1/2", tone: "wait" } } }))
    expect(tabs().map((tab) => tab.dataset.testid)).toEqual(["simple-sign-tab", "simple-docs-tab", "simple-deadlines-tab", "simple-history-tab"])
    // a long title gives the tab its short word; the panel keeps the whole title
    expect(q("simple-deadlines-tab")?.textContent).toBe("tabDeadlines")
    expect(q("simple-deadlines")?.querySelector("h2")?.textContent).toBe("title-simple-deadlines")
    expect(q("simple-sign-badge")?.textContent).toBe("1/2")
    expect(q("simple-sign-badge")?.dataset.tone).toBe("wait")
    expect(q("simple-docs-badge")?.textContent).toBe("2")
    // nothing asked for: the documents are open; the other panels are there, hidden — a closed tab still reads its summary
    expect(shown()).toEqual(["simple-docs"])
    expect(q("block-simple-sign")).not.toBeNull()
    expect(q("simple-docs-tab")?.getAttribute("aria-selected")).toBe("true")
    expect(q("simple-docs-summary")?.textContent).toBe("sum-simple-docs")
    // only the open panel carries the bar, so the bar and the panel are one card
    expect(container.querySelectorAll('[role="tablist"]')).toHaveLength(1)
  })

  it("opens what the contract needs now — a late deadline before a signature under way — until the person picks a tab", async () => {
    await render(card({ sign: { defaultOpen: true } }))
    expect(shown()).toEqual(["simple-sign"])
    await render(card({ sign: { defaultOpen: true }, deadlines: { defaultOpen: true } }))
    expect(shown()).toEqual(["simple-deadlines"])
    await click(q("simple-history-tab"))
    expect(shown()).toEqual(["simple-history"])
    expect(q("simple-history-tab")?.getAttribute("aria-selected")).toBe("true")
    // what the contract needs may change as it is read; the person's own pick stays
    await render(card({ sign: { defaultOpen: true } }))
    expect(shown()).toEqual(["simple-history"])
  })

  it("the arrow keys walk the bar and the focus goes with the open tab", async () => {
    await render(card())
    const bar = () => container.querySelector('[role="tablist"]')!
    const key = (k: string) => act(async () => { bar().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })) })
    await key("ArrowRight")
    expect(shown()).toEqual(["simple-deadlines"])
    expect(document.activeElement?.getAttribute("data-testid")).toBe("simple-deadlines-tab")
    await key("End")
    expect(shown()).toEqual(["simple-history"])
    await key("ArrowRight")
    expect(shown()).toEqual(["simple-sign"])
    await key("ArrowLeft")
    expect(shown()).toEqual(["simple-history"])
  })

  it("«Открыть документы» anywhere on the page opens the tab and brings it into view", async () => {
    await render(card({ sign: { defaultOpen: true } }))
    const docs = q("simple-docs")!
    docs.scrollIntoView = vi.fn()
    await act(async () => openSimpleSection("simple-docs"))
    expect(shown()).toEqual(["simple-docs"])
    expect(docs.scrollIntoView).toHaveBeenCalled()
  })

  it("its own buttons stand beside the panel's title", async () => {
    await render(createElement(ContractSimpleTabs, null, section({ id: "simple-sign", actions: createElement("button", { "data-testid": "send" }, "send") })))
    const head = q("simple-sign")!.querySelector("h2")!.parentElement!.parentElement!
    expect(head.querySelector('[data-testid="send"]')).not.toBeNull()
  })

  it("alone, without the bar's holder, a section is one open panel", async () => {
    await render(section({ id: "simple-sign" }))
    expect(shown()).toEqual(["simple-sign"])
    expect(container.querySelector('[role="tablist"]')).toBeNull()
  })

  it("is the block itself, with nothing around it, in the full view", async () => {
    await render(createElement(ContractSimpleTabs, null, section({ id: "simple-sign", simple: false })))
    expect(q("simple-sign")).toBeNull()
    expect(container.querySelector('[role="tablist"]')).toBeNull()
    expect(q("block-simple-sign")).not.toBeNull()
  })
})
