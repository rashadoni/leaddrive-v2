// @vitest-environment jsdom
/** The page a supplier answers an asking at (docs/module-plans/procurement-merge.md, stage 1): the real component and words; the server is `fetch`. */
import { act } from "react"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SupplierOffer } from "@/components/procurement/supplier/supplier-offer"
import { inviteState, readOffer, reminderDue, typedPrice, type SupplierOfferView } from "@/lib/procurement/inquiry/rules"

const TOKEN = "a".repeat(64)
const day = (shift: number) => { const date = new Date(); date.setDate(date.getDate() + shift); return date.toLocaleDateString("en-CA") }
const BASE = (): SupplierOfferView => ({
  state: "open", number: "PR-0007", buyer: { name: "«Nümunə» MMC", phone: "+994501112233", email: "buy@n.example", person: "Leyla" }, supplier: "Alpha", lang: "az", message: "Anbarımıza", dueAt: new Date(`${day(3)}T20:00:00`).toISOString(),
  neededBy: day(10), today: day(0), currency: "AZN", items: [{ id: "i1", name: "Stul", quantity: 10, unit: "ədəd", note: "palıd" }, { id: "i2", name: "Masa", quantity: 2, unit: null, note: null }],
  files: [{ id: "f1", name: "plan.pdf", size: 2048 }], ownFiles: [], answer: null, declined: null, ordered: false,
})
let view: SupplierOfferView, status: number, refuse: { status: number; body: unknown } | null, sent: { method: string; body: unknown }[]
beforeEach(() => {
  view = BASE(); status = 200; refuse = null; sent = []; sessionStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.method) return new Response(JSON.stringify({ success: true, data: view }), { status })
    const body = JSON.parse(String(init.body)); sent.push({ method: init.method, body })
    if (refuse) return new Response(JSON.stringify(refuse.body), { status: refuse.status })
    if (body.action === "answer") view = { ...view, answer: { contactName: null, currency: body.currency, leadTimeDays: body.leadTimeDays, validUntil: null, terms: body.terms, note: null, at: new Date().toISOString(), items: body.items.map((one: { requestItemId: string; unitPrice: string; quantity: string }) => ({ requestItemId: one.requestItemId, unitPrice: typedPrice(one.unitPrice)!, quantity: Number(one.quantity), note: null })) } }
    else view = { ...view, declined: { at: new Date().toISOString(), reason: body.reason } }
    return new Response(JSON.stringify({ success: true }))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const show = async (lang: "az" | "ru" | "en" | null = null) => { render(<SupplierOffer token={TOKEN} initialLang={lang} />); await settle() }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id) as HTMLInputElement, { target: { value } }); await settle() }
const button = (words: string) => [...document.querySelectorAll("button")].find((one) => one.textContent === words)!

