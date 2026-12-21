// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import {
  ContractAutoRenewalBlock,
  ContractAutoRenewalDialogs,
  ContractAutoRenewedBanner,
  type AutoRenewCard,
  type AutoRenewDialog,
} from "@/components/contracts/contract-auto-renewal"
import { ContractSimpleTiles } from "@/components/contracts/contract-simple-view"
import { autoRenewView, termsOfAmount } from "@/lib/clm/contract-auto-renewal"
import { readHint } from "./helpers/hint"

/**
 * «Автопродление» on the contract card (owner 2026-12-01, mock, «Давай»): the line in «Детали»
 * that says whether the contract renews by itself, the two windows, the banner after it did, and
 * what the tiles say. React in jsdom; the server is `fetch`, and what the page sent it is read
 * back. Keys stand in for the translated words. Today is 10 November 2026.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
let replies: Array<{ status: number; json: unknown }> = []

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-11-10T08:00:00Z"))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  replies = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url, method: init?.method ?? "GET", body: JSON.parse(String(init?.body ?? "{}")) })
    const next = replies.length > 1 ? replies.shift()! : replies[0] ?? { status: 500, json: {} }
    return { ok: next.status < 400, status: next.status, json: async () => next.json } as Response
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
const q = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }
async function choose(id: string, value: string) {
  const select = document.getElementById(id) as HTMLSelectElement
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

/** A year to 31.12.2026, in force, renews for 12 months with 30 days of notice: one may object until 01.12.2026. */
const contract = (over: Partial<AutoRenewCard> = {}): AutoRenewCard => ({
  id: "ctr-1", status: "active", startDate: "2026-01-01T00:00:00.000Z", endDate: "2026-12-31T00:00:00.000Z", signedAt: "2026-01-01T00:00:00.000Z",
  autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewCount: 0, autoRenewedAt: null, autoRenewStoppedAt: null, autoRenewKeptFor: null,
  ...over,
})
const plain = (over: Partial<AutoRenewCard> = {}) => contract({ autoRenew: false, autoRenewMonths: null, autoRenewNoticeDays: null, ...over })

describe("the line in «Детали»", () => {
  const block = async (c: AutoRenewCard, who: { canWrite?: boolean; isAdmin?: boolean } = {}) => {
    const onOpen = vi.fn()
    const onResume = vi.fn()
    await act(async () => root.render(createElement(ContractAutoRenewalBlock, { contract: c, canWrite: who.canWrite ?? true, isAdmin: who.isAdmin ?? false, busy: false, onOpen, onResume })))
    return { onOpen, onResume }
  }

  it("a contract that renews by itself says for how long and until when one may object; «Не продлевать» is anyone's who may change contracts", async () => {
    const { onOpen } = await block(contract())
    expect(q("contract-auto-renewal")?.textContent).toContain("on")
    expect(q("contract-auto-renewal-note")?.textContent).toBe('onNote{"months":12,"date":"01.12.2026"}')
    // a manager decides about the term but does not rewrite the clause of a signed contract
    expect(q("auto-renew-edit")).toBeNull()
    expect(await readHint(q("auto-renew-stop"))).toBe("stopHint")
    await click(q("auto-renew-stop"))
    expect(onOpen).toHaveBeenCalledWith("stop")
  })

  it("an administrator may also change the clause", async () => {
    const { onOpen } = await block(contract(), { isAdmin: true })
    await click(q("auto-renew-edit"))
    expect(onOpen).toHaveBeenCalledWith("edit")
  })

  it("after the last day to object it says the contract will renew anyway, and until when", async () => {
    vi.setSystemTime(new Date("2026-12-20T08:00:00Z"))
    await block(contract())
    expect(q("contract-auto-renewal-note")?.textContent).toBe('onLate{"months":12,"date":"01.12.2026","until":"31.12.2027"}')
    expect(q("auto-renew-stop")).not.toBeNull() // still possible — the window says what it costs
  })

  it("«не продлевать» is remembered with a name and a day, and can be taken back", async () => {
    const { onResume } = await block(plain({ autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewStoppedAt: "2026-11-03T09:30:00.000Z", autoRenewStoppedByName: "Menecer" }))
    expect(q("contract-auto-renewal")?.textContent).toContain("off")
    expect(q("contract-auto-renewal-note")?.textContent).toBe('stoppedNote{"name":"Menecer","date":"03.11.2026","end":"31.12.2026"}')
    expect(q("auto-renew-stop")).toBeNull()
    expect(await readHint(q("auto-renew-resume"))).toBe("resumeHint")
    await click(q("auto-renew-resume"))
    expect(onResume).toHaveBeenCalledTimes(1)
  })

  it("a contract without the clause says it ends on its date; turning it on in a signed one is an administrator's", async () => {
    await block(plain())
    expect(q("contract-auto-renewal-note")?.textContent).toBe('offNote{"end":"31.12.2026"}')
    expect((q("auto-renew-enable") as HTMLButtonElement).disabled).toBe(true)
    expect(await readHint(q("auto-renew-enable")!.closest("span") ?? q("auto-renew-enable"))).toBe("enableAdminOnly")

    const admin = await block(plain(), { isAdmin: true })
    expect((q("auto-renew-enable") as HTMLButtonElement).disabled).toBe(false)
    await click(q("auto-renew-enable"))
    expect(admin.onOpen).toHaveBeenCalledWith("edit")
  })

  it("in a draft anyone who may change contracts writes the clause", async () => {
    const { onOpen } = await block(plain({ status: "draft", signedAt: null }))
    expect((q("auto-renew-enable") as HTMLButtonElement).disabled).toBe(false)
    await click(q("auto-renew-enable"))
    expect(onOpen).toHaveBeenCalledWith("edit")
  })

  it("someone who only reads sees the line and no buttons", async () => {
    await block(contract(), { canWrite: false })
    expect(q("contract-auto-renewal-note")?.textContent).toContain("onNote")
    expect(container.querySelectorAll("button")).toHaveLength(0)
  })

  it("a contract without an end date, or a closed one, has no such line", async () => {
    await block(plain({ endDate: null }))
    expect(q("contract-auto-renewal")).toBeNull()
    await block(contract({ status: "expired" }))
    expect(q("contract-auto-renewal")).toBeNull()
    await block(contract({ status: "terminated" }))
    expect(q("contract-auto-renewal")).toBeNull()
  })
})

