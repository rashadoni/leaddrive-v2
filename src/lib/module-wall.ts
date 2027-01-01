/**
 * «Все модули» — the menu laid out as a wall of modules (owner 2026-12-13, after an
 * Odoo advert: «как красиво сгруппированы и очень понятны»). The sidebar lists some two
 * hundred sections on one level; here they are folded twice: sections into about
 * twenty modules, modules into a handful of blocks. Nothing is invented — every
 * tile is made of menu entries the person may already open (`accessibleNavItems`).
 *
 * A module takes entries by exact address first, then by sidebar group, so a new
 * entry in a known group lands in its module by itself. A new GROUP needs a line
 * here; until it has one its entries show as a module of their own rather than
 * vanish, and `lib-module-wall.test.ts` goes red.
 */
import type { NavItem } from "@/lib/nav-items"

export const WALL_BLOCK_ORDER = ["sales", "talk", "marketing", "money", "team", "insight", "industry"] as const
export type WallBlockId = (typeof WALL_BLOCK_ORDER)[number]

export interface WallModuleDef {
  /** Also the icon's file name: `/icons/modules/<id>.svg`. */
  id: string
  block: WallBlockId
  /** Entries taken by address, wherever the sidebar keeps them. Win over `groups`. */
  hrefs?: readonly string[]
  /** Sidebar groups whose remaining entries belong here. */
  groups?: readonly string[]
}

export const WALL_MODULES: readonly WallModuleDef[] = [
  { id: "crm", block: "sales", groups: ["CRM"] },
  { id: "sales", block: "sales", groups: ["Sales"] },
  { id: "contracts", block: "sales", groups: ["Contracts Control"] },
  { id: "meetings", block: "sales", groups: ["Booking"] },

  { id: "omni", block: "talk", groups: ["Communication"] },
  { id: "support", block: "talk", groups: ["Support"] },
  { id: "calls", block: "talk", hrefs: ["/inbox/voip", "/support/voip", "/settings/voip", "/settings/call-tasks"], groups: ["VoIP"] },
  { id: "social", block: "talk", groups: ["Social Monitoring"] },

  { id: "marketing", block: "marketing", groups: ["Marketing"] },
  { id: "loyalty", block: "marketing", groups: ["Loyalty Program"] },

  { id: "finance", block: "money", groups: ["Finance"] },
  { id: "procurement", block: "money", groups: ["Procurement"] },
  { id: "manufacturing", block: "money", groups: ["Manufacturing"] },
  { id: "warehouse", block: "money", groups: ["Warehouse"] },
  { id: "accounting", block: "money", groups: ["Accounting"] },
  { id: "pos", block: "money", groups: ["POS"] },

  { id: "boards", block: "team", groups: ["Boards"] },
  { id: "projects", block: "team", hrefs: ["/projects"] },
  { id: "field", block: "team", groups: ["Route & Field"] },
  { id: "personnel", block: "team", groups: ["Personnel"] },
  { id: "approvals", block: "team", groups: ["Signatures & Requests"] },

  { id: "reports", block: "insight", groups: ["Analytics"] },
  { id: "davinci", block: "insight", hrefs: ["/ai-command-center"] },
  { id: "advisor", block: "insight", hrefs: ["/ai/actions"] },
  { id: "kpi", block: "insight", hrefs: ["/leaderboard", "/settings/leaderboard"] },

  { id: "hrm", block: "industry", groups: ["HRM"] },
  { id: "health", block: "industry", groups: ["Health Cloud"] },
  { id: "insurance", block: "industry", groups: ["Insurance Cloud"] },
  { id: "publicSector", block: "industry", groups: ["Public Sector"] },
  { id: "media", block: "industry", groups: ["Media Cloud"] },
  { id: "energy", block: "industry", groups: ["Energy & Utilities"] },
]

export interface WallGroupDef {
  /** Its name is `moduleWall.groups.<module>.<id>`. */
  id: string
  /** The pages one works in, by `tKey`, in the order of the work. */
  work: readonly string[]
  /** The pages where the same work is set up: they stand under it, not in a heap of their own. */
  setup?: readonly string[]
}