describe("the supplier's page", () => {
  it("counts the total as it is typed and sends what was typed", async () => {
    await show()
    expect(get("offer-title").textContent).toBe("«Nümunə» MMC sizdən qiymət istəyir")
    await type("offer-price-i1", "12,50"); expect(get("offer-sum-i1").textContent).toContain("125,00")
    await press("offer-none-i2"); expect(get("offer-total").textContent).toContain("125,00")
    fireEvent.click(button("1 həftə")); fireEvent.click(button("Çatdırılanda")); await settle()
    await press("offer-send")
    expect(sent[0].body).toMatchObject({ action: "answer", currency: "AZN", leadTimeDays: 7, terms: "Çatdırılanda", items: [{ requestItemId: "i1", unitPrice: "12,50", quantity: "10", note: null }] })
    expect(get("offer-page").dataset.mode).toBe("sent"); expect(get("offer-summary").textContent).toContain("125,00")
    await press("offer-edit"); expect((get("offer-price-i1") as HTMLInputElement).value).toBe("12,50")
  })
  it("says at the very line what is wrong, before anything is sent", async () => {
    await show("ru")
    await press("offer-send"); expect(get("offer-line-i1").textContent).toContain("Впишите цену хотя бы одной позиции.")
    await type("offer-price-i1", "5"); await type("offer-price-i2", "дорого"); await press("offer-send")
    expect(get("offer-line-i2").textContent).toContain("Напишите цену числом"); expect(sent).toEqual([])
    refuse = { status: 409, body: { code: "ENDED" } }
    await type("offer-price-i2", "7"); await press("offer-send")
    expect(get("offer-send-problem").textContent).toBe("Время вышло, ответ не принят.")
  })
  it("keeps what was typed when the page is opened again", async () => {
    await show(); await type("offer-price-i1", "44"); cleanup(); await show()
    expect((get("offer-price-i1") as HTMLInputElement).value).toBe("44")
  })
  it("declines with a reason and lets one think again", async () => {
    await show("en"); await press("offer-decline")
    fireEvent.click(button("The quantity is too small")); await settle(); await press("offer-decline-yes")
    expect(sent[0].body).toEqual({ action: "decline", reason: "The quantity is too small" })
    expect(get("offer-page").dataset.mode).toBe("declined"); await press("offer-edit"); expect(get("offer-price-i1")).toBeTruthy()
  })
  it("closes when the time is over, the request was called off or an order was made", async () => {
    for (const over of [{ state: "ended" }, { state: "closed" }, { state: "cancelled" }, { ordered: true }] as Partial<SupplierOfferView>[]) {
      view = { ...BASE(), ...over }; await show(); expect(document.querySelector("[data-testid=offer-send]")).toBeNull(); expect(get("offer-banner").textContent!.length).toBeGreaterThan(10); cleanup()
    }
    status = 404; await show(); expect(get("offer-invalid")).toBeTruthy()
  })
})

describe("the rules", () => {
  it("reads a price as people write it", () => {
    expect(["1 200,50", "1.200,50", "1,200.50", "1200.5", "7", "1,5"].map(typedPrice)).toEqual([1200.5, 1200.5, 1200.5, 1200.5, 7, 1.5])
    expect(["", "abc", "-5", "1e5", "12 azn"].map(typedPrice)).toEqual([null, null, null, null, null])
  })
  it("takes no foreign or doubled line, and no day behind", () => {
    const lines = [{ id: "a", quantity: 3 }]
    expect(readOffer({ items: [{ requestItemId: "x", unitPrice: 1 }] }, lines, "2026-12-29")).toMatchObject({ ok: false, code: "LINE" })
    expect(readOffer({ items: [{ requestItemId: "a", unitPrice: 1 }, { requestItemId: "a", unitPrice: 2 }] }, lines, "2026-12-29")).toMatchObject({ code: "LINE" })
    expect(readOffer({ items: [{ requestItemId: "a", unitPrice: 1 }], validUntil: "2026-12-28" }, lines, "2026-12-29")).toMatchObject({ code: "VALID" })
    expect(readOffer({ items: [{ requestItemId: "a", unitPrice: "2" }] }, lines, "2026-12-29")).toMatchObject({ ok: true, offer: { items: [{ quantity: 3, unitPrice: 2 }] } })
  })
  it("reminds in the middle and a day before the end, never in the last two hours", () => {
    const at = (hours: number) => new Date(Date.UTC(2026, 11, 1) + hours * 3_600_000), inquiry = { status: "open", dueAt: at(100) }
    const invite = { answeredAt: null, declinedAt: null, emailedAt: at(0), remindedAt: null, reminders: 0 }
    expect([10, 49, 51, 99].map((hour) => reminderDue(invite, inquiry, at(hour)))).toEqual([false, false, true, false])
    const once = { ...invite, remindedAt: at(51), reminders: 1 }
    expect([60, 75, 77].map((hour) => reminderDue(once, inquiry, at(hour)))).toEqual([false, false, true])
    expect(reminderDue({ ...once, reminders: 2 }, inquiry, at(80))).toBe(false)
    expect(reminderDue({ ...invite, emailedAt: null }, inquiry, at(60))).toBe(false)
    expect(inviteState({ answeredAt: null, declinedAt: null, openedAt: null, emailedAt: null, emailFailedAt: null })).toBe("by_hand")
  })
})
