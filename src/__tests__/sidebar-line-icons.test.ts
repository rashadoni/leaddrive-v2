/**
 * What the sidebar needs of every module (owner 2026-12-21, mock «Меню, помощник настройки…»): a line icon of its
 * own and, in each language, a short name that fits under the icon of the folded menu. A new module or a new menu
 * group without them would be drawn with the common grid and a cut-off name — this file goes red instead.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { navItems } from "@/lib/nav-items"
import { WALL_BLOCK_ORDER, WALL_MODULES, WALL_SETTINGS_GROUP, navGroupModuleId, sidebarGroupOrder } from "@/lib/module-wall"
import { MODULE_LINE_ICONS, moduleLineIcon } from "@/lib/module-line-icons"

const messages = (locale: string) =>
  JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as { nav: { groups: Record<string, string>; groupsShort: Record<string, string> } }
const groups = [...new Set(navItems.map((item) => item.group))]

describe("a module's line icon", () => {
  it("every module of the wall and the settings have one of their own", () => {
    const ids = [...WALL_MODULES.map((def) => def.id), "settings"]
    for (const id of ids) expect(MODULE_LINE_ICONS[id], `module «${id}» has no line icon`).toBeTruthy()
    // no two modules share a picture: the folded menu tells them apart by it
    const icons = ids.map((id) => MODULE_LINE_ICONS[id])
    expect(new Set(icons).size).toBe(icons.length)
  })

  it("every group of the menu is drawn with its module's icon, never the common grid", () => {
    const common = moduleLineIcon(null)
    for (const group of groups) {
      expect(moduleLineIcon(navGroupModuleId(group)), `group «${group}» is drawn with the common icon`).not.toBe(common)
    }
  })
})

describe("the short name under an icon of the folded menu", () => {
  it.each(["az", "ru", "en"])("%s: every group has one, and it fits", (locale) => {
    const { nav } = messages(locale)
    for (const group of groups) {
      const short = nav.groupsShort[group]
      expect(short, `${locale}: group «${group}» has no short name`).toBeTruthy()
      // one word, eleven letters at most: the column is 64 px on a phone
      expect(short.length, `${locale}: «${short}»`).toBeLessThanOrEqual(11)
      expect(short).not.toMatch(/\s/)
    }
    // nothing left over from a group that is gone
    expect(Object.keys(nav.groupsShort).sort()).toEqual(Object.keys(nav.groups).sort())
  })
})

describe("the order of the menu", () => {
  it("is the wall's: block after block, a block's groups by its modules, the settings apart", () => {
    const order = sidebarGroupOrder(["Settings", "Boards", "Finance", "Sales", "CRM", "Communication", "Booking"])
    expect(order.settings).toBe(true)
    expect(order.blocks).toEqual([
      { block: "sales", groups: ["CRM", "Sales", "Booking"] },
      { block: "talk", groups: ["Communication"] },
      { block: "money", groups: ["Finance"] },
      { block: "team", groups: ["Boards"] },
    ])
    expect(order.blocks.map((entry) => WALL_BLOCK_ORDER.indexOf(entry.block!))).toEqual([0, 1, 3, 4])
  })

  it("a group no module names is kept, after the blocks", () => {
    const order = sidebarGroupOrder(["A group of tomorrow", "Sales"])
    expect(order.blocks).toEqual([
      { block: "sales", groups: ["Sales"] },
      { block: null, groups: ["A group of tomorrow"] },
    ])
    expect(order.settings).toBe(false)
    expect(sidebarGroupOrder([WALL_SETTINGS_GROUP])).toEqual({ blocks: [], settings: true })
  })
})