/**
 * The sections of a large module, gathered by what a person comes to do
 * (owner 2026-12-13, on eleven sections of Sales in a row: «непонятно… надо было
 * сгруппировать»; mock-up — «Давай»). Groups and sections go in the order of the
 * work. A module of five sections or fewer needs no groups and has none.
 *
 * A new entry of a module listed here needs a place in one of its groups: until it
 * has one it stands at the end of the last group, and `lib-module-wall.test.ts` is red.
 */
export const WALL_GROUPS: Readonly<Record<string, readonly WallGroupDef[]>> = {
  crm: [
    { id: "base", work: ["companies", "contacts", "identityMergeQueue"] },
    { id: "overview", work: ["dashboard", "notifications", "customerInsights"] },
  ],
  sales: [
    { id: "find", work: ["leads", "aiScoring"], setup: ["webToLead", "leadRules"] },
    { id: "sell", work: ["deals", "sequences", "quotes", "pharmacyPhoneOrders", "products"], setup: ["pipelines", "dealNaming", "salesFields"] },
    { id: "plan", work: ["forecast", "forecastSnapshots", "pipelineWaterfall", "dealVelocity"], setup: ["quotas", "territories"] },
  ],
  contracts: [
    { id: "make", work: ["contracts", "contractRequestsNav", "counterpartiesNav"], setup: ["intakeFormsNav", "approvalRulesNav", "approvalDelegatesNav"] },
    { id: "watch", work: ["contractMilestonesNav", "contractLifecycle", "contractAnalyticsNav"] },
    { id: "texts", work: ["contractTemplatesNav", "ourRequisitesNav"] },
  ],
  omni: [
    { id: "chat", work: ["inbox", "inboxCommentsNav", "inboxAnalyticsNav"], setup: ["snippets", "webChatNav"] },
    { id: "auto", work: ["aiAgentNav", "chatbotRulesNav", "inboxMaterialsNav", "businessHoursNav"] },
  ],
  support: [
    { id: "help", work: ["tickets", "agentDesktop", "complaints", "knowledgeBase"], setup: ["ticketCategoriesNav", "macros", "portalUsersNav"] },
    { id: "share", work: ["skillRouting", "agentCalendar", "supportAiNav"] },
    { id: "time", work: ["entitlements"], setup: ["slaPoliciesNav", "escalationRules", "entitlementTemplatesNav"] },
  ],
  loyalty: [
    { id: "daily", work: ["loyaltyProgram", "loyaltyPos", "loyaltyCampaigns"] },
    { id: "rules", work: ["loyaltyBuilder", "loyaltyEarnRules", "loyaltyTiers", "loyaltyPromoCodes"] },
  ],
  field: [
    { id: "today", work: ["mtmDashboard", "mtmMap", "mtmRoutes", "mtmCalendar", "mtmVisits", "mtmTasks"] },
    { id: "places", work: ["mtmCustomers", "mtmContacts", "mtmRequests", "mtmProducts", "mtmPromotions", "mtmPlanograms", "mtmMerch"] },
    { id: "team", work: ["mtmAgents", "mtmOperations", "mtmAlerts", "mtmPhotos"], setup: ["mtmAccess", "mtmSettings"] },
    { id: "results", work: ["mtmAnalytics", "mtmReports", "mtmLeaderboard", "mtmActivity"] },
  ],
  personnel: [
    { id: "day", work: ["personnelToday", "personnelTimesheet", "personnelLeave", "personnelExplanations"] },
    { id: "people", work: ["personnelPeople", "personnelPositions", "personnelHiring", "personnelPayroll", "personnelDocuments", "personnelProperty", "personnelAnnouncements"] },
    { id: "results", work: ["personnelAnalytics", "personnelReports"], setup: ["personnelCompany", "personnelSettings"] },
  ],
  hrm: [
    { id: "day", work: ["workforceToday", "workforceRequests", "workforceCalendar", "workforceExceptions"], setup: ["workforceConfiguration"] },
    { id: "results", work: ["workforceTimesheet", "workforceReports", "workforceSiteTransitions", "workforceEvidence"] },
  ],
  // «Финансы»: the panel and where money is, then who pays whom (owner 2026-12-27, docs/mockups/finance-bank).
  finance: [
    { id: "money", work: ["finance", "financeBank", "setAside", "cashForecast"] },
    { id: "bills", work: ["invoices", "wePay", "eqaime"], setup: ["financeSettingsNav"] },
  ],
  // «Təchizat»: what is bought and from whom, then out of what money.
  procurement: [
    { id: "buy", work: ["procurementPanel", "procurementRequests", "procurementInfo", "procurementTenders", "procurementOrders", "procurementSuppliers"], setup: ["procurementSettings"] },
    { id: "money", work: ["procurementBudgets", "procurementReports"] },
  ],
  // «Склад»: the documents a day is made of, then the reports and the directories the documents pick from (ERP cards 016–019).
  warehouse: [
    { id: "documents", work: ["warehousePanel", "warehouseEqaime", "warehouseReceipts", "warehouseSales", "warehouseReturns", "warehouseProduction", "warehouseRequisitions", "warehouseTransfers"] },
    { id: "stock", work: ["warehouseSupply", "warehouseReserved", "warehousePrices", "warehouseLabels"] },
    { id: "stocktaking", work: ["warehouseStocktakings", "warehouseSurpluses", "warehouseWriteoffs", "warehouseOpeningStock"] },
    { id: "reports", work: ["warehouseStockReport", "warehouseTurnoverReport", "warehouseMovementReport", "warehouseNegativeReport", "warehouseCheckReport"] },
    { id: "directories", work: ["warehouseNomenclature", "warehouseWarehouses", "warehouseCounterparties"] },
  ],
  // «Бухгалтерия»: money, then debts and taxes, the end of the month (owner 2027-01-01, docs/mockups/menu-section-tiles).
  accounting: [
    { id: "money", work: ["accountingBank", "accountingCash", "accountingAccountable", "accountingCurrency"] },
    { id: "debts", work: ["accountingContracts", "accountingWages", "accountingVat", "accountingProfit"] },
    { id: "month", work: ["accountingMonth", "accountingReports", "accountingEqaime", "accountingOperations"] },
    { id: "assets", work: ["accountingAssets", "accountingLanded"] },
    { id: "panel", work: ["accountingPanel"], setup: ["accountingSettings"] },
  ],
  // The organization's own settings, unfolded from the strip under the blocks.
  settings: [
    { id: "company", work: ["organizationSettings", "setupHelper", "billingSettings", "marketplace"] },
    { id: "people", work: ["users", "rolesSettings", "fieldPermissions", "securitySettings", "auditLogSettings"] },
    { id: "connections", work: ["channelsNav", "smtp", "integrations", "apiKeys", "mcpConnect", "customDomainsSettings"] },
    { id: "auto", work: ["aiAutomation", "aiSpend", "workflows", "workflowTemplates"] },
    { id: "view", work: ["customFieldsSettings", "notificationSettings", "dashboardSettings"] },
  ],
}

