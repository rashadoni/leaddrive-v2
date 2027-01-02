// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ReactNode, type ComponentProps, type FunctionComponent } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { productLineOf } from "@/lib/product-line"
import { TenantModulesCard } from "@/app/admin/tenants/[id]/tenant-modules-card"
import TenantEditPage from "@/app/admin/tenants/[id]/edit/page"
import { TENANT_MODULE_SECTIONS } from "@/lib/admin-sidebar-catalog"
import { TENANT_AI_PAGES, TENANT_AI_GROUPS, TENANT_AI_SCENARIOS, changeTenantAi, changeTenantAiTogether, readTenantAi } from "@/lib/tenant-ai-access"
import { applyTenantFlagChanges, changeTenantModules, readTenantModules, type TenantModuleFields } from "@/lib/tenant-module-access"

/**
 * «Что включено у клиента» on the tenant's page. `fetch` answers with the real server rules
 * over a stored row, so a press is followed to what is saved and to what comes back.
 */
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "tenant-a" }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next/link", () => ({ default: ({ children, href }: { children?: ReactNode; href: string }) => createElement("a", { href }, children) }))
vi.mock("@/components/admin/voice-numbers-panel", () => ({ VoiceNumbersPanel: () => null }))
vi.mock("@/components/admin/voice-callers-panel", () => ({ VoiceCallersPanel: () => null }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const IntlProvider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const messages = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
const URL = "/api/v1/admin/tenants/tenant-a"
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let container: HTMLDivElement
let root: Root
let row: TenantModuleFields
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (url === `${URL}/modules`) {
      const change = changeTenantModules(row, body.ids, body.enabled)
      if (!change.ok) return answer(change, 409)
      row = { ...row, features: change.features, modules: change.modules }
      return answer({ data: readTenantModules(row) })
    }
    if (url === `${URL}/ai`) {
      const change = changeTenantAiTogether(row, body.changes ?? [body])
      if (!change) return answer({}, 400)
      row = { ...row, ...change }
      return answer({ data: readTenantAi(row) })
    }
    if (url === `${URL}/capabilities`) {
      if (body.action === "approve") row = { ...row, ...changeTenantAi(row, "assistant", "auto") }
      return answer({ data: { capabilities: [] } })
    }
    if (body?.flagChanges) row = { ...row, ...applyTenantFlagChanges(row, body.flagChanges) }
    return answer({ data: row })
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function mount(element: ReactNode, locale = "ru") {
  const errors = vi.fn()
  await act(async () => root.render(createElement(IntlProvider, { locale, messages: messages(locale), timeZone: "UTC", onError: errors }, element)))
  expect(errors).not.toHaveBeenCalled()
}
const card = (fields: TenantModuleFields, { locale = "ru", requests = [] as string[], fromStaffDrive = false } = {}) => {
  row = fields
  return mount(createElement(TenantModulesCard, { tenantId: "tenant-a", slug: "numune", fromStaffDrive, initial: readTenantModules(fields), initialAi: readTenantAi(fields), requests }), locale)
}
// By value, not by selector: jsdom's engine trips over the «&» in a group's name.
const byData = (key: string) => Array.from(container.querySelectorAll<HTMLElement>("*")).filter((item) => item.dataset[key])
const one = (key: string, value: string) => byData(key).find((item) => item.dataset[key] === value)
const menu = () => byData("menuModule").map((item) => item.dataset.menuModule).filter((group) => group !== "Settings")
const listed = () => byData("module").map((item) => item.dataset.module)
const switchIn = (element: HTMLElement | undefined) => element?.querySelector<HTMLButtonElement>('[role="switch"]') ?? null
const moduleSwitch = (group: string) => switchIn(one("module", group))
const part = (id: string) => switchIn(one("modulePart", id))
const inside = (group: string) => click(one("module", group)!.querySelector<HTMLElement>("[aria-expanded]"))
const checked = (element: Element | null) => element?.getAttribute("aria-checked")
const notice = () => container.querySelector("[data-notice]")?.textContent ?? ""
const words = messages("ru").admin.modulesCard
const aiWords = messages("ru").admin.aiCard
const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === label)!
const modulesNow = () => row.modules as Record<string, boolean>
const sent = () => fetchMock.mock.calls.map(([url, init]) => [String(url).replace(URL, ""), init?.method, init?.body ? JSON.parse(String(init.body)) : null])
async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy()
  await act(async () => element!.click())
}
async function type(value: string) {
  const input = container.querySelector("input")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

const ZEYTUN: TenantModuleFields = {
  plan: "enterprise",
  addons: ["ai", "channels", "finance", "mtm", "voip"],
  features: ["ai", "analytics", "boards", "contracts", "crm", "finance", "loyalty", "marketing", "mtm", "omnichannel", "personnel",
    "pharmacy_phone_orders", "complaints_register", "procurement", "route-field", "sales", "settings", "social", "support", "voip"],
  modules: { ai: true, crm: true, mtm: true, voip: true, sales: true, boards: true, social: false, booking: false, finance: true,
    loyalty: true, support: false, settings: false, analytics: false, contracts: true, marketing: true, personnel: true,
    omnichannel: true, procurement: true, "route-field": true, complaints_register: true, pharmacy_phone_orders: true },
}

describe("what the client has", () => {
  it.each(["ru", "az", "en"])("lists every module once, with the one switch that says its state in words, in %s", async (locale) => {
    await card({ plan: "starter", features: ["crm"], modules: {} }, { locale })
    const own = messages(locale)
    expect(menu()).toEqual(["CRM", "Boards"])
    expect([...listed()].sort()).toEqual(TENANT_MODULE_SECTIONS.map((section) => section.group).sort())
    for (const group of listed()) {
      expect(container.textContent).toContain(own.nav.groups[group!])
      const on = menu().includes(group)
      expect(checked(moduleSwitch(group!)), group).toBe(String(on))
      expect(moduleSwitch(group!)!.textContent, group).toBe(on ? own.admin.modulesCard.on : own.admin.modulesCard.off)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Zeytun's own row on 2026-12-13: «Аналитика», «Поддержка», «Соцмониторинг» in the list, `false` in the map.
  it("shows the menu the client has, whatever the list says", async () => {
    await card(ZEYTUN)
    for (const group of ["Support", "Analytics", "Social Monitoring", "Booking"]) expect(checked(moduleSwitch(group)), group).toBe("false")
    expect(menu()).toEqual(expect.arrayContaining(["CRM", "Sales", "Route & Field", "Personnel", "VoIP"]))
    expect(menu()).not.toContain("Support")
  })

  it("saves a module on the press, puts it into the menu beside, and takes it back with «Вернуть»", async () => {
    await card(ZEYTUN)
    await click(moduleSwitch("Booking"))
    expect(sent()).toEqual([["/modules", "PATCH", { ids: ["booking"], enabled: true }]])
    expect(checked(moduleSwitch("Booking"))).toBe("true")
    expect(menu()).toContain("Booking")
    expect(notice()).toContain("«Встречи» включён")
    expect(modulesNow().booking).toBe(true)
    await click(button(words.undo))
    expect(menu()).not.toContain("Booking")
    expect(modulesNow().booking).toBe(false)
    expect(notice()).toContain(words.undone)
  })

  it("«Вернуть» brings back exactly what was on, not the module with everything in it", async () => {
    await card({ ...ZEYTUN, features: ["crm", "sales"], modules: { crm: true, sales: true, boards: false } })
    await inside("Sales")
    expect(container.querySelector("[data-module-details]")!.textContent).toContain("Сделки")
    expect(checked(part("pharmacy_phone_orders"))).toBe("false")
    await click(moduleSwitch("Sales"))
    expect(menu()).not.toContain("Sales")
    expect(part("pharmacy_phone_orders")!.disabled).toBe(true)
    await click(button(words.undo))
    expect(menu()).toContain("Sales")
    // Switching Sales on brings its separate page along; it was off before, so it stays off.
    expect(modulesNow().pharmacy_phone_orders).toBe(false)
  })

  it("switches a page that has a switch of its own, in the same way", async () => {
    await card(ZEYTUN)
    await inside("Sales")
    await click(part("pharmacy_phone_orders"))
    expect(checked(part("pharmacy_phone_orders"))).toBe("false")
    expect(part("pharmacy_phone_orders")!.textContent).toBe(words.off)
    expect(notice()).toContain("скрыт от клиента")
    expect(menu()).toContain("Sales")
    await click(button(words.undo))
    expect(checked(part("pharmacy_phone_orders"))).toBe("true")
  })

  it("keeps «only watch other pages» inside Social Monitoring, where the editor had a pill for it", async () => {
    await card({ ...ZEYTUN, modules: { ...ZEYTUN.modules as object, social: true } })
    await inside("Social Monitoring")
    await click(part("social_brand_protection_only"))
    expect(sent()).toEqual([["", "PUT", { flagChanges: { social_brand_protection_only: true } }]])
    expect(checked(part("social_brand_protection_only"))).toBe("true")
    expect(row.features).toContain("social_brand_protection_only")
    await click(button(words.undo))
    expect(row.features).not.toContain("social_brand_protection_only")
  })

  it("puts the switch back and says so when the save fails", async () => {
    await card(ZEYTUN)
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }))
    await click(moduleSwitch("Booking"))
    expect(checked(moduleSwitch("Booking"))).toBe("false")
    expect(menu()).not.toContain("Booking")
    expect(notice()).toContain(words.failed)
    expect(button(words.undo)).toBeUndefined()
  })

  it("answers the press at once and saves quick presses one after another", async () => {
    await card(ZEYTUN)
    const real = fetchMock.getMockImplementation()!
    let release!: () => void
    fetchMock.mockImplementationOnce(async (...args) => { await new Promise<void>((done) => { release = done }); return real(...args) })
    await click(moduleSwitch("Booking"))
    await click(moduleSwitch("Support"))
    expect([checked(moduleSwitch("Booking")), checked(moduleSwitch("Support"))]).toEqual(["true", "true"])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => release())
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect([modulesNow().booking, modulesNow().support]).toEqual([true, true])
    // «Вернуть» is about the last press only.
    await click(button(words.undo))
    expect([modulesNow().booking, modulesNow().support]).toEqual([true, false])
  })

  it("locks the base module while Support needs it, and says why", async () => {
    await card({ plan: "starter", features: ["crm", "support"], modules: {} })
    expect(moduleSwitch("CRM")!.disabled).toBe(true)
    expect(one("module", "CRM")!.textContent).toContain("нужен для «Поддержка»")
  })

  it("finds a module by its name or by a page in it, and shows only what is on or off", async () => {
    await card(ZEYTUN, { locale: "az" })
    await type("gorus")
    expect(listed()).toContain("Booking")
    expect(listed()).not.toContain("Support")
    // The menu beside is the client's, whatever is being looked for.
    expect(menu()).toContain("Finance")
    await type("zzz")
    expect(listed()).toEqual([])
    expect(container.textContent).toContain("zzz")
    await type("")
    const filters = Array.from(container.querySelectorAll<HTMLElement>("[data-crm-filter]"))
    await click(filters[1])
    expect([...listed()].sort()).toEqual([...menu()].sort())
    await click(filters[2])
    expect(listed().some((group) => menu().includes(group))).toBe(false)
  })

  it("puts what the client asked for on top, and the module's switch is the answer", async () => {
    await card(ZEYTUN, { requests: ["brand-monitoring"] })
    expect(one("request", "brand-monitoring")!.textContent).toContain("Клиент просит включить «Соцмониторинг»")
    await click(button(words.approve))
    expect(sent()).toEqual([["/modules", "PATCH", { ids: ["social"], enabled: true }]])
    expect(byData("request")).toEqual([])
    expect(menu()).toContain("Social Monitoring")
  })

  it("asks the server about a request that is not a module, and can decline one", async () => {
    await card({ plan: "starter", features: ["crm"], modules: {} }, { requests: ["da-vinci-ai", "slack-deal-notifier"] })
    await click(one("request", "slack-deal-notifier")!.querySelectorAll("button")[1])
    expect(sent()).toEqual([["/capabilities", "PATCH", { capabilityId: "slack-deal-notifier", action: "reject_request" }]])
    await click(button(words.approve))
    expect(byData("request")).toEqual([])
    await click(container.querySelectorAll<HTMLElement>("[data-crm-tab]")[1])
    expect(checked(switchIn(one("aiScenario", "assistant")))).toBe("true")
  })
})

