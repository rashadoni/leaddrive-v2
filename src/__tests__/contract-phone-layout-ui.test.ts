// @vitest-environment jsdom

import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: (namespace?: string) => {
    const translate = (key: string, values?: Record<string, unknown>) => {
      const name = namespace === "contracts.autoRenew" ? `autoRenew.${key}` : key
      return values ? `${name}${JSON.stringify(values)}` : name
    }
    translate.has = () => true
    return translate
  },
}))

import { ContractSimpleTiles, ContractStageTrack } from "@/components/contracts/contract-simple-view"
import { DataTable } from "@/components/data-table"
import { autoRenewView } from "@/lib/clm/contract-auto-renewal"
import { signingSummaryOf, type CardEnvelope } from "@/lib/clm/simple-card"

/**
 * «Договоры на телефоне» (owner 2026-12-01, mock, «Давай»): what a 390 px screen is given in place
 * of what a desktop shows. jsdom draws no widths, so this reads which version stands under which
 * breakpoint class and what each one says; the widths themselves are measured in the contracts
 * end-to-end run at 390 px (scripts/contracts-browser-evidence.mjs, «on a phone: …»).
 * Today is 10 November 2026.
 */
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-11-10T08:00:00Z"))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const render = (element: ReturnType<typeof createElement>) => act(async () => root.render(element))
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
/** The text of the children shown only on a phone (`sm:hidden`) and only from `sm` up (`hidden sm:block`). */
const phoneText = (el: Element | null) => [...(el?.querySelectorAll(".sm\\:hidden") ?? [])].map((x) => x.textContent).join(" | ")
const wideText = (el: Element | null) => [...(el?.querySelectorAll(".sm\\:block") ?? [])].map((x) => x.textContent).join(" | ")

const signed: CardEnvelope = { status: "completed", completedAt: "2026-01-01T10:00:00.000Z", signers: [{ fullName: "Rəşad Nümunəli", role: "signer", status: "signed" }] }
const base = {
  valueAmount: 1200,
  currency: "USD",
  startDate: "2026-01-01T00:00:00.000Z",
  endDate: "2026-12-31T00:00:00.000Z",
  signing: signingSummaryOf({ envelopes: [signed] }),
  money: { currency: "USD", invoiced: 295, invoicedCount: 1, paid: 0, debt: 295 },
  canSeeMoney: true,
}

describe("the track on a phone", () => {
  it("is one bar of four and one line, the step the contract is on in bold with its date", async () => {
    await render(createElement(ContractStageTrack, { stage: "active", signing: base.signing, endDate: "2027-11-30T00:00:00.000Z" }))
    const phone = q("contract-track-phone")!
    expect(phone.className).toContain("sm:hidden")
    expect(phone.querySelectorAll("[aria-hidden] > span")).toHaveLength(4)
    expect(phone.textContent).toBe('step_draft · step_approved · step_signed · step_active noteActiveUntil{"date":"30.11.2027"}')
    expect(phone.querySelector("b")?.textContent).toBe('step_active noteActiveUntil{"date":"30.11.2027"}')
    // the four boxes stay for wider screens
    expect(q("contract-track")!.className).toContain("hidden")
    expect(q("contract-track")!.className).toContain("sm:grid")
  })
})