describe("«Не продлевать»", () => {
  const open = async (c: AutoRenewCard, dialog: AutoRenewDialog = "stop") => {
    const onClose = vi.fn()
    const onDone = vi.fn()
    await act(async () => root.render(createElement(ContractAutoRenewalDialogs, { contract: c, dialog, onClose, onDone })))
    await flush()
    return { onClose, onDone }
  }

  it("says the contract will end on its date and that the notice is the company's to send, then stops it", async () => {
    replies = [{ status: 200, json: { success: true, data: { contract: { autoRenew: false } } } }]
    const { onDone } = await open(contract())
    expect(q("auto-renew-stop-window")?.textContent).toContain('stopBody{"end":"31.12.2026"}')
    expect(q("auto-renew-stop-note")?.textContent).toBe('stopNotice{"date":"01.12.2026"}')
    await click(q("auto-renew-stop-confirm"))
    expect(sent).toEqual([{ url: "/api/v1/contracts/ctr-1/auto-renewal", method: "PUT", body: { action: "stop" } }])
    expect(onDone).toHaveBeenCalledWith({ action: "stop", returnedToDraft: false })
  })

  it("after the last day to object it warns that the counterparty may hold the contract renewed", async () => {
    vi.setSystemTime(new Date("2026-12-20T08:00:00Z"))
    await open(contract())
    expect(q("auto-renew-stop-note")?.textContent).toBe('stopLate{"date":"01.12.2026"}')
    expect(q("auto-renew-stop-note")?.className).toContain("amber")
  })

  it("a refusal stays in the window with its reason, and nothing is reported done", async () => {
    replies = [{ status: 409, json: { error: "CONFLICT", code: "CONFLICT" } }]
    const { onDone } = await open(contract())
    await click(q("auto-renew-stop-confirm"))
    expect(q("auto-renew-stop-window")?.textContent).toContain("errConflict")
    expect(onDone).not.toHaveBeenCalled()
  })

  it("closed, neither window is on the page", async () => {
    await open(contract(), null)
    expect(q("auto-renew-stop-window")).toBeNull()
    expect(q("auto-renew-edit-window")).toBeNull()
  })
})

