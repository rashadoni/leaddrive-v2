import { describe, expect, it } from "vitest"
import { getMtmSettings, MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"
import { vi } from "vitest"
import {
  answered, coerceFieldMenuHidden, FIELD_PROFILE_IDS, FIELD_SECTIONS, fieldSetupChanges, fieldSetupStart, pickProfile, sectionsNow, sectionsOf, toggleWho,
  type FieldSetupSettings,
} from "@/lib/mtm/field-setup"
import { accessibleNavItems, navItems } from "@/lib/nav-items"

const rows = vi.hoisted(() => ({ list: [] as Array<{ key: string; value: unknown }> }))
vi.mock("@/lib/prisma", () => ({ prisma: { mtmSetting: { findMany: async () => rows.list } } }))

const fresh = { ...MTM_SETTING_DEFAULTS } as unknown as FieldSetupSettings
const buttons = { photo: true, present: true }
const start = (now = fresh) => fieldSetupStart(now, buttons)
const shown = (sections: Record<string, boolean>) => FIELD_SECTIONS.filter((id) => sections[id])

describe("Route & Field setup: answers become the menu", () => {
  it("gives each profile its own menu", () => {
    const menu = (id: (typeof FIELD_PROFILE_IDS)[number]) => shown(sectionsOf(pickProfile(start(), id), fresh))
    expect(menu("distributor")).toEqual(["tasks", "alerts", "photos", "analytics"])
    expect(menu("pharma")).toEqual(["tasks", "contacts", "products", "alerts", "analytics"])
    expect(menu("brand")).toEqual(["tasks", "planograms", "merchandising", "alerts", "photos", "analytics"])
    expect(menu("service")).toEqual(["tasks", "alerts", "photos", "analytics"])
  })

  it("changes nothing for a company that never went through it", () => {
    expect(fresh.fieldMenuHidden).toEqual([])
    const org = { plan: "enterprise", role: "admin", modules: { mtm: true, "route-field": true } }
    expect(accessibleNavItems({ ...org, hiddenFieldSections: [] })).toEqual(accessibleNavItems(org))
  })

  it("takes a hidden page out of the menu and nothing else", () => {
    const org = { plan: "enterprise", role: "admin", modules: { mtm: true, "route-field": true } }
    const all = accessibleNavItems(org).map((item) => item.href)
    expect(accessibleNavItems({ ...org, hiddenFieldSections: ["photos", "activity"] }).map((item) => item.href)).toEqual(all.filter((href) => href !== "/mtm/photos" && href !== "/mtm/activity"))
    // The names the walk uses are the addresses of the menu.
    for (const id of FIELD_SECTIONS) expect(navItems.some((item) => item.href === `/mtm/${id}`), id).toBe(true)
  })

  it("never hides where agents' requests wait, nor what the module stands on", () => {
    for (const href of ["/mtm", "/mtm/routes", "/mtm/map", "/mtm/visits", "/mtm/customers", "/mtm/requests", "/mtm/agents", "/mtm/reports", "/mtm/access", "/mtm/settings"]) {
      expect(navItems.find((item) => item.href === href)?.fieldSection, href).toBeUndefined()
    }
  })

  it("writes only what differs", () => {
    const changes = fieldSetupChanges(pickProfile(start(), "distributor"), fresh)
    expect(changes).toEqual({
      pharmacyPromotionsEnabled: false, fieldContactsEnabled: false,
      fieldMenuHidden: ["products", "operations", "leaderboard", "activity"],
      fieldSetupAnswers: ["profile:distributor", "who:agent", "work:order", "work:photo", "work:task", "size:mid"],
    })
    const saved = { ...fresh, ...changes }
    expect(fieldSetupChanges(fieldSetupStart(saved, buttons), saved)).not.toHaveProperty("fieldMenuHidden")
  })

  it("does not switch off what a working company already uses unless asked", () => {
    const now = { ...fresh, customerEtaLinksEnabled: true, workdayAutoCloseEnabled: true, agentCheckInOutsideZone: true }
    const changes = fieldSetupChanges(pickProfile(start(now), "brand"), now)
    for (const key of ["customerEtaLinksEnabled", "workdayAutoCloseEnabled", "agentCheckInOutsideZone", "alertOutOfZone", "alertLongBreak"]) expect(changes).not.toHaveProperty(key)
  })

  it("shows on the second visit how things are, not what was once answered", () => {
    const saved = { ...fresh, ...fieldSetupChanges(pickProfile(start(), "distributor"), fresh) }
    // Somebody has since switched planograms on and brought the log back.
    const now = { ...saved, planogramsEnabled: true, fieldMenuHidden: ["products"] }
    const again = fieldSetupStart(now, buttons)
    expect(again.profile).toBe("distributor")
    expect(sectionsOf(again, now)).toEqual(sectionsNow(now))
    expect(fieldSetupChanges(again, now)).not.toHaveProperty("fieldMenuHidden")
    expect(fieldSetupChanges(again, now)).not.toHaveProperty("planogramsEnabled")
  })

  it("lets a new answer win over a section switched by hand, and leaves the others", () => {
    const state = { ...pickProfile(start(), "distributor"), own: { photos: true, activity: true } }
    const next = answered(state, { ...state, work: ["order", "task"] }, fresh)
    expect(next.own).toEqual({ activity: true })
    expect(sectionsOf(next, fresh).photos).toBe(false)
  })

  it("ticks an employee's work with him and drops only what nobody left does", () => {
    const both = toggleWho(pickProfile(start(), "distributor"), "med")
    expect(both.work).toEqual(["order", "photo", "present", "task"])
    expect(toggleWho({ ...both, work: [...both.work, "promo"] }, "med").work).toEqual(["order", "photo", "task"])
  })

  it("stops alerts together with their page, and tasks agents would file unseen", () => {
    const state = pickProfile(start(), "service")
    const off = answered(state, { ...state, watch: [], work: ["photo"] }, fresh)
    expect(sectionsOf(off, fresh)).toMatchObject({ alerts: false, tasks: false })
    expect(fieldSetupChanges(off, fresh)).toMatchObject({ alertOutOfZone: false, alertLongBreak: false, agentCheckInOutsideZone: true, taskSelfCreate: false, taskSelfRecurring: false })
  })

  it("reads a stored list by known names only", async () => {
    expect(coerceFieldMenuHidden(["photos", "routes", "photos", 1])).toEqual(["photos"])
    rows.list = [{ key: "fieldMenuHidden", value: ["activity", "customers"] }, { key: "fieldSetupAnswers", value: "x" }]
    expect(await getMtmSettings("org")).toMatchObject({ fieldMenuHidden: ["activity"], fieldSetupAnswers: [] })
  })
})
