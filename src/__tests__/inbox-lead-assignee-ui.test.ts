// @vitest-environment jsdom
/**
 * The inbox's «make a lead» dialog when nobody holds the «Sales» role (owner, 2026-12-06, Fanumsec:
 * «кнопка не активна и при наведении не пишет по какой причине… пишет что нет кого-то в роли
 * продавца — нужно чтоб дал выбор назначить текущих пользователей к роли продавца»).
 *
 * The real inbox page on real React, in Azerbaijani, with the network stubbed:
 *  - the grey button says in words what is missing, and stops being grey when it is not;
 *  - the people who already work here are offered, and the lead goes to the one chosen;
 *  - an administrator makes one of the others a seller after reading what that changes — nothing is
 *    sent before the second press, and what was typed into the card stays;
 *  - after the lead is made the screen says what happened in «Контакты» (owner, 2026-12-07:
 *    «созданный лид в омни канале не попадает в контакты»): the person was added, was already
 *    there, or — when the plan's contact limit is reached — was not added, as a warning.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-boss", role: "admin" } }, status: "authenticated" },
  router: { push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({
  useRouter: () => stable.router,
  usePathname: () => "/inbox",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({
    locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: () => {},
  })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "az",
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import InboxV2Page from "@/app/(dashboard)/inbox/page"
import { toast } from "sonner"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const at = new Date(Date.now() - 600_000).toISOString()
const conversation = {
  socialConversationId: "sc-gunel", contactId: null, contactName: "gunel.h", channels: ["instagram"],
  lastChannel: "instagram", lastMessage: "Bu nömrəyə təklifi göndərin", lastMessageAt: at, lastDirection: "inbound",
  messageCount: 1, unreadCount: 1, status: "open", participants: [],
  messages: [{
    id: "m-1", direction: "inbound", channelType: "instagram", from: "ig-gunel", to: "page",
    body: "Bu nömrəyə təklifi göndərin", status: "delivered", createdAt: at, conversationId: "sc-gunel", metadata: {},
  }],
}
// An Instagram conversation: no phone is known, so the card arrives without one.
const draft = {
  contactName: "gunel.h", companyName: "", email: "", phone: "", phoneWhatsApp: "", telegramHandle: "",
  source: "instagram", sourceDetail: "instagram", sourceProfileUrl: "https://www.instagram.com/gunel.h",
  interest: "", brand: "", category: "", priority: "medium", estimatedValue: null, notes: "",
}
const BOSS = { id: "u-boss", name: "Rəşad", activeLeadCount: 0, recommended: false, role: "admin" }
const MANAGER = { id: "u-manager", name: "Aynur", activeLeadCount: 2, recommended: false, role: "manager" }
const HELPER = { id: "u-helper", name: "Samir", role: "support" }

type Lists = { candidates: unknown[]; standIns: unknown[]; promotable: unknown[]; recommendedAssigneeId: string | null }
let lists: Lists
/** What the handoff answers about the person's card in «Контакты». */
let contactState: string | undefined
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let container: HTMLDivElement
let root: Root

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  window.history.replaceState(null, "", "/inbox?conversation=sc-gunel")
  sent = []
  contactState = undefined
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.warning).mockClear()
  lists = { candidates: [], standIns: [BOSS, MANAGER], promotable: [HELPER], recommendedAssigneeId: null }
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    if (method !== "GET") sent.push({ method, url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> })
    if (url.endsWith("/convert-to-lead")) {
      return method === "POST"
        ? json({ lead: { id: "lead-1" }, created: true, ...(contactState ? { contactState } : {}) })
        : json({ ...lists, draft })
    }
    if (method === "PUT" && url === "/api/v1/users/u-helper") {
      // What the server does next: Samir is a seller, and only sellers are offered.
      lists = {
        candidates: [{ id: "u-helper", name: "Samir", activeLeadCount: 0, recommended: true }],
        standIns: [], promotable: [], recommendedAssigneeId: "u-helper",
      }
      return json({ id: "u-helper", role: "sales" })
    }
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({ conversations: [conversation], channels: [], stats: { totalMessages: 1, inbound: 1, outbound: 0, conversations: 1 } })
    }
    return json([])
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, "", "/")
})

async function flush() {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() })
}
async function click(el: HTMLElement) {
  await act(async () => { el.click() })
  await flush()
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}
const buttons = (scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>("button")]
const buttonNamed = (name: string, scope?: ParentNode) => buttons(scope).find((b) => b.textContent?.trim() === name)
const create = () => buttonNamed("Yarat və təyin et")!
const blockers = () => document.body.querySelector<HTMLElement>("[data-lead-blockers]")?.textContent ?? ""
const phone = () => document.body.querySelector<HTMLInputElement>("#inbox-lead-phone")!

async function openDialog() {
  await act(async () => { root.render(createElement(InboxV2Page)) })
  await flush()
  const open = buttons().find((b) => /Lidə çevir|Lid yarat və satıcı təyin et/.test(b.textContent ?? ""))
  expect(open, "the conversation offers to make a lead").toBeTruthy()
  await click(open!)
  expect(create(), "the dialog is open").toBeTruthy()
  // Opening the conversation marks it read, as opening it from the list does; what follows is the dialog's.
  sent = []
}