describe("«Включить» and «Изменить»", () => {
  const open = async (c: AutoRenewCard) => {
    const onDone = vi.fn()
    await act(async () => root.render(createElement(ContractAutoRenewalDialogs, { contract: c, dialog: "edit" as AutoRenewDialog, onClose: vi.fn(), onDone })))
    await flush()
    return onDone
  }
  const select = (id: string) => document.getElementById(id) as HTMLSelectElement

  it("offers the contract's own term first and thirty days of notice, and sends what the person chose", async () => {
    replies = [{ status: 200, json: { success: true, data: { contract: { autoRenew: true } } } }]
    // a half-year contract, 01.07 – 31.12.2026
    const onDone = await open(plain({ startDate: "2026-07-01T00:00:00.000Z" }))
    expect(select("auto-renew-months").value).toBe("6")
    expect(select("auto-renew-months").options[0].textContent).toBe('sameTerm{"months":6}')
    expect([...select("auto-renew-months").options].map((o) => o.value)).toEqual(["6", "1", "3", "12", "24", "36"])
    expect(select("auto-renew-notice").value).toBe("30")
    expect(select("auto-renew-notice").options[0].textContent).toBe("noticeLastDay")
    expect(q("auto-renew-edit-window")?.textContent).toContain("editSignedNote")

    await choose("auto-renew-months", "12")
    await choose("auto-renew-notice", "14")
    await click(q("auto-renew-edit-confirm"))
    expect(sent).toEqual([{ url: "/api/v1/contracts/ctr-1/auto-renewal", method: "PUT", body: { action: "enable", months: 12, noticeDays: 14 } }])
    expect(onDone).toHaveBeenCalledWith({ action: "enable", returnedToDraft: false })
  })

  it("opens on what the contract already says — also a term that is none of the usual", async () => {
    await open(contract({ autoRenewMonths: 18, autoRenewNoticeDays: 45 }))
    expect(select("auto-renew-months").value).toBe("18")
    expect(select("auto-renew-notice").value).toBe("45")
    expect([...select("auto-renew-notice").options].map((o) => o.value)).toEqual(["0", "7", "14", "30", "45", "60", "90"])
  })

  it("an approved contract goes back to draft with the change — the window says so first, and only then sends it", async () => {
    replies = [
      { status: 409, json: { error: "REAPPROVAL_REQUIRED", code: "REAPPROVAL_REQUIRED", status: "approved" } },
      { status: 200, json: { success: true, data: { returnedToDraft: true, contract: { status: "draft", autoRenew: true } } } },
    ]
    const onDone = await open(plain({ status: "approved", signedAt: null }))
    expect(q("auto-renew-edit-window")?.textContent).toContain("editNote")
    await click(q("auto-renew-edit-confirm"))
    expect(onDone).not.toHaveBeenCalled()
    expect(q("auto-renew-edit-window")?.textContent).toContain("reapproval")
    expect(q("auto-renew-edit-confirm")?.textContent).toBe("confirmReapproval")

    await click(q("auto-renew-edit-confirm"))
    expect(sent.map((s) => s.body)).toEqual([
      { action: "enable", months: 12, noticeDays: 30 },
      { action: "enable", months: 12, noticeDays: 30, confirmReapproval: true },
    ])
    expect(onDone).toHaveBeenCalledWith({ action: "enable", returnedToDraft: true })
  })

  it("the server's refusal is said in words", async () => {
    replies = [{ status: 403, json: { error: "SIGNED_EDIT_ADMIN_ONLY", code: "SIGNED_EDIT_ADMIN_ONLY" } }]
    const onDone = await open(plain())
    await click(q("auto-renew-edit-confirm"))
    expect(q("auto-renew-edit-window")?.textContent).toContain("errAdminOnly")
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe("after it renewed", () => {
  const renewed = contract({ endDate: "2027-12-31T00:00:00.000Z", autoRenewCount: 1, autoRenewedAt: "2027-01-01T00:05:00.000Z" })

  it("the card says so for a month: when, until when, and which time", async () => {
    vi.setSystemTime(new Date("2027-01-10T08:00:00Z"))
    await act(async () => root.render(createElement(ContractAutoRenewedBanner, { contract: renewed })))
    expect(q("contract-auto-renewed")?.textContent).toBe('renewedBanner{"on":"01.01.2027","until":"31.12.2027","count":1}')
  })

  it("later the banner is gone; a contract that never renewed has none", async () => {
    vi.setSystemTime(new Date("2027-03-01T08:00:00Z"))
    await act(async () => root.render(createElement(ContractAutoRenewedBanner, { contract: renewed })))
    expect(q("contract-auto-renewed")).toBeNull()
    vi.setSystemTime(new Date("2026-11-10T08:00:00Z"))
    await act(async () => root.render(createElement(ContractAutoRenewedBanner, { contract: contract() })))
    expect(q("contract-auto-renewed")).toBeNull()
  })
})

describe("the tiles", () => {
  const tiles = (c: AutoRenewCard, valueAmount: number | null, termAmount: number | null) =>
    act(async () => root.render(createElement(ContractSimpleTiles, {
      valueAmount,
      currency: "AZN",
      startDate: String(c.startDate),
      endDate: String(c.endDate),
      signing: { kind: "signed", signed: 1, total: 1, waitingFor: null, waitingOpened: false, on: "2026-01-01T00:00:00.000Z" },
      money: null,
      canSeeMoney: false,
      autoRenew: autoRenewView(c),
      amountTerms: termsOfAmount(valueAmount, termAmount, c.autoRenewCount),
    })))

  it("the term says the contract renews by itself, and a total that grew is explained as terms", async () => {
    vi.setSystemTime(new Date("2027-01-10T08:00:00Z"))
    await tiles(contract({ endDate: "2027-12-31T00:00:00.000Z", autoRenewCount: 1, autoRenewedAt: "2027-01-01T00:05:00.000Z" }), 24_000, 12_000)
    expect(container.textContent).toContain('termAuto{"months":12}')
    expect(container.textContent).toContain('amountTerms{"terms":2')
  })

  it("told not to renew, the term says so; a plain contract's tiles are as they were", async () => {
    await tiles(plain({ autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewStoppedAt: "2026-11-03T09:30:00.000Z" }), 12_000, null)
    expect(container.textContent).toContain("termNoAuto")
    expect(container.textContent).not.toContain("amountTerms")
    await tiles(plain(), 12_000, null)
    expect(container.textContent).not.toContain("termAuto")
    expect(container.textContent).not.toContain("termNoAuto")
  })
})
