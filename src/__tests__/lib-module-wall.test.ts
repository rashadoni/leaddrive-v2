import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { isMenuEntry, navItems, type NavItem } from "@/lib/nav-items"
import {
  buildModuleWall, foldWallText, isSetupHref, moduleIconSrc,
  WALL_BLOCK_ORDER, WALL_MODULES, WALL_SETTINGS_FIRST, WALL_SETTINGS_GROUP,
} from "@/lib/module-wall"

/**
 * «Все модули» folds the menu twice: sections into modules, modules into blocks
 * (owner 2026-12-13). The wall is built from the menu itself, so the question
 * here is whether the whole menu survives the folding.
 */
const menu = navItems.filter(isMenuEntry)
const wall = buildModuleWall(menu)
const modules = wall.blocks.flatMap((block) => block.modules)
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

  it("lists the pages where a module is set up after the ones it is worked in", () => {
    for (const m of modules) {
      const flags = m.sections.map((s) => s.setup)
      expect(flags, m.id).toEqual([...flags].sort((a, b) => Number(a) - Number(b)))
      expect(m.home).toBe(m.sections[0].item)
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