/** Where «open the module» leads when it is not the first section of the first group. */
const WALL_HOME: Readonly<Record<string, string>> = { accounting: "accountingPanel" }

/** The organization's settings are not a module tile: they are the strip under the blocks. */
export const WALL_SETTINGS_GROUP = "Settings"

/** The settings the strip names itself; the rest are behind «all settings». */
export const WALL_SETTINGS_FIRST: readonly string[] = [
  "/settings/organization", "/settings/users", "/settings/roles", "/settings/channels", "/settings/integrations",
  "/settings/smtp-settings", "/settings/ai-spend", "/settings/security", "/settings/audit-log", "/settings/billing",
]

export interface WallSection {
  item: NavItem
  /** A page where the module is set up, not worked in: listed apart, after the working ones. */
  setup: boolean
}

export interface WallGroup {
  id: string
  work: WallSection[]
  setup: WallSection[]
}

export interface WallModule {
  id: string
  block: WallBlockId
  /** Set for a sidebar group no module claims: the tile is named by the group. */
  group?: string
  sections: WallSection[]
  /** The same sections gathered by what one comes to do; empty for a module without groups (`WALL_GROUPS`). */
  groups: WallGroup[]
  /** Where «open the module» leads: its first working section, or the one `WALL_HOME` names. */
  home: NavItem
}

export interface WallBlock {
  id: WallBlockId
  modules: WallModule[]
}

export interface ModuleWall {
  blocks: WallBlock[]
  settings: NavItem[]
  /** The same settings gathered by what they are about. */
  settingsGroups: WallGroup[]
}

