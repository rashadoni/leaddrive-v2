// @vitest-environment jsdom
/** «Настройка модуля»: the real screen and the real Azerbaijani words; the network is stubbed and keeps what was written. */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const viewer = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: viewer.user } }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const told = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/use-mtm-org-settings", () => ({ notifyMtmSettingsChanged: told }))

import { FieldSetup } from "@/components/mtm/setup/field-setup"
import { FieldSetupInvite } from "@/components/mtm/setup/field-setup-invite"
import { MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"

const t = az.mtmSetup
let stored: Record<string, unknown>, policies: Array<Record<string, unknown>>, visits: unknown[], writes: Array<{ url: string; method: string; body: Record<string, unknown> }>, refuse: string | null
let root: Root, box: HTMLDivElement
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); await new Promise((resolve) => setTimeout(resolve, 0)) })
const open = async (screen: typeof FieldSetup | typeof FieldSetupInvite = FieldSetup) => {
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku" } as never, createElement(screen))) })
  await settle()
}
const press = async (find: string) => {
  const button = box.querySelector<HTMLElement>(`[data-choice="${find}"]`) ?? [...box.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === find)
  expect(button, find).toBeTruthy()
  await act(async () => { button!.click() })
  await settle()
}
const menu = () => [...box.querySelectorAll("[data-testid=field-setup-menu] li")].map((one) => one.getAttribute("data-href"))

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  viewer.user = { id: "u", role: "admin", organizationId: "org-1", plan: "enterprise", modules: { mtm: true, "route-field": true } }
  stored = { ...MTM_SETTING_DEFAULTS }; policies = []; visits = []; writes = []; refuse = null
  localStorage.clear(); told.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const reply = (status: number, data: unknown) => ({ ok: status < 400, status, json: async () => ({ success: status < 400, data }) })
    if (init?.method) {
      const body = JSON.parse(init.body!)
      if (refuse && url.includes(refuse)) return reply(500, null)
      writes.push({ url, method: init.method, body })
      if (url.endsWith("/settings")) stored = { ...stored, ...body }
      else policies = [{ id: "rule", ...(policies[0] ?? {}), ...body }]
      return reply(200, {})
    }
    if (url.includes("/visit-policies")) return reply(200, { policies })
    if (url.includes("/visits")) return reply(200, { visits })
    return reply(200, stored)
  }))
  box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
})
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals() })

describe("the setup of Route & Field", () => {
  it("walks a distributor to a saved menu", async () => {
    await open()
    expect(menu()).toEqual([])
    await press("distributor")
    expect(menu()).toContain("/mtm/photos")
    expect(menu()).not.toContain("/mtm/contacts")
    await press(t.next); await press(t.next)
    await press("photo")
    expect(menu()).not.toContain("/mtm/photos")
    await press(t.next); await press("big")
    expect(menu()).toContain("/mtm/activity")
    await press(t.next)
    expect(writes).toEqual([])
    const changes = box.querySelector("[data-testid=field-setup-changes]")!.textContent!
    expect(changes).toContain(az.nav.mtmContacts)
    expect(changes).toContain(t.rule.photoOff)
    const promised = menu()
    await press(t.build)

    expect(writes.map((one) => `${one.method} ${one.url}`)).toEqual(["POST /api/v1/mtm/visit-policies", "PUT /api/v1/mtm/settings"])
    const actions = writes[0].body.actions as Array<{ actionKey: string; mode: string }>
    expect(Object.fromEntries(actions.map((one) => [one.actionKey, one.mode]))).toMatchObject({ PHOTO: "HIDDEN", PRESENTATION: "HIDDEN", SIGNATURE: "OPTIONAL" })
    expect(writes[1].body).toMatchObject({ fieldMenuHidden: ["products", "photos", "leaderboard"], fieldContactsEnabled: false, pharmacyPromotionsEnabled: false })
    expect(told).toHaveBeenCalledWith(expect.objectContaining({ fieldMenuHidden: ["products", "photos", "leaderboard"], fieldContactsEnabled: false }))
    expect(box.querySelector("[data-testid=field-setup-done]")!.textContent).toContain(t.first.ordersAsk)
    expect(menu()).toEqual(promised)
  })

  it("returns on the last step, and one section comes back by itself", async () => {
    stored = { ...stored, fieldSetupAnswers: ["profile:distributor", "who:agent", "work:order", "work:photo", "work:task", "size:mid"], fieldMenuHidden: ["operations", "leaderboard", "activity"] }
    await open()
    expect(box.querySelector("[data-step=check]")).toBeTruthy()
    expect(box.querySelector("[data-testid=field-setup-changes]")).toBeNull()
    await press("activity"); await press(t.build)
    expect(writes).toHaveLength(1)
    expect(writes[0].body.fieldMenuHidden).toEqual(["operations", "leaderboard"])
  })

  it("keeps the answers and says so when the server refuses", async () => {
    refuse = "/settings"
    await open(); await press("service"); await press(t.next); await press(t.next); await press(t.next); await press(t.next); await press(t.build)
    expect(box.querySelector("[role=alert]")!.textContent).toBe(t.saveFailed)
    expect(box.querySelector("[data-testid=field-setup-done]")).toBeNull()
    expect(told).not.toHaveBeenCalled()
    refuse = null
    await press(t.build)
    expect(box.querySelector("[data-testid=field-setup-done]")).toBeTruthy()
  })

  it("shows a manager who sets the module up, and asks nothing", async () => {
    viewer.user = { ...viewer.user, role: "manager" }
    await open()
    expect(box.textContent).toContain(t.adminOnly)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("invites only an administrator of a company that has not begun", async () => {
    await open(FieldSetupInvite)
    expect(box.textContent).toContain(t.invite.title)
    await press(t.invite.later)
    expect(box.textContent).toBe("")
  })
  it.each([["already at work", () => { visits = [{ id: "v" }] }], ["already set up", () => { stored = { ...stored, fieldSetupAnswers: ["profile:brand"] } }], ["not an administrator", () => { viewer.user = { ...viewer.user, role: "manager" } }]])("does not invite: %s", async (_name, make) => {
    make()
    await open(FieldSetupInvite)
    expect(box.textContent).toBe("")
  })
})
