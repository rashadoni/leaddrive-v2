import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { isMenuEntry, navItems, type NavItem } from "@/lib/nav-items"
import {
  buildModuleWall, foldWallText, groupSpans, isSetupHref, moduleIconSrc, tileSpans,
  WALL_BLOCK_ORDER, WALL_GROUPS, WALL_MODULES, WALL_SETTINGS_FIRST, WALL_SETTINGS_GROUP,
} from "@/lib/module-wall"
import { SECTION_ICONS, sectionIconSrc } from "@/lib/section-icons"

/**
 * «Все модули» folds the menu twice: sections into modules, modules into blocks
 * (owner 2026-12-13). The wall is built from the menu itself, so the question
 * here is whether the whole menu survives the folding.
 */
const menu = navItems.filter(isMenuEntry)
const wall = buildModuleWall(menu)
const modules = wall.blocks.flatMap((block) => block.modules)
const WALL_SETTINGS_ID = "settings"
const messages = (lang: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), "messages", `${lang}.json`), "utf8"))

describe("the wall of modules", () => {
  it("places every menu entry exactly once — as a section of a module or in the settings strip", () => {
    const placed = [...modules.flatMap((m) => m.sections.map((s) => s.item.href)), ...wall.settings.map((item) => item.href)]
    expect(new Set(placed).size).toBe(placed.length)

    // The only entries allowed to be absent are second addresses of a page the module already lists.
    const missing = menu.filter((item) => !placed.includes(item.href))
    for (const item of missing) {
      const twin = modules.find((m) => m.sections.some((s) => s.item.tKey === item.tKey && s.item.href !== item.href))
      expect(twin, `${item.href} is on the menu and not on the wall`).toBeTruthy()
    }
    expect(missing.map((item) => item.href)).toEqual(["/support/voip"])
  })

  it("has a module for every sidebar group: none is left to the nameless fallback", () => {
    expect(modules.filter((m) => m.group).map((m) => m.group)).toEqual([])
    const claimed = new Set([WALL_SETTINGS_GROUP, ...WALL_MODULES.flatMap((def) => def.groups ?? [])])
    expect([...new Set(menu.map((item) => item.group))].filter((group) => !claimed.has(group))).toEqual([])
  })

  it("shows a group it does not know as a module of its own instead of losing it", () => {
    const stranger: NavItem = { ...menu[0], href: "/brand-new", tKey: "brandNew", group: "Brand New" }
    const built = buildModuleWall([...menu, stranger])
    const found = built.blocks.flatMap((block) => block.modules).find((m) => m.group === "Brand New")
    expect(found?.sections.map((s) => s.item.href)).toEqual(["/brand-new"])
    expect(moduleIconSrc(found!.id)).toBe("/icons/modules/module.svg")
  })

  it("takes an entry by its address before its group, and keeps the menu's order inside a module", () => {
    const of = (id: string) => modules.find((m) => m.id === id)!.sections.map((s) => s.item.href)
    expect(of("projects")).toEqual(["/projects"])
    expect(of("crm")).not.toContain("/projects")
    expect(of("calls")).toEqual(["/inbox/voip", "/voip/insights", "/settings/voip", "/settings/call-tasks"])
    expect(of("omni")).not.toContain("/inbox/voip")
    expect(of("kpi")).toEqual(["/leaderboard", "/settings/leaderboard"])
    expect(of("reports")).toEqual(menu.filter((item) => item.group === "Analytics" && item.href.startsWith("/reports")).map((item) => item.href))
    expect(wall.settings.map((item) => item.href)).not.toContain("/settings/voip")
  })

  it("gives every section of a large module a place in one of its groups, in the order written there", () => {
    for (const [id, defs] of Object.entries(WALL_GROUPS)) {
      if (id === WALL_SETTINGS_ID) continue
      const built = modules.find((m) => m.id === id)!
      const listed = defs.flatMap((g) => [...g.work, ...(g.setup ?? [])])
      expect(new Set(listed).size, `${id}: a section stands twice`).toBe(listed.length)
      // A new entry of this module is missing from WALL_GROUPS — or one that left the menu is still there.
      expect([...listed].sort(), id).toEqual(built.sections.map((s) => s.item.tKey).sort())
      expect(built.groups.map((g) => [g.id, g.work.map((s) => s.item.tKey), g.setup.map((s) => s.item.tKey)]), id)
        .toEqual(defs.map((g) => [g.id, g.work, g.setup ?? []]))
    }
    // A long list never goes ungrouped again.
    for (const m of modules) if (!WALL_GROUPS[m.id]) expect(m.sections.length, m.id).toBeLessThanOrEqual(5)
  })

  it("gathers every setting of the organization into a group", () => {
    const listed = WALL_GROUPS[WALL_SETTINGS_ID].flatMap((g) => [...g.work, ...(g.setup ?? [])])
    expect([...listed].sort()).toEqual(wall.settings.map((item) => item.tKey).sort())
    expect(wall.settingsGroups.flatMap((g) => g.work.map((s) => s.item.tKey))).toEqual(listed)
  })

  it("gives every section a picture of its own: the file is there, and no two of one module share it", () => {
    const lists = [...modules.map((m) => [m.id, m.sections.map((s) => s.item.tKey)] as const), [WALL_SETTINGS_ID, wall.settings.map((item) => item.tKey)] as const]
    for (const [id, keys] of lists) {
      // A new menu entry: name its picture in SECTION_ICONS (src/lib/section-icons.ts).
      expect(keys.filter((key) => !sectionIconSrc(key)), id).toEqual([])
      const files = keys.map((key) => sectionIconSrc(key)!)
      expect(files.filter((file, index) => files.indexOf(file) !== index), `${id}: one picture for two sections`).toEqual([])
      for (const file of files) expect(fs.existsSync(path.join(process.cwd(), "public", file)), file).toBe(true)
    }
    const used = new Set(lists.flatMap(([, keys]) => keys))
    expect(Object.keys(SECTION_ICONS).filter((key) => !used.has(key))).toEqual([])
  })

  it("leaves no hole in a row of tiles, nor beside a small group", () => {
    for (let count = 1; count <= 24; count++) {
      const spans = tileSpans(count)
      expect(spans).toHaveLength(count)
      let row = 0
      for (const span of spans) {
        row += span
        expect(row).toBeLessThanOrEqual(12)
        if (row === 12) row = 0
      }
      expect(row, `${count} tiles`).toBe(0)
    }
    expect(tileSpans(5)).toEqual([4, 4, 4, 6, 6])
    expect(groupSpans([4, 4, 4, 2, 2])).toEqual([12, 12, 12, 6, 6])
    expect(groupSpans([1, 3, 2])).toEqual([3, 9, 12])
  })

  it("keeps a section nobody has placed yet, and draws no group the person may open nothing of", () => {
    const newcomer: NavItem = { ...menu.find((item) => item.tKey === "deals")!, href: "/brand-new", tKey: "brandNew" }
    const sales = buildModuleWall([...menu, newcomer]).blocks[0].modules.find((m) => m.id === "sales")!
    expect(sales.groups.at(-1)!.work.at(-1)!.item.href).toBe("/brand-new")

    const seller = buildModuleWall(menu.filter((item) => ["leads", "deals"].includes(item.tKey))).blocks[0].modules[0]
    expect(seller.groups.map((g) => g.id)).toEqual(["find", "sell"])
  })

  it("names every group in all three languages", () => {
    for (const lang of ["az", "ru", "en"]) {
      const words = messages(lang).moduleWall.groups
      for (const [id, defs] of Object.entries(WALL_GROUPS)) {
        for (const g of defs) expect(words[id]?.[g.id], `${lang} ${id}.${g.id}`).toBeTruthy()
      }
    }
  })

  it("a renamed section is still found by its former name", () => {
    const az = messages("az").nav
    for (const [tKey, word] of [["pipelineWaterfall", "Satış boru xətti şəlaləsi"], ["webToLead", "Web-to-Lead"], ["tickets", "Service Desk"]]) {
      const item = menu.find((entry) => entry.tKey === tKey)!
      expect(az[tKey]).not.toBe(word)
      expect((item.searchKeys ?? []).map((key) => az[key]), tKey).toContain(word)
    }
  })

  it("lists the pages where a module is set up after the ones it is worked in", () => {
    for (const m of modules) {
      const flags = m.sections.map((s) => s.setup)
      expect(flags, m.id).toEqual([...flags].sort((a, b) => Number(a) - Number(b)))
      if (m.id === "accounting") expect(m.home.tKey).toBe("accountingPanel")
      else expect(m.home).toBe(m.sections[0].item)
    }
    expect(isSetupHref("/settings/pipelines")).toBe(true)
    expect(isSetupHref("/mtm/settings")).toBe(true)
    expect(isSetupHref("/social-monitoring?scope=all&view=settings")).toBe(true)
    expect(isSetupHref("/deals")).toBe(false)
    expect(isSetupHref("/social-monitoring?scope=all&view=mentions")).toBe(false)
  })

  it("draws nothing for what the person may not open", () => {
    const onlySales = buildModuleWall(menu.filter((item) => item.group === "Sales"))
    expect(onlySales.blocks.map((block) => block.id)).toEqual(["sales"])
    expect(onlySales.blocks[0].modules.map((m) => m.id)).toEqual(["sales"])
    expect(onlySales.settings).toEqual([])
    expect(buildModuleWall([]).blocks).toEqual([])
  })

  it("has an icon file and a name in all three languages for every module and block", () => {
    const icons = path.join(process.cwd(), "public", "icons", "modules")
    for (const id of [...WALL_MODULES.map((def) => def.id), "settings", "module"]) {
      const file = path.join(icons, `${id}.svg`)
      expect(fs.existsSync(file), `${id}.svg`).toBe(true)
      expect(fs.readFileSync(file, "utf8")).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 48 48">/)
    }
    for (const lang of ["az", "ru", "en"]) {
      const wallWords = messages(lang).moduleWall
      for (const def of WALL_MODULES) {
        expect(wallWords.modules[def.id]?.name, `${lang} ${def.id}`).toBeTruthy()
        expect(wallWords.modules[def.id]?.desc, `${lang} ${def.id}`).toBeTruthy()
      }
      for (const block of WALL_BLOCK_ORDER) expect(wallWords.blocks[block], `${lang} ${block}`).toBeTruthy()
    }
  })

  it("names in the settings strip only settings that exist", () => {
    const hrefs = wall.settings.map((item) => item.href)
    for (const href of WALL_SETTINGS_FIRST) expect(hrefs, href).toContain(href)
  })

  it("finds Azerbaijani words typed on a Latin keyboard", () => {
    expect(foldWallText("Satış")).toBe(foldWallText("satis"))
    expect(foldWallText("Müştəri bazası")).toBe("musteri bazasi")
    expect(foldWallText("İdarə paneli")).toBe("idare paneli")
    expect(foldWallText("INBOX")).toBe("inbox")
  })
})

