// @vitest-environment jsdom
/**
 * Route & Field → «Parametrlər», the whole page, as a wall like «Bütün
 * modullar» (owner, 2026-12-20: «параметры не все понятны… интерактивнее с
 * понятными иконками и сеткой, как когда нажимаешь все модули» → mock-up →
 * «Давай, делай»).
 *
 * Blocks by subject, tiles with a picture and how each is set now; a tile
 * pressed opens its settings under its pair of blocks, with «İndi: …» saying
 * in a sentence what they make happen. A closed panel is hidden, not gone —
 * so these tests hold it to what a hidden panel could silently break: an
 * unsaved change survives opening another tile and is marked on its tile, a
 * refused save opens the tile with the mistake, and one save still sends
 * exactly what was changed.
 *
 * The real page with the real Russian copy through the real next-intl; the
 * network is stubbed and keeps what was written. The sections that load their
 * own data are replaced by named placeholders: where they stand is what is
 * tested here.
 */
import { act, createElement, useInsertionEffect, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const viewer = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: viewer.role } } }) }))
vi.mock("@/hooks/use-mtm-org-settings", () => ({ notifyMtmSettingsChanged: vi.fn() }))
vi.mock("@/components/page-description", () => ({ PageDescription: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const section = vi.hoisted(() => (exportName: string, name: string) => async () => {
  const react = await import("react")
  return { [exportName]: () => react.createElement("div", { "data-section": name }) }
})
vi.mock("@/app/(dashboard)/mtm/settings/contact-card-settings", section("ContactCardSettings", "contact-card"))
vi.mock("@/app/(dashboard)/mtm/settings/contact-dictionary-settings", section("ContactDictionarySettings", "contact-dictionary"))
vi.mock("@/app/(dashboard)/mtm/settings/organization-attribute-package-settings", section("OrganizationAttributePackageSettings", "attribute-packages"))
vi.mock("@/app/(dashboard)/mtm/settings/scoring-formula-settings", section("ScoringFormulaSettings", "scoring"))
vi.mock("@/components/mtm/coverage-policy-admin", section("CoveragePolicyAdmin", "coverage"))
vi.mock("@/components/mtm/kpi-policy-admin", section("KpiPolicyAdmin", "kpi"))

import MtmSettingsPage from "@/app/(dashboard)/mtm/settings/page"
import { MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"
import { WALL_ROWS, WALL_TILES } from "@/app/(dashboard)/mtm/settings/settings-wall"

const page = ru.mtmSettingsPage as Record<string, string>
const wall = (page as unknown as Messages).wall as Messages
const tileTitle = (id: string) => (wall.t as Record<string, string>)[id]

let stored: Record<string, unknown> = {}
let writes: Record<string, unknown>[] = []
let refuse: { status: number; body: unknown } | null = null
const fieldAgents = [
  { id: "a-2", name: "Günay İbadova", status: "ACTIVE" },
  { id: "a-1", name: "Seymur Məmmədov", status: "ACTIVE" },
  { id: "a-3", name: "Rasim Həsənov", status: "ACTIVE" },
  { id: "a-9", name: "Uvolen Agent", status: "INACTIVE" },
]

let root: Root
let container: HTMLDivElement
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
}
const tile = (id: string) => container.querySelector(`[data-wall-tile="${id}"]`) as HTMLElement
const tileButton = (id: string) => tile(id).querySelector("[aria-expanded]") as HTMLButtonElement
const tileSwitch = (id: string) => tile(id).querySelector('[role="switch"]') as HTMLButtonElement | null
const tileState = (id: string) => container.querySelector(`[data-testid="mtm-tile-state-${id}"]`)?.textContent ?? null
const mark = (id: string) => container.querySelector(`[data-testid="mtm-tile-mark-${id}"]`)?.getAttribute("data-mark") ?? null
const panel = (id: string) => container.querySelector(`#mtm-settings-panel-${id}`) as HTMLElement
const shownPanels = () => [...container.querySelectorAll("[data-wall-panel]")].filter((node) => !(node as HTMLElement).hidden).map((node) => node.getAttribute("data-wall-panel"))
const openTile = async (id: string) => { if (tileButton(id).getAttribute("aria-expanded") !== "true") await act(async () => { tileButton(id).click() }) }
const settingRow = (key: string) => container.querySelector(`[data-setting-row="${key}"]`) as HTMLElement
const panelOf = (element: Element | null) => element?.closest("[data-wall-panel]")?.getAttribute("data-wall-panel") ?? null
const blockOf = (id: string) => tile(id).closest("[data-wall-category]")?.getAttribute("data-wall-category") ?? null
const now = (id: string) => container.querySelector(`[data-testid="mtm-tile-now-${id}"]`)?.textContent ?? null
const flip = async (key: string) => {
  await act(async () => { (settingRow(key).querySelector('[role="switch"]') as HTMLButtonElement).click() })
}
const press = async (element: Element) => { await act(async () => { (element as HTMLElement).click() }) }
const typeNumber = async (key: string, value: string) => {
  const input = settingRow(key).querySelector('input[type="number"]') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const saveBar = () => container.querySelector('[data-testid="mtm-settings-save-bar"]') as HTMLElement
const pressSave = async () => {
  const button = [...saveBar().querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(page.save)) as HTMLButtonElement
  await act(async () => { button.click() })
  await settle()
}

function Intl({ children }: { children: ReactNode }) {
  return createElement(NextIntlClientProvider, { locale: "ru", messages: ru, timeZone: "Asia/Baku", onError: () => undefined, children })
}
async function open() {
  await act(async () => { root.render(createElement(Intl, null, createElement(MtmSettingsPage))) })
  await settle()
}
async function openAt(address: string) {
  act(() => root.unmount())
  root = createRoot(container)
  window.history.replaceState(null, "", address)
  await open()
}
function ArrivingByLink({ address }: { address: string }) {
  useInsertionEffect(() => { window.history.replaceState(null, "", address) }, [address])
  return createElement(MtmSettingsPage)
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  viewer.role = "manager"
  stored = { ...MTM_SETTING_DEFAULTS }
  writes = []
  refuse = null
  toast.error.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
    const url = String(input)
    if ((init?.method ?? "GET") === "GET") {
      if (url.includes("/visit-policies")) {
        return reply(200, { success: true, data: { policies: [], access: { kind: "admin", canWriteOrganizationWide: true, writableTeamIds: null } } })
      }
      if (url.includes("/mtm/settings")) return reply(200, { success: true, data: stored })
      if (url.includes("/mtm/agents")) return reply(200, { success: true, data: { agents: fieldAgents } })
      return reply(200, { success: true, data: { teams: [], agents: [], customers: [] } })
    }
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>
    writes.push(body)
    if (refuse) return reply(refuse.status, refuse.body)
    stored = { ...stored, ...body }
    return reply(200, { success: true, data: { ignoredKeys: [] } })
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

describe("the settings page as a wall of blocks and tiles", () => {
  it("shows the blocks two to a row, each tile with a picture and its name, and no panel open", async () => {
    await open()
    expect([...container.querySelectorAll("[data-wall-category] h2")].map((heading) => heading.textContent))
      .toEqual(WALL_ROWS.flat().map((category) => ((wall.cats as Record<string, string>)[category])))
    for (const row of container.querySelectorAll("[data-wall-row]")) expect(row.className).toContain("lg:grid-cols-2")
    for (const candidate of WALL_TILES.filter((one) => !one.adminOnlyTile)) {
      expect(tile(candidate.id).querySelector("svg"), candidate.id).not.toBeNull()
      expect(tile(candidate.id).textContent, candidate.id).toContain(tileTitle(candidate.id))
    }
    expect(shownPanels()).toEqual([])
  })

  it("opens a tile's settings under its pair of blocks, one at a time, and closes them again", async () => {
    await open()
    await openTile("geofence")
    expect(shownPanels()).toEqual(["geofence"])
    expect(tileButton("geofence").getAttribute("aria-expanded")).toBe("true")
    // The panel stands in the row of the block that holds the tile.
    expect(panel("geofence").parentElement).toBe(tile("geofence").closest("[data-wall-row]"))
    expect(panel("geofence").textContent).toContain((wall.w as Record<string, string>).geofence)

    await openTile("late")
    expect(shownPanels()).toEqual(["late"])
    await press(tileButton("late"))
    expect(shownPanels()).toEqual([])
    await openTile("photos")
    await press(container.querySelector('[data-testid="mtm-panel-close-photos"]') as HTMLButtonElement)
    expect(shownPanels()).toEqual([])
  })

  it("says on the tile how it is set now, and in the panel what that makes happen", async () => {
    stored = { ...MTM_SETTING_DEFAULTS, geofenceRadius: 300, autoCheckoutMinutes: 120, alertLongBreak: true, timezone: "Asia/Baku" }
    await open()
    expect(tileState("geofence")).toBe("300 м")
    expect(tileState("longVisit")).toBe("через 120 мин")
    // The zone as a person reads it, not «Asia/Baku».
    expect(tileState("timezone")).toBe("Баку (UTC+4)")
    expect(tileState("shareLink")).toBe((wall as Record<string, string>).off)

    await openTile("geofence")
    expect(now("geofence")).toContain("300 м")
    // «+» moves the number by a step a person thinks in, and the sentence follows it.
    await press(panel("geofence").querySelector(`[aria-label$="${(wall as Record<string, string>).stepUp}"]`) as HTMLButtonElement)
    expect(now("geofence")).toContain("350 м")
    expect(tileState("geofence")).toBe("350 м")
    expect(mark("geofence")).toBe("unsaved")
    await pressSave()
    expect(writes).toEqual([{ geofenceRadius: 350 }])

    // A switch tile off says so, and «İndi» says that nothing happens.
    stored = { ...stored, alertLongBreak: false }
    await openAt("/mtm/settings?open=longVisit")
    expect(shownPanels()).toEqual(["longVisit"])
    expect(now("longVisit")).toContain((wall as Record<string, string>).nowOff)
  })

  it("switches a setting from the tile itself, the same setting as in its panel", async () => {
    await open()
    expect(tileSwitch("shareLink")?.getAttribute("aria-checked")).toBe("false")
    await press(tileSwitch("shareLink") as HTMLButtonElement)
    // The tile did not open; the setting changed, here and in the panel.
    expect(shownPanels()).toEqual([])
    expect(settingRow("locationShareLinksEnabled").querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true")
    expect(tileState("shareLink")).toBe((wall as Record<string, string>).on)
    await pressSave()
    expect(writes).toEqual([{ locationShareLinksEnabled: true }])
  })

  it("finds a setting by a word, also without the special letters, and says when there is none", async () => {
    await open()
    const search = container.querySelector('[data-testid="mtm-settings-search"]') as HTMLInputElement
    const type = async (text: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
      await act(async () => { setter?.call(search, text); search.dispatchEvent(new Event("input", { bubbles: true })) })
    }
    await type("фото")
    const bright = WALL_TILES.filter((one) => tile(one.id) && !tile(one.id).className.includes("opacity-35")).map((one) => one.id)
    expect(bright).toEqual(expect.arrayContaining(["photos", "watermark"]))
    expect(bright).not.toContain("timezone")
    // A block with nothing found steps aside.
    expect(container.querySelector('[data-wall-category="company"]')).toBeNull()
    await type("нет такого слова")
    expect(container.querySelector('[data-testid="mtm-settings-search-none"]')?.textContent).toBe((wall as Record<string, string>).none)
  })

  it("puts every setting of the page on exactly one tile, and draws it in that tile's panel", async () => {
    viewer.role = "admin"
    await open()
    const rows = [...container.querySelectorAll("[data-setting-row]")].map((row) => row.getAttribute("data-setting-row") as string)
    for (const key of rows.filter((key) => !["customerEtaLinkChannel", "customerEtaAgentScope"].includes(key))) {
      const holders = WALL_TILES.filter((one) => one.keys.includes(key))
      expect(holders.map((one) => one.id), key).toHaveLength(1)
      expect(panelOf(settingRow(key)), key).toBe(holders[0].id)
    }
    expect(panelOf(container.querySelector('[data-testid="visit-action-switches"]'))).toBe("visitSteps")
    expect(panelOf(container.querySelector('[data-testid="route-target-preview"]'))).toBe("routeButtons")
    expect(panelOf(container.querySelector('[data-section="contact-card"]'))).toBe("clientCard")
    expect(panelOf(container.querySelector('[data-testid="mtm-agent-request-notify-roles"]'))).toBe("requestRoles")
    expect(["geofence", "outsideZone", "photos", "watermark"].map(blockOf)).toEqual(["visit", "visit", "visit", "visit"])
    expect(["late", "offline", "shareLink", "customerEta"].map(blockOf)).toEqual(["map", "map", "map", "map"])
    expect(["visitPolicies", "brandPotential", "excelImports", "gpsHistory"].map(blockOf)).toEqual(["extra", "extra", "extra", "extra"])
    // One place to require a photo: the visit switches. The older page-level switch is gone.
    expect(settingRow("photoRequired")).toBeNull()
  })

  it("opens what an old address named: «?tab=alerts» brings its block, «?open=» opens the tile", async () => {
    await openAt("/mtm/settings?tab=alerts")
    expect(container.querySelector('[data-wall-category="alerts"]')?.className).toContain("ring-4")
    expect(shownPanels()).toEqual([])
    await openAt("/mtm/settings?open=late")
    expect(shownPanels()).toEqual(["late"])
    for (const unknown of ["/mtm/settings?open=nothing", "/mtm/settings?tab=reports", "/mtm/settings"]) {
      await openAt(unknown)
      expect(shownPanels(), unknown).toEqual([])
    }
  })

  it("opens a tile named by a link pressed inside the application, where the address changes only as the page appears", async () => {
    window.history.replaceState(null, "", "/mtm/map?agentId=agent-7")
    await act(async () => { root.render(createElement(Intl, null, createElement(ArrivingByLink, { address: "/mtm/settings?open=wrongPlace" }))) })
    await settle()
    expect(shownPanels()).toEqual(["wrongPlace"])
  })

  it("shows the unit beside every number, in words a person reads", async () => {
    await open()
    const unit = (key: string) => settingRow(key).querySelector('input[type="number"]')?.parentElement?.querySelector("span[aria-hidden]")?.textContent
    expect(unit("geofenceRadius")).toBe(page.unitMetersShort)
    expect(unit("maxPhotosPerVisit")).toBe(page.unitPhotosShort)
    expect(unit("lateAfterHour")).toBe(page.unitHourShort)
    expect(unit("offlineThresholdSeconds")).toBe(page.unitSecondsShort)
  })

  it("keeps an unsaved change through opening another tile, and marks the tile that holds it", async () => {
    await open()
    await openTile("outsideZone")
    await flip("agentCheckInOutsideZone")
    expect(mark("outsideZone")).toBe("unsaved")
    await openTile("longVisit")
    await flip("alertLongBreak")
    expect(panel("outsideZone").hidden).toBe(true)
    expect(settingRow("agentCheckInOutsideZone").querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true")
    expect(WALL_TILES.map((one) => one.id).filter((id) => tile(id) && mark(id))).toEqual(["outsideZone", "longVisit"])

    await pressSave()
    expect(writes).toEqual([{ agentCheckInOutsideZone: true, alertLongBreak: !MTM_SETTING_DEFAULTS.alertLongBreak }])
    expect(WALL_TILES.map((one) => one.id).filter((id) => tile(id) && mark(id))).toEqual([])
  })

  it("opens the tile with the mistake instead of refusing a save about a field nobody can see", async () => {
    await open()
    await openTile("geofence")
    await typeNumber("geofenceRadius", "")
    expect(mark("geofence")).toBe("mistake")
    await openTile("timezone")
    await pressSave()
    expect(writes).toEqual([])
    expect(toast.error).toHaveBeenCalledWith(page.saveInvalid)
    expect(shownPanels()).toEqual(["geofence"])
    expect(settingRow("geofenceRadius").querySelector('[role="alert"]')?.textContent).toBe(page.errRequired)
  })

  it("leads to the field the server refused, too", async () => {
    await open()
    await openTile("offline")
    await typeNumber("offlineThresholdSeconds", "600")
    await openTile("timezone")
    refuse = { status: 400, body: { errors: [{ key: "offlineThresholdSeconds", code: "MTM_SETTING_OUT_OF_RANGE" }] } }
    await pressSave()
    expect(shownPanels()).toEqual(["offline"])
    expect(mark("offline")).toBe("mistake")
    expect(settingRow("offlineThresholdSeconds").querySelector('[role="alert"]')).not.toBeNull()
  })

  it("shows the save bar only while there is something to save", async () => {
    await open()
    expect(saveBar().hidden).toBe(true)
    await press(tileSwitch("outsideZone") as HTMLButtonElement)
    expect(saveBar().hidden).toBe(false)
    expect(saveBar().textContent).toContain(page.dirtyIndicator)
    await pressSave()
    expect(saveBar().hidden).toBe(true)
  })

  it("says why a switch cannot be pressed, and only where it cannot", async () => {
    await open()
    const locked = (key: string) => container.querySelector(`[data-testid="mtm-setting-locked-${key}"]`)?.textContent ?? null
    expect(locked("fieldContactsEnabled")).toBe(page.adminOnlyNote)
    expect(tileSwitch("fieldContacts")?.disabled).toBe(true)
    expect(locked("agentCheckInOutsideZone")).toBeNull()
    expect(tileSwitch("outsideZone")?.disabled).toBe(false)
    expect(locked("gpsInterval")).toBeNull()

    act(() => root.unmount())
    root = createRoot(container)
    viewer.role = "admin"
    await open()
    expect(locked("fieldContactsEnabled")).toBeNull()
    expect(tileSwitch("fieldContacts")?.disabled).toBe(false)
  })

  it("keeps the rollout loaders away from everybody but an administrator, unloaded until opened", async () => {
    const loaders = () => ["contact-dictionary", "attribute-packages", "coverage", "kpi", "scoring"]
      .filter((name) => container.querySelector(`[data-section="${name}"]`) !== null)
    await open()
    expect(tile("implementer")).toBeNull()
    expect(loaders()).toEqual([])

    act(() => root.unmount())
    root = createRoot(container)
    viewer.role = "admin"
    await open()
    expect(tile("implementer")).not.toBeNull()
    expect(loaders()).toEqual([])
    await openTile("implementer")
    expect(panel("implementer").textContent).toContain(page.hintImplementerTools)
    expect(loaders()).toEqual(["contact-dictionary", "attribute-packages", "coverage", "kpi", "scoring"])
  })

  it("says where the client section is switched on when it is off, instead of an empty panel", async () => {
    stored = { ...MTM_SETTING_DEFAULTS, fieldContactsEnabled: false }
    await open()
    await openTile("clientCard")
    expect(container.querySelector('[data-section="contact-card"]')).toBeNull()
    const note = container.querySelector('[data-testid="mtm-settings-clients-off"]')?.textContent ?? ""
    expect(note).toContain(tileTitle("fieldContacts"))
    expect(note).toContain((wall.cats as Record<string, string>).clients)
  })
})

describe("showing an employee's position by a link", () => {
  const KEY = "locationShareLinksEnabled"
  const control = () => settingRow(KEY).querySelector('[role="switch"]') as HTMLButtonElement

  it("is its own tile in «Карта и ссылки», off until somebody turns it on, and says what it opens", async () => {
    await open()
    expect(blockOf("shareLink")).toBe("map")
    expect(control().getAttribute("aria-checked")).toBe("false")
    expect(settingRow(KEY).textContent).toContain(page.lblLocationShareLinks)
    expect(settingRow(KEY).textContent).toContain(page.hintLocationShareLinks)
  })

  it("is the manager's to switch, and one save sends that one key", async () => {
    await open()
    expect(control().disabled).toBe(false)
    await openTile("shareLink")
    await flip(KEY)
    await pressSave()
    expect(writes).toEqual([{ [KEY]: true }])
    expect(control().getAttribute("aria-checked")).toBe("true")
    expect(saveBar().hidden).toBe(true)
  })
})

describe("the bot's «агент едет к вам» link", () => {
  const KEY = "customerEtaLinksEnabled"
  // Two cards, SMS and WhatsApp, each saying what it needs.
  const channel = () => settingRow("customerEtaLinkChannel")?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-value")

  it("is off for a company that never touched it, with no channel to choose", async () => {
    await open()
    expect(panelOf(settingRow(KEY))).toBe("customerEta")
    expect(channel()).toBeUndefined()
    expect(settingRow("customerEtaLinkChannel")).toBeNull()
  })

  it("switched on, offers SMS first, says what WhatsApp needs when picked, and saves both", async () => {
    await open()
    await openTile("customerEta")
    await flip(KEY)
    expect(channel()).toBe("sms")
    expect(settingRow("customerEtaLinkChannel").textContent).toContain(page.hintCustomerEtaLinkChannelSms)
    expect(settingRow("customerEtaLinkChannel").textContent).toContain(page.hintCustomerEtaLinkChannelWhatsapp)
    await press(settingRow("customerEtaLinkChannel").querySelector('[role="radio"][data-value="whatsapp"]') as HTMLButtonElement)
    expect(channel()).toBe("whatsapp")
    expect(tileState("customerEta")).toBe("WhatsApp")
    await pressSave()
    expect(writes).toEqual([{ [KEY]: true, customerEtaLinkChannel: "whatsapp" }])
  })

  it("chooses whose customers under the same switch: the company's active agents, one save sends all three", async () => {
    await open()
    await openTile("customerEta")
    await flip(KEY)
    await settle()
    const choice = () => settingRow("customerEtaAgentScope")
    const radio = (label: string) => [...choice().querySelectorAll('[role="radio"]')].find((button) => button.querySelector("[data-radio-label]")?.textContent === label) as HTMLButtonElement
    const buttonSaying = (scope: ParentNode, text: string) => [...scope.querySelectorAll("button")].find((button) => button.textContent?.includes(text)) as HTMLButtonElement
    expect(radio(page.optCustomerEtaAgentsAll).getAttribute("aria-checked")).toBe("true")
    await press(radio(page.optCustomerEtaAgentsSelected))
    await press(buttonSaying(choice(), page.btnCustomerEtaChooseAgents))
    const list = container.querySelector('[data-testid="customer-eta-agent-list"]') as HTMLElement
    expect([...list.querySelectorAll("label")].map((row) => row.textContent)).toEqual(["Günay İbadova", "Rasim Həsənov", "Seymur Məmmədov"])
    await press(list.querySelector('input[aria-label="Seymur Məmmədov"]') as HTMLInputElement)
    await press(list.querySelector('input[aria-label="Günay İbadova"]') as HTMLInputElement)
    await press(buttonSaying(document, page.btnCustomerEtaAgentsDone))
    await pressSave()
    expect(writes).toEqual([{ [KEY]: true, customerEtaAgentScope: "selected", customerEtaAgentIds: ["a-2", "a-1"] }])
  })
})

describe("who gets agents' requests", () => {
  it("names the ticked roles on the tile and in a sentence, and an administrator changes them", async () => {
    viewer.role = "admin"
    stored = { ...MTM_SETTING_DEFAULTS, agentRequestNotifyRoles: ["ADMIN"] }
    await open()
    expect(tileState("requestRoles")).toBe(page.agentRequestRole_ADMIN)
    await openTile("requestRoles")
    expect(panel("requestRoles").textContent).toContain(page.agentRequestRole_MANAGER)
  })
})

describe("attendance reminders are not in these settings", () => {
  it.each([false, true])("shows none of them, attendance on: %s", async (enabled) => {
    viewer.role = "admin"; stored.attendanceEnabled = enabled
    await open()
    for (const key of ["attendanceEmployeeRemindersEnabled", "attendanceManagerAlertsEnabled", "attendanceAllowSharedInstallations", "attendanceAutoCloseForgottenDay", "attendanceEnabled"]) {
      expect(settingRow(key)).toBeNull()
    }
    expect(settingRow("taskSelfCreate")).not.toBeNull()
  })
})

describe("«Правила заказа»: three rules for an agent's order, each «Нет / Есть / Обязательно»", () => {
  const rules = page.orderRules as unknown as Record<string, Record<string, string>>
  const rule = (name: string) => container.querySelector(`[data-order-rule="${name}"]`) as HTMLElement
  const level = (name: string, chosen: string) => rule(name).querySelector(`[role="radio"][data-level="${chosen}"]`) as HTMLButtonElement

  it("is off for a company that never touched it, and says so on its tile", async () => {
    await open()
    expect(blockOf("orderRules")).toBe("visit")
    expect(container.querySelector('[data-testid="mtm-tile-state-orderRules"]')?.textContent).toBe((wall as Record<string, string>).off)
    await openTile("orderRules")
    for (const name of ["atClient", "routeDay", "shelfPhoto"]) {
      expect(rule(name).getAttribute("data-level")).toBe("off")
      expect(rule(name).textContent).toContain(rules[name].name)
      expect(container.querySelector(`[data-testid="mtm-order-rule-now-${name}"]`)?.textContent).toBe(rules[name].off)
    }
  })

  it("sends with the page's one save only the rules that were changed, and the tile counts them", async () => {
    await open()
    await openTile("orderRules")
    await press(level("shelfPhoto", "required"))
    await press(level("atClient", "ask"))
    expect(container.querySelector('[data-testid="mtm-order-rule-now-shelfPhoto"]')?.textContent).toBe(rules.shelfPhoto.required)
    expect(container.querySelector('[data-testid="mtm-tile-mark-orderRules"]')?.getAttribute("data-mark")).toBe("unsaved")
    await pressSave()
    expect(writes).toEqual([{ agentOrderShelfPhoto: "required", agentOrderAtClient: "ask" }])
    expect(container.querySelector('[data-testid="mtm-tile-state-orderRules"]')?.textContent).toBe("2 правила")
  })

  it("reads a stored value that is none of the three as «Нет»", async () => {
    stored = { ...stored, agentOrderRouteDay: "always" }
    await open()
    await openTile("orderRules")
    expect(rule("routeDay").getAttribute("data-level")).toBe("off")
  })
})