describe("what AI does itself", () => {
  const openAi = () => click(container.querySelectorAll<HTMLElement>("[data-crm-tab]")[1])
  const choice = (id: string) => one("aiScenario", id)!.querySelector<HTMLInputElement>("input:checked")?.value
  const choose = (id: string, mode: string) => click(one("aiScenario", id)!.querySelector<HTMLInputElement>(`input[value="${mode}"]`))

  it.each(["ru", "az", "en"])("names every scenario and has one choice of three for what it can act on, in %s", async (locale) => {
    await card(ZEYTUN, { locale })
    await openAi()
    expect(byData("aiScenario").map((item) => item.dataset.aiScenario).sort()).toEqual(["assistant", ...TENANT_AI_SCENARIOS.map((scenario) => scenario.id)].sort())
    for (const scenario of TENANT_AI_SCENARIOS) {
      const element = one("aiScenario", scenario.id)!
      expect(element.querySelectorAll('input[type="radio"]').length, scenario.id).toBe(scenario.suggest ? 3 : 0)
      expect(switchIn(element) !== null, scenario.id).toBe(!scenario.suggest)
    }
  })

  it("reads both old flags at once as «Делает сам», and one choice leaves one flag", async () => {
    await card({ ...ZEYTUN, features: [...ZEYTUN.features as string[], "ai_auto_sentiment", "ai_auto_sentiment_shadow", "ai_auto_triage_shadow"] })
    await openAi()
    expect([choice("sentiment"), choice("triage"), choice("hotLead")]).toEqual(["auto", "suggest", "off"])
    await choose("sentiment", "suggest")
    expect(sent()).toEqual([["/ai", "PATCH", { id: "sentiment", mode: "suggest" }]])
    expect(row.features).toContain("ai_auto_sentiment_shadow")
    expect(row.features).not.toContain("ai_auto_sentiment")
    expect(notice()).toContain(aiWords.modes.suggest)
    await click(button(words.undo))
    expect(choice("sentiment")).toBe("auto")
    expect(row.features).not.toContain("ai_auto_sentiment_shadow")
  })

  it("switches the assistant off although its package is paid, and leaves the modules alone", async () => {
    await card(ZEYTUN)
    const before = menu()
    await openAi()
    await click(switchIn(one("aiScenario", "assistant")))
    expect(readTenantAi(row).assistant).toBe(false)
    expect(checked(switchIn(one("aiScenario", "assistant")))).toBe("false")
    await click(container.querySelectorAll<HTMLElement>("[data-crm-tab]")[0])
    expect(menu()).toEqual(before)
  })

  it("puts the choice back when the save fails", async () => {
    await card(ZEYTUN)
    await openAi()
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    await choose("hotLead", "auto")
    expect(choice("hotLead")).toBe("off")
    expect(notice()).toContain(words.failed)
  })

  const group = (id: string) => one("aiGroup", id)
  const opened = (id: string) => group(id)!.querySelector("[aria-expanded]")!.getAttribute("aria-expanded")
  const chooseGroup = (id: string, mode: string) => click(group(id)!.querySelector<HTMLInputElement>(`input[name="ai-group-${id}"][value="${mode}"]`))
  const rows = () => byData("aiGroup").flatMap((section) => Array.from(section.querySelectorAll<HTMLElement>("[data-ai-scenario]"))).map((item) => item.dataset.aiScenario)

  it("has every scenario in one section, and opens only the sections something works in", async () => {
    expect(TENANT_AI_GROUPS.flatMap((item) => item.scenarios.map((scenario) => scenario.id)).sort())
      .toEqual(TENANT_AI_SCENARIOS.map((scenario) => scenario.id).filter((id) => !TENANT_AI_PAGES.includes(id)).sort())
    await card({ ...ZEYTUN, features: [...ZEYTUN.features as string[], "ai_auto_followup"] })
    await openAi()
    expect([opened("sales"), opened("finance")]).toEqual(["true", "false"])
    await click(group("finance")!.querySelector<HTMLElement>("[aria-expanded]"))
    expect(opened("finance")).toBe("true")
  })

  it("puts sections of modules the client lacks last, and turns the module on from there", async () => {
    await card(ZEYTUN)
    await openAi()
    expect(byData("aiGroup").map((item) => item.dataset.aiGroup).slice(-2).sort()).toEqual(["social", "support"])
    await click(Array.from(group("support")!.querySelectorAll("button")).find((item) => item.textContent === aiWords.enableModule))
    expect(modulesNow().support).toBe(true)
    expect(byData("aiGroup").at(-1)!.dataset.aiGroup).toBe("social")
    expect(readTenantAi(row).modes.triage).toBe("off")
  })

  it("sets a whole section in one save, and one «Вернуть» puts each row back as it was", async () => {
    await card({ ...ZEYTUN, features: [...ZEYTUN.features as string[], "ai_auto_followup"] })
    await openAi()
    await chooseGroup("sales", "suggest")
    expect(sent()).toHaveLength(1)
    expect(["hotLead", "stageAdvance", "followup"].map((id) => readTenantAi(row).modes[id])).toEqual(["suggest", "suggest", "suggest"])
    expect(readTenantAi(row).modes.leadScoring).toBe("off")
    await click(button(words.undo))
    expect(["hotLead", "stageAdvance", "followup"].map((id) => choice(id))).toEqual(["off", "off", "auto"])
    expect(notice()).toContain(words.undone)
  })

  it("asks before a whole section starts writing to customers, naming what will", async () => {
    await card(ZEYTUN)
    await openAi()
    await chooseGroup("clients", "auto")
    expect(sent()).toEqual([])
    const ask = container.querySelector("[data-ai-ask]")!
    expect(ask.textContent).toContain(aiWords.items.meetingRecap.name)
    expect(ask.textContent).not.toContain(aiWords.items.duplicate.name)
    await click(button(aiWords.askNo))
    expect(container.querySelector("[data-ai-ask]")).toBeNull()
    expect(choice("meetingRecap")).toBe("off")
    await chooseGroup("clients", "auto")
    await click(button(aiWords.askYes))
    expect([choice("meetingRecap"), choice("duplicate")]).toEqual(["auto", "auto"])
    expect(one("aiScenario", "meetingRecap")!.textContent).toContain(aiWords.effects.customer)
    expect(one("aiScenario", "duplicate")!.textContent).toContain(aiWords.effects.auto)
  })

  it("finds by a word and by what is on, opening the section it is in", async () => {
    await card({ ...ZEYTUN, features: [...ZEYTUN.features as string[], "ai_daily_briefing"] })
    await openAi()
    await type("просрочен")
    expect(rows()).toEqual(["payment", "briefing"])
    expect(opened("finance")).toBe("true")
    await type("щщщ")
    expect(container.textContent).toContain("щщщ")
    expect(rows()).toEqual([])
    await type("")
    await click(byData("aiFilter").find((item) => item.dataset.aiFilter === "on"))
    expect(rows()).toEqual(["briefing"])
  })
})