describe("the module pictures of the sidebar and the quick access (2026-12-20)", () => {
  it("every group of the menu has a picture of its own module, and the file is there", async () => {
    const { existsSync } = await import("node:fs")
    const { navItems } = await import("@/lib/nav-items")
    const { navGroupModuleId, moduleIconFor } = await import("@/lib/module-wall")
    const groups = [...new Set(navItems.map((item) => item.group))]
    // a group without a module of its own would carry the common picture: name it in WALL_MODULES
    expect(groups.filter((group) => navGroupModuleId(group) === null)).toEqual([])
    for (const group of groups) expect(existsSync(`public${moduleIconFor(navGroupModuleId(group))}`)).toBe(true)
    expect(navGroupModuleId("Settings")).toBe("settings")
    expect(moduleIconFor(null)).toBe("/icons/modules/module.svg")
  })

  it("an entry takes its module as «Все модули» files it: by its address first, then by its group", async () => {
    const { navItemModuleId } = await import("@/lib/module-wall")
    expect(navItemModuleId({ href: "/deals", group: "Sales" })).toBe("sales")
    expect(navItemModuleId({ href: "/projects", group: "CRM" })).toBe("projects")
    expect(navItemModuleId({ href: "/ai/actions", group: "Analytics" })).toBe("advisor")
    expect(navItemModuleId({ href: "/settings/voip", group: "Settings" })).toBe("calls")
    expect(navItemModuleId({ href: "/settings/users", group: "Settings" })).toBe("settings")
    expect(navItemModuleId({ href: "/x", group: "Nowhere" })).toBeNull()
  })
})