describe("the figures on a phone", () => {
  it("the term is the date and one short line; a desktop keeps «until …» and the start", async () => {
    await render(createElement(ContractSimpleTiles, base))
    const term = q("tile-term")
    expect(phoneText(term)).toBe('31.12.2026 | termLeft{"days":51}')
    expect(wideText(term)).toBe('termUntil{"date":"31.12.2026"} | termFrom{"date":"01.01.2026"} · termLeft{"days":51}')
  })

  it("a contract that renews by itself says so on the phone in green, under its date", async () => {
    const contract = { status: "active", endDate: base.endDate, autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 }
    await render(createElement(ContractSimpleTiles, { ...base, autoRenew: autoRenewView(contract) }))
    const term = q("tile-term")!
    expect(phoneText(term)).toBe("31.12.2026 | autoRenew.listAuto")
    expect([...term.querySelectorAll(".sm\\:hidden")].at(-1)?.className).toContain("text-emerald-700")
    expect(wideText(term)).toBe('termUntil{"date":"31.12.2026"} | termAuto{"months":12}')
  })

  it("the debt's line is only what was paid; the amount and signatures need no second version", async () => {
    await render(createElement(ContractSimpleTiles, base))
    expect(phoneText(q("tile-debt"))).toBe('295,00 USD | debtPaidSub{"paid":"0,00"}')
    expect(wideText(q("tile-debt"))).toBe('295,00 USD | debtSub{"invoiced":"295,00","paid":"0,00"}')
    expect(q("tile-amount")!.querySelectorAll(".sm\\:hidden")).toHaveLength(0)
    expect(q("tile-signed")!.textContent).toBe("tileSignedsignedDone01.01.2026")
  })

  it("until the document chain reports the money the debt says nothing — never «no invoices yet» when there are some", async () => {
    await render(createElement(ContractSimpleTiles, { ...base, money: null, moneyKnown: false }))
    expect(q("tile-debt")!.textContent).toBe("tileDebt……")
    expect(q("tile-debt")!.textContent).not.toContain("debtNone")
    await render(createElement(ContractSimpleTiles, { ...base, money: null, moneyKnown: true }))
    expect(q("tile-debt")!.textContent).toBe("tileDebt——debtNonedebtNone")
  })

  it("until the envelopes are read the signatures say nothing — never «not sent» about a signed contract", async () => {
    const unread = signingSummaryOf({ envelopes: [] })
    await render(createElement(ContractSimpleTiles, { ...base, signing: unread, signingKnown: false }))
    expect(q("tile-signed")!.textContent).toBe("tileSigned…")
    await render(createElement(ContractSimpleTiles, { ...base, signing: unread, signingKnown: true }))
    expect(q("tile-signed")!.textContent).toBe("tileSignedsignedNone")
  })
})

describe("a list's own search line on a phone", () => {
  type Row = { id: string; title: string }
  const rows: Row[] = [{ id: "1", title: "Xidmət" }, { id: "2", title: "İcarə" }]

  function Page() {
    const [search, setSearch] = useState("")
    return createElement(DataTable<Row>, {
      columns: [{ key: "title", label: "Ad" }],
      data: rows,
      searchKey: "title",
      searchValue: search,
      onSearchChange: setSearch,
      mobileToolbar: createElement("input", { "data-testid": "phone-search", value: search, onChange: (e: { target: { value: string } }) => setSearch(e.target.value) }),
      mobileCardRender: (row: Row) => createElement("div", { "data-testid": "phone-card" }, row.title),
    })
  }

  it("stands below md in place of the built-in search row, and the two are one search", async () => {
    await render(createElement(Page))
    const phone = q("phone-search")!
    expect(phone.parentElement!.className).toBe("md:hidden")
    const builtIn = container.querySelector<HTMLInputElement>("input:not([data-testid])")!
    // the built-in row is hidden below md and a flex row from md up
    const row = builtIn.parentElement!.parentElement!
    expect(row.className.split(" ")).toEqual(expect.arrayContaining(["hidden", "md:flex"]))

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(phone, "İca")
      phone.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect([...container.querySelectorAll('[data-testid="phone-card"]')].map((x) => x.textContent)).toEqual(["İcarə"])
    expect(builtIn.value).toBe("İca")
  })

  it("a table without one keeps its search row on every screen", async () => {
    await render(createElement(DataTable<Row>, { columns: [{ key: "title", label: "Ad" }], data: rows, searchKey: "title" }))
    const row = container.querySelector("input")!.parentElement!.parentElement!
    expect(row.className.split(" ")).toContain("flex")
    expect(row.className.split(" ")).not.toContain("hidden")
  })
})