describe("the lead dialog with nobody in the Sales role", () => {
  it("says in words why the button is off, and switches it on once nothing is missing", async () => {
    await openDialog()

    expect(create().disabled).toBe(true)
    // Both reasons, beside the button — and the phone's under its own field.
    expect(blockers()).toBe("Lidi yaratmaq üçün: müştərinin telefonunu yazın; lidi kimə verəcəyinizi seçin.")
    expect(document.body.querySelector('[data-lead-field-problem="phone"]')?.textContent).toContain("Telefon olmadan lid yaradılmır")

    // A number the server would refuse keeps the button off, and says it is the number.
    await type(phone(), "12345678")
    expect(create().disabled).toBe(true)
    expect(blockers()).toContain("telefonu yoxlayın")

    await type(phone(), "+994 50 123 45 67")
    expect(blockers()).toBe("Lidi yaratmaq üçün: lidi kimə verəcəyinizi seçin.")
    expect(create().disabled).toBe(true)

    await click(document.body.querySelector<HTMLElement>('[data-lead-assignee="u-boss"]')!)
    expect(blockers()).toBe("")
    expect(create().disabled).toBe(false)
  })

  it("offers the people who already work here, with their roles, and gives the lead to the one chosen", async () => {
    await openDialog()

    const offered = document.body.querySelector<HTMLElement>('[data-lead-assignees="stand-ins"]')!
    expect(offered.textContent).toContain("«Satış» rolunda hazırda heç kim yoxdur")
    expect(offered.textContent).toContain("onun rolu dəyişməyəcək")
    const rows = [...offered.querySelectorAll<HTMLElement>("[data-lead-assignee]")]
    expect(rows.map((row) => row.dataset.leadAssignee)).toEqual(["u-boss", "u-manager"])
    expect(rows[0].textContent).toContain("Rəşad")
    expect(rows[0].textContent).toContain("Admin")
    expect(rows[1].textContent).toContain("Menecer")
    // Nobody is chosen for the person.
    expect(rows.every((row) => row.getAttribute("aria-checked") === "false")).toBe(true)

    await type(phone(), "+994 50 123 45 67")
    await click(rows[1])
    await click(create())

    expect(sent).toEqual([expect.objectContaining({
      method: "POST",
      url: "/api/v1/inbox/conversations/sc-gunel/convert-to-lead",
      body: expect.objectContaining({ assignedTo: "u-manager", contactName: "gunel.h", phone: "+994 50 123 45 67" }),
    })])
  })

  it.each([
    ["created", "Kontaktlara da əlavə olundu"],
    ["existing", "Bu şəxs artıq kontaktlardadır"],
    ["linked", "Bu şəxs artıq kontaktlardadır"],
  ])("after the lead is made, says what happened in the contact base (%s)", async (state, words) => {
    contactState = state
    await openDialog()
    await type(phone(), "+994 50 123 45 67")
    await click(document.body.querySelector<HTMLElement>('[data-lead-assignee="u-boss"]')!)
    await click(create())

    expect(toast.success).toHaveBeenCalledWith("Söhbət lidə çevrildi", { description: words })
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it("when the contact limit kept the person out of the base, the lead is confirmed and the miss is a warning", async () => {
    contactState = "limit"
    await openDialog()
    await type(phone(), "+994 50 123 45 67")
    await click(document.body.querySelector<HTMLElement>('[data-lead-assignee="u-boss"]')!)
    await click(create())

    expect(toast.success).toHaveBeenCalledWith("Söhbət lidə çevrildi", undefined)
    expect(toast.warning).toHaveBeenCalledWith("Kontakt limiti dolub — lid yaradıldı, kontakt yaradılmadı")
  })

  it("makes one of the staff a seller only after the second press, and keeps what was typed", async () => {
    await openDialog()
    await type(phone(), "+994 50 123 45 67")

    const row = () => document.body.querySelector<HTMLElement>('[data-lead-promote="u-helper"]')!
    expect(row().textContent).toContain("Samir")
    expect(row().textContent).toContain("Dəstək")
    await click(buttonNamed("Satıcı et", row())!)

    // What changes for the person is said first; nothing has been sent.
    expect(row().textContent).toContain("Samir: rol «Dəstək» → «Satış»")
    expect(row().textContent).toContain("CRM-ə yenidən daxil olmalı olacaq")
    expect(sent).toEqual([])

    await click(buttonNamed("Bəli, satıcı et", row())!)
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/users/u-helper", body: { role: "sales" } }])

    // The lists were read again: Samir is the seller, recommended and chosen; the card is as typed.
    const sellers = document.body.querySelector<HTMLElement>('[data-lead-assignees="sellers"]')!
    const samir = sellers.querySelector<HTMLElement>('[data-lead-assignee="u-helper"]')!
    expect(samir.getAttribute("aria-checked")).toBe("true")
    expect(samir.textContent).toContain("Tövsiyə olunur")
    expect(document.body.querySelector("[data-lead-promotable]")).toBeNull()
    expect(phone().value).toBe("+994 50 123 45 67")
    expect(blockers()).toBe("")
    expect(create().disabled).toBe(false)
  })

  it("with nobody to give the lead to, says so instead of asking to choose", async () => {
    lists = { candidates: [], standIns: [], promotable: [], recommendedAssigneeId: null }
    await openDialog()
    await type(phone(), "+994 50 123 45 67")
    expect(blockers()).toBe("Lidi yaratmaq üçün: lidi vermək üçün əməkdaş yoxdur.")
    expect(create().disabled).toBe(true)
  })
})