export function isSetupHref(href: string): boolean {
  const [path, query = ""] = href.split("?")
  return path.startsWith("/settings/") || path.endsWith("/settings") || /(?:^|&)view=settings(?:&|$)/.test(query)
}

/** Puts a module's sections into its groups; a group the person may open nothing of is not drawn. */
function gather(defs: readonly WallGroupDef[], sections: readonly WallSection[]): WallGroup[] {
  if (defs.length === 0) return []
  const left = new Map(sections.map((section) => [section.item.tKey, section]))
  const take = (keys: readonly string[] = [], setup: boolean) =>
    keys.flatMap((key) => {
      const section = left.get(key)
      left.delete(key)
      return section ? [{ ...section, setup }] : []
    })
  const groups: WallGroup[] = defs.map((def) => ({ id: def.id, work: take(def.work, false), setup: take(def.setup, true) }))
  const last = groups[groups.length - 1]
  for (const section of left.values()) (section.setup ? last.setup : last.work).push(section)
  return groups.filter((g) => g.work.length + g.setup.length > 0)
}

const MODULE_BY_HREF = new Map(WALL_MODULES.flatMap((def) => (def.hrefs ?? []).map((href) => [href, def.id] as const)))
const MODULE_BY_GROUP = new Map(WALL_MODULES.flatMap((def) => (def.groups ?? []).map((group) => [group, def.id] as const)))

/**
 * The module whose picture a sidebar group carries (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»):
 * the module the wall files the group under; the settings — their own picture; a group no module names — null, and
 * the common picture stands for it (`moduleIconSrc`), so a new group is never drawn without one.
 */
export function navGroupModuleId(group: string): string | null {
  if (group === WALL_SETTINGS_GROUP) return "settings"
  return MODULE_BY_GROUP.get(group) ?? null
}

/** The module a menu entry belongs to, as the wall files it: by its address first, then by its group. */
export function navItemModuleId(item: Pick<NavItem, "href" | "group">): string | null {
  return MODULE_BY_HREF.get(item.href) ?? navGroupModuleId(item.group)
}

const BLOCK_BY_MODULE = new Map(WALL_MODULES.map((def) => [def.id, def.block] as const))
const MODULE_PLACE = new Map(WALL_MODULES.map((def, index) => [def.id, index] as const))

export interface SidebarGroupBlock {
  /** The wall's block the groups stand under; null — groups no module names, kept after the rest. */
  block: WallBlockId | null
  groups: string[]
}

/**
 * The sidebar's groups in the wall's order (owner 2026-12-21, mock «Меню, помощник настройки…» — «Давай»): block
 * after block as «Все модули» lays them out, a block's groups in the order of its modules, the settings last and
 * apart. One order for the two screens, so a module is found in the same place on both; a company with many modules
 * gets the blocks' names as captions. A group no module names is not lost: it stands after the blocks.
 */
export function sidebarGroupOrder(groups: readonly string[]): { blocks: SidebarGroupBlock[]; settings: boolean } {
  const placed = groups.filter((group) => group !== WALL_SETTINGS_GROUP)
  const moduleOf = (group: string) => MODULE_BY_GROUP.get(group) ?? null
  const blocks: SidebarGroupBlock[] = []
  for (const block of WALL_BLOCK_ORDER) {
    const own = placed
      .filter((group) => BLOCK_BY_MODULE.get(moduleOf(group) ?? "") === block)
      .sort((left, right) => (MODULE_PLACE.get(moduleOf(left)!) ?? 0) - (MODULE_PLACE.get(moduleOf(right)!) ?? 0))
    if (own.length > 0) blocks.push({ block, groups: own })
  }
  const unnamed = placed.filter((group) => moduleOf(group) === null)
  if (unnamed.length > 0) blocks.push({ block: null, groups: unnamed })
  return { blocks, settings: groups.includes(WALL_SETTINGS_GROUP) }
}

/** The picture of a group or an entry's module; the common one when none is named. */
export function moduleIconFor(id: string | null): string {
  return moduleIconSrc(id ?? "group:")
}

/**
 * Lays the given menu entries out as the wall. Pass what the person may open —
 * a module with nothing in it is not drawn, a block with no modules neither.
 */