describe("the tenant editor next to it", () => {
  it("switches nothing: packages are ticks saved with the form, modules and AI are one link away", async () => {
    row = { ...ZEYTUN, ...{ id: "tenant-a", name: "Tenant", slug: "tenant", maxUsers: 10, maxContacts: 100, branding: {}, settings: {} } }
    await mount(createElement(TenantEditPage))
    expect(container.querySelector("[data-tenant-module-picker]")).toBeNull()
    expect(container.querySelector('[role="switch"]')).toBeNull()
    expect(Array.from(container.querySelectorAll("button")).map((item) => item.textContent?.trim())).not.toEqual(expect.arrayContaining(["on"]))
    expect(Array.from(container.querySelectorAll("a")).map((link) => link.getAttribute("href"))).toContain(`/admin/tenants/tenant-a#modules`)
    await click(Array.from(container.querySelectorAll("label")).find((item) => item.textContent === messages("ru").admin.tenants.addons.loyalty)!.querySelector("input"))
    await click(button(messages("ru").admin.tenants.save))
    const body = sent().at(-1)![2]
    expect(body.addons).toEqual([...ZEYTUN.addons as string[], "loyalty"])
    for (const key of ["features", "flagChanges", "capabilityChanges"]) expect(body).not.toHaveProperty(key)
  })
})

describe("what the client sees at each address (src/lib/brand.ts)", () => {
  const link = () => container.querySelector("[data-client-address]")?.getAttribute("href")
  const note = () => container.querySelector("[data-address-note]")?.textContent
  const shownAddresses = () => byData("address").map((item) => item.dataset.address)
  it("draws both menus of a client with sales and Personnel", async () => {
    await card({ plan: "enterprise", features: ["crm", "sales", "personnel"], modules: { crm: true, sales: true, personnel: true } })
    expect(shownAddresses()).toEqual(["leaddrive", "staffdrive"])
    expect(link()).toBe("https://numune.leaddrive.app")
    expect(menu()).toEqual(expect.arrayContaining(["Sales", "Personnel"]))
    await click(one("address", "staffdrive"))
    expect(link()).toBe("https://numune.staffdrive.app")
    expect(menu()).toEqual(["Personnel"])
    expect(note()).toBe(words.address.personnelOnly)
  })
  it("has one address for a client with one side only, and follows the switches", async () => {
    await card({ plan: "starter", features: ["personnel"], modules: { personnel: true } })
    expect(productLineOf(row)).toBe("staffdrive")
    expect(shownAddresses()).toEqual(["staffdrive"])
    expect(note()).toBe(words.address.staffClient)
    await click(moduleSwitch("Contracts Control"))
    expect(shownAddresses()).toEqual(["leaddrive", "staffdrive"])
    await click(moduleSwitch("Personnel"))
    expect(shownAddresses()).toEqual(["leaddrive"])
  })
  it("keeps StaffDrive's name for whoever registered on its site", async () => {
    await card({ plan: "starter", features: ["contracts", "personnel"], modules: { contracts: true, personnel: true } }, { fromStaffDrive: true })
    expect(shownAddresses()).toEqual(["staffdrive"])
    expect(menu()).toEqual(expect.arrayContaining(["Contracts Control", "Personnel"]))
  })
})