export function buildModuleWall(items: readonly NavItem[]): ModuleWall {

  const taken = new Map<string, NavItem[]>()
  const strays = new Map<string, NavItem[]>()
  const settings: NavItem[] = []
  const put = (map: Map<string, NavItem[]>, key: string, item: NavItem) => {
    const list = map.get(key)
    if (list) list.push(item)
    else map.set(key, [item])
  }
  for (const item of items) {
    const owner = MODULE_BY_HREF.get(item.href) ?? MODULE_BY_GROUP.get(item.group)
    if (owner) put(taken, owner, item)
    else if (item.group === WALL_SETTINGS_GROUP) settings.push(item)
    else put(strays, item.group, item)
  }

  const moduleOf = (id: string, block: WallBlockId, entries: NavItem[], group?: string): WallModule | null => {
    // Two addresses of one page (the call journal sits in both the inbox and support) are one section.
    const seen = new Set<string>()
    const sections: WallSection[] = []
    for (const item of entries) {
      if (seen.has(item.tKey)) continue
      seen.add(item.tKey)
      sections.push({ item, setup: isSetupHref(item.href) })
    }
    if (sections.length === 0) return null
    sections.sort((a, b) => Number(a.setup) - Number(b.setup))
    const groups = gather(WALL_GROUPS[id] ?? [], sections)
    if (groups.length === 0) return { id, block, group, sections, groups, home: sections[0].item }
    const work = groups.flatMap((g) => g.work)
    const ordered = [...work, ...groups.flatMap((g) => g.setup)]
    return { id, block, group, sections: ordered, groups, home: (ordered.find((s) => s.item.tKey === WALL_HOME[id]) ?? ordered[0]).item }
  }

  const blocks: WallBlock[] = WALL_BLOCK_ORDER.map((id) => ({ id, modules: [] }))
  const blockOf = (id: WallBlockId) => blocks[WALL_BLOCK_ORDER.indexOf(id)]
  for (const def of WALL_MODULES) {
    const built = moduleOf(def.id, def.block, taken.get(def.id) ?? [])
    if (built) blockOf(def.block).modules.push(built)
  }
  for (const [group, entries] of strays) {
    const built = moduleOf(`group:${group}`, "industry", entries, group)
    if (built) blockOf("industry").modules.push(built)
  }

  return {
    blocks: blocks.filter((block) => block.modules.length > 0),
    settings,
    settingsGroups: settings.length > 0 ? gather(WALL_GROUPS.settings, settings.map((item) => ({ item, setup: false }))) : [],
  }
}

/** A row of section tiles is twelve parts wide and holds at most four of them. */
const ROW_PARTS = 12
const ROW_TILES = 4

/**
 * How wide each of `count` tiles is, so that no row is left with a hole: five are 3 + 2,
 * seven are 4 + 3, nine are 3 + 3 + 3.
 */
export function tileSpans(count: number): number[] {
  const rows = Math.ceil(count / ROW_TILES)
  return Array.from({ length: rows }, (_, row) => Math.floor(count / rows) + (row < count % rows ? 1 : 0))
    .flatMap((inRow) => Array<number>(inRow).fill(ROW_PARTS / inRow))
}

/**
 * How wide each group is: neighbours that fill one row together share it (2 + 2, 1 + 3),
 * every other group takes the whole width.
 */
export function groupSpans(counts: readonly number[]): number[] {
  const spans: number[] = []
  for (let i = 0; i < counts.length; i++) {
    const pair = counts[i] + (counts[i + 1] ?? ROW_TILES)
    if (pair <= ROW_TILES) {
      spans.push((ROW_PARTS * counts[i]) / pair, (ROW_PARTS * counts[i + 1]) / pair)
      i++
    } else spans.push(ROW_PARTS)
  }
  return spans
}

/** The file of a module's icon; a group without a module of its own gets the common one. */
export function moduleIconSrc(id: string): string {
  return `/icons/modules/${id.startsWith("group:") ? "module" : id}.svg`
}

/**
 * Search text without case and without the Azerbaijani letters a Latin keyboard
 * lacks: «satis» finds «Satış», «musteri» finds «Müştəri».
 */
export function foldWallText(text: string): string {
  return text
    .toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
    .replace(/ё/g, "е")
}
