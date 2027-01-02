import type { FieldMenuSection } from "@/lib/mtm/field-setup"
import { BOOKING_WORKSPACE_ENABLED } from "@/lib/booking/release-phase"
/**
 * Single source of truth for the CRM's main navigation.
 *
 * Previously this array (and the per-group colour maps) lived inline in
 * `src/components/sidebar.tsx`. It was extracted here so the four consumers —
 * the sidebar, the App Launcher overlay, the Cmd+K command palette, and the
 * dashboard Quick Access strip — all read the SAME item list and gate it
 * through the SAME `accessibleNavItems` helper. One code path = no drift and
 * one place to reason about multi-tenant module/feature permissions.
 */
import type { ElementType } from "react"
import { type ModuleId, type AddonFlagId, hasModule } from "@/lib/modules"
import { isTenantCapabilityEnabled, type FieldTenantCapabilityId } from "@/lib/tenant-capabilities"
import { checkPermission, type Role } from "@/lib/permissions"
import { REVIEWER_ROLE, reviewerPageClosed } from "@/lib/reviewer-access"
import { settingsGrantOpensPage } from "@/lib/settings-sections"
import { profileAnswer } from "@/lib/erp/access"
import { isMtmNavigationItemActive } from "@/lib/mtm/navigation"
import { MerchIcon } from "@/components/mtm/merch/merch-icon"
import { PlanogramIcon } from "@/components/mtm/planogram/planogram-icon"
import {
  FolderOpen, Laptop, Megaphone,
  CalendarCheck, Palmtree,
  LayoutDashboard, Building2, Users, Handshake, UserPlus, BookUser,
  CheckSquare, FileText, FileSpreadsheet, Receipt, Calculator, Brain,
  Ticket, BookOpen, Percent, PieChart, BarChart3, Mail, MessageSquare, MessageCircle, Zap,
  Settings, DollarSign, Target, Send, Clock,
  TrendingUp, Filter, Workflow, Server, Bell, CalendarDays, Headphones, Package, RefreshCw,
  FolderKanban, Gavel, MessageCircleQuestion, Wallet, Banknote, MapPin, Route, Camera, AlertTriangle,
  ClipboardCheck, ClipboardList, UserCog, GitBranch, Plug, Keyboard, Shield, Phone, PhoneIncoming,
  Trophy, Activity, FileBarChart, Bot, Sparkles, GraduationCap, Inbox, MessageSquareWarning, Key, Gauge, ChartPie, Award,
  Tag, Wrench, ScanLine, LayoutTemplate, Columns3, Library,
  Globe, Globe2, Hash, LayoutGrid, SearchCheck, Reply, Scale,
  CreditCard, BellRing, Lock, LockOpen,
  // Phase 7 Industry Cloud icons
  HeartPulse, Umbrella, Landmark, PiggyBank, Tv2, Flame,
  ClipboardPlus, FileBadge, FileCheck, Radio, PackageOpen,
  KeyRound, Truck, PackageCheck, ShieldCheck, Factory, Hammer, HandCoins, BadgeDollarSign, Container, Layers3, FileSignature, FileInput,
  MessageSquareText, Warehouse, NotebookText, PenLine, SlidersHorizontal, ToggleRight, ListChecks, Tags, Ruler, FileUp, Boxes, Coins, ListOrdered,
  ScanBarcode, ShoppingBasket, Gift, PackagePlus, PackageMinus, PackageX, ClipboardMinus, ArchiveRestore, PackageSearch, TableProperties, FileWarning, ArrowRightLeft,
  BriefcaseBusiness, Waypoints, UsersRound,
  Upload,
  ArrowLeftRight,
  Download,
  FileCheck2,
  Undo2,
  ReceiptText,
  UserRoundSearch,
} from "lucide-react"

export type MtmNavSection = "daily" | "reference" | "control" | "results" | "administration"

export interface NavItem {
  /**
   * The sidebar GROUP's commercial module — gates visibility when present.
   * Capability-only areas deliberately leave this empty: Workforce must not
   * inherit the Route & Field entitlement just because both share employees.
   */
  module?: ModuleId
  href: string
  icon: ElementType
  tKey: string
  /** Additional translated navigation labels accepted by menu search. */
  searchKeys?: readonly string[]
  group: string
  /** Task-oriented subgroup used only inside the Support module navigation. */
  supportSection?: SupportNavSection
  /** Part of the working day a Route & Field item belongs to; the sidebar
   * separates the parts with a thin line instead of nesting them. */
  mtmSection?: MtmNavSection
  feature?: string
  /**
   * Independently sellable capability layered inside a historical group
   * module. When present it replaces the group's commercial module gate while
   * retaining the group's visual placement and role scope.
   */
  tenantCapability?: FieldTenantCapabilityId
  /**
   * Generic capability spelling used by capability-only areas such as
   * Workforce. Both spellings resolve through the same catalog and preserve
   * legacy MTM grants until an explicit split marker is written.
   */
  capability?: FieldTenantCapabilityId
  /**
   * Cross-cutting paid add-on flag ("ai" | "voip"). When present the item is
   * shown only if the org ALSO has the addon module — on top of the group
   * module gate. Applied on both the superadmin and regular paths of
   * `accessibleNavItems`, mirroring `feature` behavior.
   */
  addon?: AddonFlagId
  /**
   * When true, the dashboard layout does NOT hard-block the PAGE for tenants lacking `module` (it still
   * gates SIDEBAR VISIBILITY by `module`). For pages whose real access boundary is enforced server-side
   * by the API (e.g. /settings/channels — gated + grandfathered in gateChannelsAccess), so a tenant who
   * legitimately has data there (e.g. an existing channel) can still reach the page by URL.
   */
  pageUngated?: boolean
  /**
   * Optional PERMISSION scope (permissions.Module vocabulary) the viewer's role
   * must be able to read for this item to appear. The module gate answers "does
   * the TENANT pay for this?"; this answers "is this role allowed to open it?".
   * Used where one paid module contains a stricter sub-surface — today only the
   * Social Monitoring legal desk (`social-legal`, admin-only) inside the
   * otherwise manager-facing `social` module. Without it a manager would see a
   * menu entry that answers 403 — the exact broken pattern the social-mention
   * notifications had.
   */
  permissionScope?: string
  /**
   * Optional role allow-list for a page that is intentionally narrower than a
   * reusable permission scope. Workforce configuration is session-admin-only:
   * managers may operate work time, but must not be sent to a configuration
   * endpoint that correctly returns 403.
   */
  allowedRoles?: readonly Role[]
  /**
   * The page reads across every module at once (today: the audit journal, which
   * narrates changes to deals, invoices, routes and settings alike). It is not
   * offered to a person an admin hid modules from — `User.hiddenModules`, see
   * user-module-access.ts — because it would show them exactly what was hidden.
   */
  orgWide?: boolean
  /**
   * Organization-level visibility switch (MTM settings). Unlike `module` it
   * is not an entitlement: the page stays reachable by URL and explains the
   * switch, so `isNavItemEnabled` (the page guard) ignores it and only
   * `accessibleNavItems` (menus) applies it. Unknown = shown.
   */
  orgSetting?: NavOrgSettingKey
  /** A page of Route & Field the company may take out of its menu (lib/mtm/field-setup.ts); its address still opens. */
  fieldSection?: FieldMenuSection
  /** A second switch, for a page a company may close inside a section it uses. */
  alsoSetting?: NavOrgSettingKey
  /** An administrator sees the item even with `orgSetting` off: it holds that switch. */
  orgSettingAdminBypass?: true
  /**
   * The menu entry (its href) this page lives inside (owner, 2026-12-05, mockup
   * «Маркетинг»: «шаблоны, журнал и результаты — вкладки «Рассылок»»). The page
   * keeps its address, its module gate and its place in the Ctrl+K search; the
   * sidebar and the launcher do not list it, and the sidebar lights the entry
   * it belongs to (`menuPathname`).
   */
  partOf?: string
  /** Out of the menus and the search; still opens by address — a page that does not yet work on its own. */
  menuHidden?: true
  /**
   * Where the item lives for a tenant (or a person) without `module`: it opens by this module
   * instead and stands in this group. The catalog of products moved from CRM to Sales
   * (owner 2026-12-05) — and an organization that has CRM or Contracts without Sales still
   * writes its contract protocols from that catalog, so it keeps the page where it was.
   */
  homeFallback?: { module: ModuleId; group: string }
  /** The page joins two modules: without the other one the menus do not show it, and its address still opens. */
  alsoModule?: ModuleId
}

/** MTM menu switches. Legacy surfaces default on; attendance defaults off. */
export const NAV_ORG_SETTING_KEYS = ["fieldContactsEnabled", "pharmacyPromotionsEnabled", "attendanceEnabled", "planogramsEnabled", "merchandisingEnabled", "attendanceHiringEnabled"] as const
export type NavOrgSettingKey = (typeof NAV_ORG_SETTING_KEYS)[number]

/** Attendance, planograms and merchandising require explicit opt-in, including while loading. */
export function isNavOrgSettingOn(key: NavOrgSettingKey, value: boolean | undefined): boolean {
  return key === "attendanceEnabled" || key === "planogramsEnabled" || key === "merchandisingEnabled" ? value === true : value !== false
}

export type SupportNavSection = "work" | "team" | "rules"

export const SUPPORT_NAV_SECTION_ORDER: readonly SupportNavSection[] = ["work", "team", "rules"]

/** Search stays inside the caller's accessible items; aliases never grant access. */
export function navItemMatchesSearch(item: NavItem, query: string, label: (key: string) => string): boolean {
  const term = query.trim().toLowerCase()
  return [item.tKey, ...(item.searchKeys ?? [])].some((key) => label(key).toLowerCase().includes(term))
}

/**
 * Shape of the `org` context the navigation gate needs. Matches the object the
 * dashboard layout builds from the session (see `(dashboard)/layout.tsx`).
 */
export interface OrgNavContext {
  plan: string
  addons?: string[]
  modules?: Record<string, boolean>
  role?: string
  /**
   * Modules an admin hid from this person, as the session carries them (already
   * empty for admins). `modules` above arrives masked, so module-gated items
   * need nothing more; this is only for `orgWide` items, which no single module
   * owns.
   */
  hiddenModules?: readonly string[]
  /**
   * Organization switches read after login. Absent while loading or when the
   * tenant has no MTM — every switch then counts as ON, the historical menu.
   */
  orgSettings?: Partial<Record<NavOrgSettingKey, boolean>>
  /** Pages of Route & Field this company took out of its menu. Absent while loading: nothing is hidden. */
  hiddenFieldSections?: readonly string[]
  /**
   * Sections of Settings an admin ticked for this person (lib/settings-sections),
   * as the session carries them — already empty for admins and reviewers.
   */
  settingsSections?: readonly string[]
  /** The profile of «Склад» and «Бухгалтерия» (lib/erp/access). */
  erpProfile?: string
}

/**
 * Build the nav permission context from a NextAuth session user. Centralized so
 * the dashboard layout, command palette, and Quick Access strip can't drift on
 * the default plan/role fallbacks (which would silently diverge the gating).
 */
export function orgFromSession(user: unknown): OrgNavContext {
  const u = user as {
    plan?: string; addons?: string[]; modules?: Record<string, boolean>; role?: string; hiddenModules?: string[]
    settingsSections?: string[]; erpProfile?: string
  } | undefined
  return {
    plan: u?.plan || "enterprise",
    addons: u?.addons || [],
    modules: u?.modules || undefined,
    role: u?.role || "viewer",
    hiddenModules: u?.hiddenModules || [],
    settingsSections: u?.settingsSections || [],
    erpProfile: u?.erpProfile,
  }
}

/** Pages only an administrator can use: every request they make is admin-only. */
const ADMIN_ROLES: readonly Role[] = ["admin", "superadmin"]

export const navItems: NavItem[] = [
  { module: "crm", href: "/dashboard", icon: LayoutDashboard, tKey: "dashboard", group: "CRM" },
  { module: "crm", href: "/companies", icon: Building2, tKey: "companies", group: "CRM" },
  { module: "crm", href: "/contacts", icon: Users, tKey: "contacts", group: "CRM" },
  // "/tasks" (Tapşırıqlar) intentionally removed from the menu — boards are the
  // primary task surface now. The page + /tasks/[id] detail still exist (board
  // cards link to the detail; the DONE-overflow links to /tasks), just unlinked.
  // ── Boards ───────────────────────────────────────────────────────────────
  // Their own section, right under the core one (owner, 2026-11-08: «убери из
  // главного раздела доски и пусть он будет отдельным модулем»). Under «all
  // boards» the sidebar lists every folder and its boards
  // (src/components/sidebar-board-tree.tsx), so switching boards needs no
  // trip back to the list.
  { module: "boards", href: "/boards", icon: Columns3, tKey: "boards", group: "Boards" },
  // The person's own hours (owner, 2026-12-14: «где находятся часы»): an address of
  // its own, so it is in the menu before there is a single board, and has its own video.
  { module: "boards", href: "/boards/my-time", icon: Clock, tKey: "boardsMyTime", searchKeys: ["boardsMyTimeSearch"], group: "Boards" },
  // ── Booking ──────────────────────────────────────────────────────────────
  // Its own group and module since 2026-11-10: a salon buys the bookings and
  // nothing else, and each of the four screens is an address of its own, so
  // the help video belongs to the screen a person opened.
  ...(BOOKING_WORKSPACE_ENABLED ? [
    { module: "booking", href: "/meetings", icon: CalendarCheck, tKey: "bookingWorkspace", searchKeys: ["onlineBooking"], group: "Booking", permissionScope: "bookings" },
    // Everyone who booked and everyone added by hand (owner, 2026-12-13): every Meetings operator
    // works with clients, so — unlike the three set-up screens below — it is not for admins only.
    { module: "booking", href: "/meetings/clients", icon: BookUser, tKey: "bookingClients", group: "Booking", permissionScope: "bookings" },
    // The other three set the section up, and only an administrator may
    // (`canConfigure`). As tabs they were simply absent for everyone else; as
    // menu entries they would be three links to a screen that refuses the
    // person, which the role sandbox caught at once.
    { module: "booking", href: "/meetings/services", icon: Tag, tKey: "bookingServices", group: "Booking", permissionScope: "bookings", allowedRoles: ADMIN_ROLES },
    { module: "booking", href: "/meetings/whatsapp", icon: MessageCircle, tKey: "bookingWhatsApp", group: "Booking", permissionScope: "bookings", allowedRoles: ADMIN_ROLES },
    { module: "booking", href: "/meetings/team", icon: Users, tKey: "bookingTeam", group: "Booking", permissionScope: "bookings", allowedRoles: ADMIN_ROLES },
  ] satisfies NavItem[] : []),
  // ── Sales ────────────────────────────────────────────────────────────────
  // Dedicated Sales group/module (1 группа = 1 модуль): the seller's daily path
  // — leads → deals → quotes (CPQ) → sequences (cadences) → forecast — plus the
  // sales-setup pages (pipelines / quotas / territories). Gated by the `sales`
  // group-module, which is a BASE module (every tenant gets it, like crm), so
  // carving deals/leads out of crm never removes pipeline access. The API gate
  // follows automatically: the deals/leads/offers permission-modules map to
  // `sales` in LEGACY_MODULE_MAP (→ middleware + requireAuth). The FIRST Sales
  // item appears HERE (before Contracts) so the group renders 2nd in the
  // sidebar, right after CRM.
  { module: "sales", href: "/leads", icon: UserPlus, tKey: "leads", group: "Sales" },
  // The seller reads the scoring when choosing whom to call first (mockup
  // «Маркетинг», 2026-12-05). Its data was always the sales module's
  // (`/api/v1/lead-scoring` → `leads` → `sales`; plan-config counts it base),
  // so the page now asks the same module its data does.
  { module: "sales", href: "/ai-scoring", icon: Target, tKey: "aiScoring", searchKeys: ["aiScoringFormer"], group: "Sales" },
  { module: "sales", href: "/deals", icon: Handshake, tKey: "deals", group: "Sales" },
  // Owner, 2026-10-26: phone orders are sales («продажи»), not field work; rights as deals.
  { module: "sales", feature: "pharmacy_phone_orders", href: "/orders", icon: PhoneIncoming, tKey: "pharmacyPhoneOrders", searchKeys: ["pharmacyPhoneOrdersFormer"], group: "Sales", permissionScope: "deals" },
  { module: "sales", href: "/quotes", icon: FileBadge, tKey: "quotes", group: "Sales" },
  // What a quote is written from stands next to the quotes (owner 2026-12-05: «переместить его в
  // модуль продажи»). Without Sales it stays in CRM, as it was — `homeFallback`.
  { module: "sales", href: "/products", icon: Package, tKey: "products", group: "Sales", homeFallback: { module: "crm", group: "CRM" } },
  { module: "sales", href: "/sequences", icon: Zap, tKey: "sequences", group: "Sales" },
  { module: "sales", href: "/forecast", icon: TrendingUp, tKey: "forecast", group: "Sales" },
  { module: "sales", href: "/forecast/snapshots", icon: Camera, tKey: "forecastSnapshots", searchKeys: ["forecastSnapshotsFormer"], group: "Sales" },
  { module: "sales", href: "/forecast/waterfall", icon: Workflow, tKey: "pipelineWaterfall", searchKeys: ["pipelineWaterfallFormer"], group: "Sales" },
  { module: "sales", href: "/forecast/velocity", icon: Gauge, tKey: "dealVelocity", searchKeys: ["dealVelocityFormer"], group: "Sales" },
  // Sales setup — live under /settings/* but their HOME is the sales module, so
  // they're gated by `sales` and shown at the bottom of the Sales group.
  { module: "sales", href: "/settings/pipelines", icon: GitBranch, tKey: "pipelines", searchKeys: ["pipelinesFormer"], group: "Sales" },
  // «Код и название сделки» — one rule for the organisation, changed only by its administrator
  // (src/lib/deals/deal-naming.ts).
  { module: "sales", href: "/settings/deal-naming", icon: Hash, tKey: "dealNaming", group: "Sales", allowedRoles: ADMIN_ROLES },
  // Own fields of deals and leads (owner 2026-12-08: «всё что связано с продажами должно быть в модуле продаж»). The
  // same store and API as Settings → Custom fields, which keeps contacts, companies and tasks; one field, one screen.
  { module: "sales", href: "/settings/sales-fields", icon: Sparkles, tKey: "salesFields", group: "Sales", permissionScope: "settings" },
  { module: "sales", href: "/settings/quotas", icon: Target, tKey: "quotas", searchKeys: ["quotasFormer"], group: "Sales" },
  // The plan is entered per budget department and saved through
  // /api/budgeting, which the server gates on the `budgeting` scope — a sales
  // rep has none, and was offered a page whose every request is refused.
  //
  // The server also asks for the Finance module there, which this entry cannot
  // say: `module` is what files a module under its menu group (the first entry
  // carrying a module names its section — notifications and the user card both
  // read that), so `module: "finance"` here would move all of Finance under
  // Sales. A tenant with Sales and without Finance would see this entry and get
  // "module not enabled" from the API; no such tenant existed on 2026-10-07.
  { module: "sales", href: "/settings/sales-forecast", icon: TrendingUp, tKey: "salesForecastSettings", group: "Sales", permissionScope: "budgeting", menuHidden: true },
  { module: "sales", href: "/settings/territories", icon: MapPin, tKey: "territories", group: "Sales" },
  { module: "sales", href: "/settings/lead-rules", icon: Filter, tKey: "leadRules", searchKeys: ["leadRulesFormer"], group: "Sales" },
  { module: "sales", href: "/settings/web-to-lead", icon: Globe, tKey: "webToLead", searchKeys: ["webToLeadFormer"], group: "Sales" },
  ...(!BOOKING_WORKSPACE_ENABLED ? [{ module: "sales", href: "/settings/booking", icon: CalendarCheck, tKey: "onlineBooking", searchKeys: ["bookingWorkspace"], group: "Sales", permissionScope: "bookings", allowedRoles: ADMIN_ROLES } satisfies NavItem] : []),
  { module: "contracts", href: "/contracts", icon: FileText, tKey: "contracts", group: "Contracts Control" },
  // Everyone the organization has a contract with — the same companies and contacts as the CRM, so a Contracts-only client sees them.
  { module: "contracts", href: "/contracts/counterparties", icon: BookUser, tKey: "counterpartiesNav", group: "Contracts Control" },
  { module: "contracts", href: "/contracts/lifecycle", icon: RefreshCw, tKey: "contractLifecycle", searchKeys: ["contractLifecycleFormer"], group: "Contracts Control" },
  { module: "contracts", href: "/contracts/templates", icon: Library, tKey: "contractTemplatesNav", group: "Contracts Control" },
  // Our side of a contract — the same settings as Finance's invoice page, so a Contracts-only client can fill it.
  { module: "contracts", href: "/contracts/requisites", icon: Landmark, tKey: "ourRequisitesNav", group: "Contracts Control", allowedRoles: ADMIN_ROLES },
  { module: "contracts", href: "/settings/intake-forms", icon: ClipboardList, tKey: "intakeFormsNav", group: "Contracts Control" },
  { module: "contracts", href: "/contracts/request", icon: Send, tKey: "contractRequestsNav", group: "Contracts Control" },
  // Approval config (rules + delegates) lives in the Contracts group — same
  // pattern as intake-forms above: the page sits under /settings/* but its real
  // home is the contracts module, so it's gated by `contracts` and shown here
  // (not buried in the Parametrlər catch-all). The /settings landing no longer
  // duplicates these tiles.
  { module: "contracts", href: "/settings/approval-rules", icon: GitBranch, tKey: "approvalRulesNav", group: "Contracts Control" },
  { module: "contracts", href: "/settings/approval-delegates", icon: UserCog, tKey: "approvalDelegatesNav", searchKeys: ["approvalDelegatesNavFormer"], group: "Contracts Control", homeFallback: { module: "approvals", group: "Signatures & Requests" } },
  { module: "contracts", href: "/contracts/milestones", icon: CheckSquare, tKey: "contractMilestonesNav", group: "Contracts Control" },
  { module: "contracts", href: "/contracts/analytics", icon: BarChart3, tKey: "contractAnalyticsNav", group: "Contracts Control" },
  { module: "crm", href: "/notifications", icon: Bell, tKey: "notifications", group: "CRM" },
  // CDP / unified customer profile is CRM infrastructure, not Marketing. It is
  // available with the CRM module even when Marketing is disabled, so it must
  // live in the CRM group too. Otherwise a CRM-only tenant sees a misleading
  // "Marketing" section although no Marketing entitlement was selected.
  // CDP (Customer Data Platform) is FREE base infrastructure: its API scope
  // `data-cloud` is intentionally ungated (INTENTIONALLY_UNGATED in modules.ts),
  // so gate the nav on the base `crm` module too — visible to EVERY tenant, not
  // behind the paid `marketing` add-on. `navItem.module` drives both the sidebar
  // AND the page-level ModuleDisabled gate (layout.tsx:76), so navigation,
  // page and API agree (all free). Decision 2026-06-20: CDP = free base.
  { module: "crm", href: "/cdp/insights", icon: Sparkles, tKey: "customerInsights", group: "CRM" },
  { module: "crm", href: "/cdp/merge-queue", icon: GitBranch, tKey: "identityMergeQueue", searchKeys: ["identityMergeQueueFormer"], group: "CRM" },
  // Marketing: five entries (owner, 2026-12-05, mockup «Маркетинг» — «Давай»):
  // mailings, audience, automation, surveys, events. Templates, the mail log
  // and the results are tabs of the mailings (`partOf`); the ad conversions sit
  // in Settings next to the other connections, the lead scoring in Sales.
  { module: "marketing", href: "/campaigns", icon: Mail, tKey: "campaigns", group: "Marketing" },
  { module: "marketing", href: "/segments", icon: Filter, tKey: "segments", group: "Marketing" },
  // Loyalty Program is its own tenant module: all loyalty CRUD/POS sections
  // stay under /loyalty/* routes, but their nav/page/API gate is `loyalty`
  // rather than the broader Marketing module.
  { module: "loyalty", href: "/loyalty/builder", icon: Sparkles, tKey: "loyaltyBuilder", searchKeys: ["loyaltyBuilderFormer"], group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/dashboard", icon: Award, tKey: "loyaltyProgram", searchKeys: ["loyaltyProgramFormer"], group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/pos", icon: ScanLine, tKey: "loyaltyPos", searchKeys: ["loyaltyPosFormer"], group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/campaigns", icon: Gift, tKey: "loyaltyCampaigns", group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/tiers", icon: Trophy, tKey: "loyaltyTiers", searchKeys: ["loyaltyTiersFormer"], group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/earn-rules", icon: Zap, tKey: "loyaltyEarnRules", searchKeys: ["loyaltyEarnRulesFormer"], group: "Loyalty Program" },
  { module: "loyalty", href: "/loyalty/promo-codes", icon: Ticket, tKey: "loyaltyPromoCodes", group: "Loyalty Program" },
  { module: "marketing", href: "/email-templates", icon: Send, tKey: "emailTemplates", group: "Marketing", partOf: "/campaigns" },
  { module: "marketing", href: "/email-log", icon: FileText, tKey: "emailLog", group: "Marketing", partOf: "/campaigns" },
  // Attribution model is the ENGINE that computes Campaign ROI's attributed
  // revenue; both live inside the mailings, the ROI as their «Results» tab.
  { module: "marketing", href: "/attribution/models", icon: ChartPie, tKey: "attributionModels", group: "Marketing", partOf: "/campaigns" },
  { module: "marketing", href: "/campaign-roi", icon: TrendingUp, tKey: "campaignRoi", group: "Marketing", partOf: "/campaigns" },
  // A connection, not daily work: a card of «Settings → Integrations» (mockup
  // «Маркетинг», 2026-12-05). Still the marketing module's page.
  { module: "marketing", href: "/settings/ad-conversions", icon: Megaphone, tKey: "adConversions", group: "Marketing", partOf: "/settings/integrations" },
  { module: "marketing", href: "/journeys", icon: Workflow, tKey: "journeys", group: "Marketing" },
  { module: "marketing", href: "/surveys", icon: Sparkles, tKey: "surveys", group: "Marketing" },
  { module: "marketing", href: "/events", icon: CalendarDays, tKey: "events", group: "Marketing" },
  // Counted only by hand today (its job is in no installer): out of the menu
  // until it works by itself.
  { module: "marketing", href: "/accounts/engagement", icon: Building2, tKey: "accountEngagement", group: "Marketing", menuHidden: true },
  { module: "omnichannel", href: "/inbox", icon: MessageSquare, tKey: "inbox", searchKeys: ["inboxFormer"], group: "Communication" },
  { module: "omnichannel", href: "/settings/snippets", icon: Hash, tKey: "snippets", group: "Communication" },
  { module: "omnichannel", href: "/inbox/analytics", icon: BarChart3, tKey: "inboxAnalyticsNav", searchKeys: ["inboxAnalyticsNavFormer"], group: "Communication" },
  { module: "omnichannel", href: "/inbox/chatbot-rules", icon: Bot, tKey: "chatbotRulesNav", group: "Communication" },
  { module: "omnichannel", href: "/inbox/materials", icon: FolderOpen, tKey: "inboxMaterialsNav", group: "Communication" },
  { module: "omnichannel", href: "/inbox/business-hours", icon: Clock, tKey: "businessHoursNav", group: "Communication" },
  { module: "omnichannel", href: "/inbox/voip", icon: Phone, tKey: "voipCalls", searchKeys: ["voipCallsFormer"], group: "Communication", addon: "voip" },
  // ── Social Monitoring («Sosial monitorinq») ────────────────────────────────
  // Отдельная сайдбар-группа (по просьбе владельца, 2026-07-31): все виды
  // страницы /social-monitoring вынесены из внутристраничной панели в меню.
  // Гейт — СОБСТВЕННЫЙ модуль `social` (2026-08-01): пока группа висела на
  // `omnichannel`, в админке обе группы делили один тумблер и выключение
  // Communication уносило соцмониторинг вместе с собой. Тенантам, у которых был
  // omnichannel, `social` дописан бэкфилл-миграцией 20260801090000.
  // Href'ы несут query-параметры одного роута; sidebar и matchNavItem матчат
  // их по pathname-части (см. navItemPathname), подсветка — по query.
  { module: "social", href: "/social-monitoring?scope=all&view=overview", icon: Activity, tKey: "socialMonitoringOverview", searchKeys: ["socialMonitoringOverviewFormer"], group: "Social Monitoring" },
  { module: "social", href: "/social-monitoring?scope=all&view=mentions", icon: SearchCheck, tKey: "socialMonitoringFindings", searchKeys: ["socialMonitoringReplies"], group: "Social Monitoring" },
  { module: "social", href: "/social-monitoring?view=monitors", icon: LayoutGrid, tKey: "socialMonitoringClients", searchKeys: ["socialMonitoringClientsFormer"], group: "Social Monitoring" },
  { module: "social", href: "/social-monitoring?scope=all&view=reports", icon: FileText, tKey: "socialMonitoringReports", searchKeys: ["socialMonitoringReportsFormer"], group: "Social Monitoring" },
  { module: "social", href: "/social-monitoring?scope=all&view=settings", icon: Settings, tKey: "socialMonitoringSettings", searchKeys: ["socialMonitoringSettingsFormer"], group: "Social Monitoring" },
  // Inside those five: found by the search and by their address.
  { module: "social", href: "/social-monitoring?scope=all&view=scenarios", icon: Target, tKey: "socialMonitoringScenarios", group: "Social Monitoring", partOf: "/social-monitoring?view=monitors" },
  { module: "social", href: "/social-monitoring?scope=all&view=subjects", icon: Tag, tKey: "socialMonitoringSubjects", searchKeys: ["socialMonitoringSubjectsFormer"], group: "Social Monitoring", partOf: "/social-monitoring?view=monitors" },
  { module: "social", href: "/social-monitoring?scope=all&view=legal", icon: Scale, tKey: "socialMonitoringLegal", group: "Social Monitoring", permissionScope: "social-legal", partOf: "/social-monitoring?scope=all&view=settings" },
  { module: "social", href: "/social-monitoring?scope=all&view=sources", icon: Plug, tKey: "socialMonitoringSources", group: "Social Monitoring", partOf: "/social-monitoring?scope=all&view=settings" },
  { module: "social", href: "/social-monitoring?scope=all&view=media", icon: ScanLine, tKey: "socialMonitoringMedia", searchKeys: ["socialMonitoringMediaFormer"], group: "Social Monitoring", partOf: "/social-monitoring?scope=all&view=settings" },
  { module: "social", href: "/social-monitoring?scope=all&view=agent", icon: Sparkles, tKey: "socialMonitoringAgent", searchKeys: ["socialMonitoringAgentFormer"], group: "Social Monitoring", partOf: "/social-monitoring?scope=all&view=settings" },
  { module: "social", href: "/social-monitoring?scope=all&view=advanced", icon: Settings, tKey: "socialMonitoringAdvanced", group: "Social Monitoring", partOf: "/social-monitoring?scope=all&view=settings" },
  // Post-call analysis is part of the independently purchasable VoIP module,
  // not Support. A tenant with VoIP but without the service-desk module must
  // still see the summaries, transcripts and next steps from its AI calls.
  { module: "voip", href: "/voip/insights", icon: Brain, tKey: "conversationInsights", group: "VoIP" },
  { module: "support", href: "/tickets", icon: Ticket, tKey: "tickets", searchKeys: ["ticketsFormer"], group: "Support", supportSection: "work" },
  { module: "support", feature: "complaints_register", href: "/complaints", icon: MessageSquareWarning, tKey: "complaints", group: "Support", supportSection: "work" },
  { module: "support", href: "/support/agent-desktop", icon: Headphones, tKey: "agentDesktop", searchKeys: ["agentDesktopFormer"], group: "Support", supportSection: "work" },
  { module: "support", href: "/support/voip", icon: Phone, tKey: "voipCalls", searchKeys: ["voipCallsFormer"], group: "Support", addon: "voip", supportSection: "work" },
  { module: "support", href: "/knowledge-base", icon: BookOpen, tKey: "knowledgeBase", group: "Support", supportSection: "work" },
  { module: "support", href: "/support/skill-routing", icon: Route, tKey: "skillRouting", searchKeys: ["skillRoutingFormer"], group: "Support", supportSection: "team" },
  { module: "support", href: "/support/calendar", icon: CalendarDays, tKey: "agentCalendar", searchKeys: ["agentCalendarFormer"], group: "Support", supportSection: "team" },
  { module: "support", href: "/settings/portal-users", icon: Shield, tKey: "portalUsersNav", group: "Support", supportSection: "team" },
  // Ticket/service-desk rules may live under /support/* or /settings/*, but
  // their product home remains Support rather than the generic Settings group.
  { module: "support", href: "/settings/ticket-categories", icon: Tag, tKey: "ticketCategoriesNav", searchKeys: ["ticketCategoriesNavFormer"], group: "Support", supportSection: "rules" },
  { module: "support", href: "/settings/sla-policies", icon: Clock, tKey: "slaPoliciesNav", searchKeys: ["slaPoliciesNavFormer"], group: "Support", supportSection: "rules" },
  { module: "support", href: "/support/entitlements", icon: Shield, tKey: "entitlements", group: "Support", supportSection: "rules" },
  { module: "support", href: "/settings/entitlement-templates", icon: LayoutTemplate, tKey: "entitlementTemplatesNav", group: "Support", supportSection: "rules" },
  { module: "support", href: "/settings/escalation", icon: AlertTriangle, tKey: "escalationRules", searchKeys: ["escalationRulesFormer"], group: "Support", supportSection: "rules" },
  { module: "support", href: "/settings/macros", icon: Keyboard, tKey: "macros", searchKeys: ["macrosFormer"], group: "Support", supportSection: "rules" },
  { module: "support", href: "/support/ai-settings", icon: Bot, tKey: "supportAiNav", group: "Support", addon: "ai", allowedRoles: ["admin", "superadmin"], supportSection: "rules" },
  { module: "finance", href: "/invoices", icon: FileSpreadsheet, tKey: "invoices", group: "Finance" },
  // Suppliers' bills, payment orders and new e-qaimə in one list (owner 2026-12-27, docs/mockups/we-pay).
  { module: "finance", href: "/finance/pay", icon: Banknote, tKey: "wePay", searchKeys: ["wePayFormer"], group: "Finance", permissionScope: "finance" },
  // The statement, the payments that came and went, the accounts (owner 2026-12-27, docs/mockups/finance-bank).
  { module: "finance", href: "/finance/bank", icon: Landmark, tKey: "financeBank", searchKeys: ["financeBankFormer"], group: "Finance", permissionScope: "finance" },
  // What of the money is free and what is kept for the tax, the salaries, a purchase (owner 2026-12-28, docs/mockups/funds).
  { module: "finance", href: "/finance/funds", icon: PiggyBank, tKey: "setAside", searchKeys: ["setAsideFormer"], group: "Finance", permissionScope: "finance" },
  // The electronic invoices of e-Taxes by what there is to do with them (owner 2026-12-28, docs/mockups/e-qaime).
  { module: "finance", href: "/finance/e-qaime", icon: ReceiptText, tKey: "eqaime", searchKeys: ["eqaimeFormer"], group: "Finance", permissionScope: "finance" },
  // Will the money last the next thirteen weeks (owner 2026-12-27, docs/mockups/owner-money).
  { module: "finance", href: "/finance/forecast", icon: TrendingUp, tKey: "cashForecast", searchKeys: ["cashForecastFormer"], group: "Finance", permissionScope: "finance" },
  // Out of the menu since 2026-12-27 (owner on the finance audit: «убирай лишние разделы», docs/module-plans/finance-audit.md):
  // subscriptions nobody can create, the profitability and the price list of one IT company, and the sales plan by
  // departments nobody can add. Their pages, data and gates stay; they open by address.
  { module: "finance", href: "/billing/subscriptions", icon: RefreshCw, tKey: "subscriptionsOverview", group: "Finance", menuHidden: true },
  // The scopes are the ones the APIs behind these two pages are gated by
  // (/api/finance → `finance`, /api/cost-model → `profitability`). Sales and
  // support have neither, and a menu entry whose every request is refused is
  // worse than no entry.
  { module: "finance", href: "/finance", icon: Wallet, tKey: "finance", searchKeys: ["financeFormer"], group: "Finance", permissionScope: "finance" },
  // A tab of «Finance» with a switch of its own in the tenant card: off for everyone until its figures match a sent declaration.
  { module: "finance", feature: "vat_declaration", href: "/finance/vat", icon: Receipt, tKey: "vatDeclaration", group: "Finance", permissionScope: "finance", partOf: "/finance" },
  // An e-qaimə from an invoice (owner 2026-12-29, docs/mockups/e-qaime-send): off until the first one is signed on the live portal.
  { module: "finance", feature: "e_qaime_send", href: "/finance/e-qaime/send", icon: ReceiptText, tKey: "eqaimeSend", group: "Finance", permissionScope: "finance", partOf: "/finance/e-qaime" },
  { module: "finance", href: "/profitability", icon: Calculator, tKey: "profitability", group: "Finance", permissionScope: "profitability", menuHidden: true },
  { module: "finance", href: "/pricing", icon: DollarSign, tKey: "pricing", group: "Finance", menuHidden: true },
  // ── Signatures & Requests ────────────────────────────────────────────────
  // «İmza və sorğular» (docs/module-plans/sign-approvals.md, owner 2026-12-13):
  // its own module, off unless a tenant is given it.
  { module: "approvals", href: "/requests", icon: ClipboardCheck, tKey: "requests", group: "Signatures & Requests", permissionScope: "requests" },
  { module: "approvals", href: "/signatures", icon: FileSignature, tKey: "signatures", group: "Signatures & Requests", permissionScope: "signatures" },
  // ── Procurement ──────────────────────────────────────────────────────────
  // Purchasing for a customer order (docs/sales-procurement/README.md): its own
  // module, off unless a tenant is given it.
  { module: "procurement", href: "/procurement", icon: LayoutDashboard, tKey: "procurementPanel", group: "Procurement", permissionScope: "procurement" },
  { module: "procurement", href: "/procurement/requests", icon: ClipboardList, tKey: "procurementRequests", group: "Procurement", permissionScope: "purchase-requests" },
  { module: "procurement", href: "/procurement/info", icon: MessageCircleQuestion, tKey: "procurementInfo", group: "Procurement", permissionScope: "procurement" },
  { module: "procurement", href: "/procurement/tenders", icon: Gavel, tKey: "procurementTenders", group: "Procurement", permissionScope: "procurement" },
  { module: "procurement", href: "/procurement/orders", icon: PackageCheck, tKey: "procurementOrders", group: "Procurement", permissionScope: "procurement" },
  { module: "procurement", href: "/procurement/suppliers", icon: Truck, tKey: "procurementSuppliers", group: "Procurement", permissionScope: "procurement" },
  { module: "procurement", href: "/procurement/budgets", icon: Wallet, tKey: "procurementBudgets", group: "Procurement", permissionScope: "procurement-costs" },
  { module: "procurement", href: "/procurement/reports", icon: BarChart3, tKey: "procurementReports", group: "Procurement", permissionScope: "procurement-costs" },
  { module: "procurement", href: "/procurement/settings", icon: ShieldCheck, tKey: "procurementSettings", group: "Procurement", permissionScope: "procurement" },
  // ── Manufacturing ────────────────────────────────────────────────────────
  // Production to a customer's order (docs/module-plans/manufacturing.md): its
  // own module, off unless a tenant is given it.
  { module: "manufacturing", href: "/manufacturing/orders", icon: Factory, tKey: "manufacturingOrders", group: "Manufacturing", permissionScope: "manufacturing" },
  { module: "manufacturing", href: "/manufacturing/my-work", icon: Hammer, tKey: "manufacturingMyWork", group: "Manufacturing", permissionScope: "manufacturing" },
  { module: "manufacturing", href: "/manufacturing/specs", icon: Layers3, tKey: "manufacturingSpecs", group: "Manufacturing", permissionScope: "manufacturing" },
  { module: "manufacturing", href: "/manufacturing/reports", icon: BarChart3, tKey: "manufacturingReports", group: "Manufacturing", permissionScope: "manufacturing" },
  // ── Warehouse, Accounting ────────────────────────────────────────────────
  // The ERP modules (scripts/erp/README.md), each off unless a tenant is given it.
  // Two groups, not one: the tenant card draws one switch per sidebar group.
  // «Panel» is the name the owner chose for the way in (docs/module-plans/warehouse.md);
  // the sections behind it come with the next cards. The forms of «Настройки» open from
  // its page (src/lib/erp/settings-menu.ts): out of the sidebar, in the search.
  { module: "warehouse", href: "/warehouse", icon: Warehouse, tKey: "warehousePanel", group: "Warehouse", permissionScope: "warehouse" },
  // «Поступление (акты, накладные)» (ERP card 015): the first document of the books.
  { module: "warehouse", href: "/warehouse/eqaime", icon: FileInput, tKey: "warehouseEqaime", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/receipts", icon: PackagePlus, tKey: "warehouseReceipts", group: "Warehouse", permissionScope: "warehouse" },
  // «Реализация (акты, накладные)» (ERP card 016): goods leaving for a customer, made from a CRM invoice or by itself.
  { module: "warehouse", href: "/warehouse/sales", icon: PackageMinus, tKey: "warehouseSales", group: "Warehouse", permissionScope: "warehouse" },
  // «Возврат товаров от покупателя», «Возврат товаров поставщику», «Корректировка поступления» (ERP card 040): one page for the three.
  { module: "warehouse", href: "/warehouse/returns", icon: Undo2, tKey: "warehouseReturns", group: "Warehouse", permissionScope: "warehouse" },
  // «Отчёт производства за смену» (ERP card 047a): the warehouse's side of «Производство», in the menu of a company that has both.
  { module: "warehouse", alsoModule: "manufacturing", href: "/warehouse/production", icon: Factory, tKey: "warehouseProduction", group: "Warehouse", permissionScope: "warehouse" },
  // «Что скоро закончится?» (ERP card 047c): what to order today, and the request to «Закупки».
  { module: "warehouse", href: "/warehouse/supply", icon: ShoppingBasket, tKey: "warehouseSupply", searchKeys: ["warehouseSupplyFormer"], group: "Warehouse", permissionScope: "warehouse" },
  // «Кому отложено?» (ERP card 047f): goods promised to customers.
  { module: "warehouse", href: "/warehouse/reserved", icon: PackageCheck, tKey: "warehouseReserved", searchKeys: ["warehouseReservedFormer"], group: "Warehouse", permissionScope: "warehouse" },
  // «Цены» (ERP card 047g): retail, wholesale, and what to do when a purchase is dearer.
  { module: "warehouse", href: "/warehouse/prices", icon: Tags, tKey: "warehousePrices", group: "Warehouse", permissionScope: "warehouse" },
  // «Этикетки» with barcodes (ERP card 047e): from a receipt or by name.
  { module: "warehouse", href: "/warehouse/labels", icon: ScanBarcode, tKey: "warehouseLabels", group: "Warehouse", permissionScope: "warehouse" },
  // «Требование-накладная», the documents of «Инвентаризация», «Перемещение» and «Ввод остатков» of goods (ERP cards 017, 018).
  { module: "warehouse", href: "/warehouse/requisitions", icon: ClipboardMinus, tKey: "warehouseRequisitions", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/transfers", icon: ArrowRightLeft, tKey: "warehouseTransfers", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/stocktakings", icon: ClipboardList, tKey: "warehouseStocktakings", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/surpluses", icon: PackageOpen, tKey: "warehouseSurpluses", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/write-offs", icon: PackageX, tKey: "warehouseWriteoffs", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/opening-stock", icon: ArchiveRestore, tKey: "warehouseOpeningStock", group: "Warehouse", permissionScope: "warehouse" },
  // «Склад → Отчеты» (ERP card 019): what is there on a day, how it moved, what went below zero.
  { module: "warehouse", href: "/warehouse/reports/stock", icon: PackageSearch, tKey: "warehouseStockReport", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/reports/turnover", icon: TableProperties, tKey: "warehouseTurnoverReport", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/reports/movement", icon: BarChart3, tKey: "warehouseMovementReport", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/reports/negative", icon: AlertTriangle, tKey: "warehouseNegativeReport", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/reports/check", icon: ListChecks, tKey: "warehouseCheckReport", group: "Warehouse", permissionScope: "warehouse" },
  { module: "warehouse", href: "/warehouse/nomenclature", icon: Package, tKey: "warehouseNomenclature", group: "Warehouse", permissionScope: "warehouse" },
  // The directories of «Номенклатура» and the file loading open from its page.
  { module: "warehouse", href: "/warehouse/nomenclature-groups", icon: Tags, tKey: "warehouseNomenclatureGroups", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse/nomenclature" },
  { module: "warehouse", href: "/warehouse/units", icon: Ruler, tKey: "warehouseUnits", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse/nomenclature" },
  { module: "warehouse", href: "/warehouse/file-load", icon: FileUp, tKey: "warehouseFileLoad", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse/nomenclature" },
  { module: "warehouse", href: "/warehouse/warehouses", icon: Boxes, tKey: "warehouseWarehouses", group: "Warehouse", permissionScope: "warehouse" },
  // «Контрагенты» are the CRM's companies: their page asks the companies' right as well (ERP card 013).
  { module: "warehouse", href: "/warehouse/counterparties", icon: Handshake, tKey: "warehouseCounterparties", group: "Warehouse", permissionScope: "warehouse" },
  // The two lists of items and the form «Проведение документов» open from the panel and from «Настройки» of the books.
  { module: "warehouse", href: "/warehouse/other-income-expenses", icon: Coins, tKey: "warehouseOtherIncomeExpenses", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse" },
  { module: "warehouse", href: "/warehouse/cost-items", icon: ListOrdered, tKey: "warehouseCostItems", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse" },
  { module: "warehouse", href: "/warehouse/posting", icon: SlidersHorizontal, tKey: "warehousePosting", group: "Warehouse", permissionScope: "warehouse", partOf: "/warehouse" },
  // ── Cash desk ────────────────────────────────────────────────────────────
  // «Kassa» (docs/module-plans/trial-and-pos.md): selling at the till, and the shift with its
  // receipts. Off unless a tenant is given it; given to a person like Təchizat.
  { module: "pos", href: "/pos", icon: ScanBarcode, tKey: "posTill", group: "POS", permissionScope: "pos" },
  { module: "pos", href: "/pos/shift", icon: Receipt, tKey: "posShift", group: "POS", permissionScope: "pos" },
  { module: "accounting", href: "/accounting", icon: NotebookText, tKey: "accountingPanel", group: "Accounting", permissionScope: "accounting" },
  // «Наличие e-qaimə» (ERP card 019): the accountant's list of documents without a number.
  { module: "accounting", href: "/accounting/eqaime", icon: FileWarning, tKey: "accountingEqaime", group: "Accounting", permissionScope: "accounting" },
  // ERP card 024: whom we owe and by which contract; the documents that found no account open from the panel.
  { module: "accounting", href: "/accounting/contracts", icon: FileSignature, tKey: "accountingContracts", group: "Accounting", permissionScope: "accounting" },
  // ERP card 036: debts that close one another, the act both sides sign, the package for the tax portal; opened from the two pages above.
  { module: "accounting", href: "/accounting/adjustments", icon: ArrowLeftRight, tKey: "accountingAdjustments", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/contracts" },
  { module: "accounting", href: "/accounting/reconciliations", icon: FileCheck2, tKey: "accountingReconciliations", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/contracts" },
  { module: "accounting", href: "/accounting/eqaime/package", icon: Download, tKey: "accountingEqaimePackage", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/eqaime" },
  // ERP cards 031–033: how much money there is and what came and went, in the bank and in the cash desk.
  { module: "accounting", href: "/accounting/bank", icon: Landmark, tKey: "accountingBank", group: "Accounting", permissionScope: "accounting" },
  { module: "accounting", href: "/accounting/cash", icon: Wallet, tKey: "accountingCash", group: "Accounting", permissionScope: "accounting" },
  // ERP card 039: how much VAT a month owes, and «Взаимозачет НДС» of it.
  { module: "accounting", href: "/accounting/vat", icon: Percent, tKey: "accountingVat", group: "Accounting", permissionScope: "accounting" },
  // ERP card 047d: the months of pay «Кадры» have written into the books.
  { module: "accounting", href: "/accounting/wages", icon: Banknote, tKey: "accountingWages", group: "Accounting", permissionScope: "accounting" },
  // ERP card 047h: what the company works with, and how it wears out.
  { module: "accounting", href: "/accounting/assets", icon: Hammer, tKey: "accountingAssets", searchKeys: ["accountingAssetsFormer"], group: "Accounting", permissionScope: "accounting" },
  // ERP card 047k: duty and carriage in the cost of goods.
  { module: "accounting", href: "/accounting/landed", icon: Container, tKey: "accountingLanded", group: "Accounting", permissionScope: "accounting" },
  // ERP card 047j: money and debts in another currency.
  { module: "accounting", href: "/accounting/currency", icon: BadgeDollarSign, tKey: "accountingCurrency", group: "Accounting", permissionScope: "accounting" },
  // ERP card 047i: money given to employees, and what they did with it.
  { module: "accounting", href: "/accounting/accountable", icon: HandCoins, tKey: "accountingAccountable", group: "Accounting", permissionScope: "accounting" },
  // ERP card 047l: what a month and its year earned, and the profit tax.
  { module: "accounting", href: "/accounting/profit", icon: TrendingUp, tKey: "accountingProfit", group: "Accounting", permissionScope: "accounting" },
  // ERP card 044: «Закрытие месяца».
  { module: "accounting", href: "/accounting/month", icon: CalendarCheck, tKey: "accountingMonth", group: "Accounting", permissionScope: "accounting" },
  { module: "accounting", href: "/accounting/month/compare", icon: Scale, tKey: "accountingMonthCompare", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/month" },
  { module: "accounting", href: "/accounting/month/open", icon: LockOpen, tKey: "accountingMonthOpen", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/month" },
  { module: "accounting", href: "/accounting/month/money", icon: Landmark, tKey: "accountingMonthMoney", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/month" },
  // ERP card 047b: what each product of the workshop came to; opened from «Закрытие месяца» and «Из цеха на склад».
  { module: "accounting", href: "/accounting/month/output", icon: Hammer, tKey: "accountingMonthOutput", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/month" },
  // ERP card 034a: the bank's file; opened from «Bank».
  { module: "accounting", href: "/accounting/bank/statement", icon: Upload, tKey: "accountingStatement", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/bank" },
  // ERP card 035: the invoices of the money that came ahead; opened from «Bank».
  { module: "accounting", href: "/accounting/advance-invoices", icon: Receipt, tKey: "accountingAdvanceInvoices", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/bank" },
  { module: "accounting", href: "/accounting/not-reflected", icon: AlertTriangle, tKey: "accountingNotReflected", group: "Accounting", permissionScope: "accounting", partOf: "/accounting" },
  // ERP card 025: from which month the goods have a cost; opened from the panel's rule «Себестоимость».
  { module: "accounting", href: "/accounting/cost", icon: PieChart, tKey: "accountingCost", group: "Accounting", permissionScope: "accounting", partOf: "/accounting" },
  // ERP card 027: entries made by hand and documents taken back.
  { module: "accounting", href: "/accounting/operations", icon: PenLine, tKey: "accountingOperations", group: "Accounting", permissionScope: "accounting" },
  // ERP card 026: what a posted document wrote to the accounts; opened from the document itself.
  { module: "accounting", href: "/accounting/entries", icon: NotebookText, tKey: "accountingEntries", group: "Accounting", permissionScope: "accounting", partOf: "/accounting" },
  // ERP card 028: the standard reports of the accountant; each is found by its own name and opens from «Отчёты».
  { module: "accounting", href: "/accounting/reports", icon: BarChart3, tKey: "accountingReports", group: "Accounting", permissionScope: "accounting" },
  { module: "accounting", href: "/accounting/reports/balance", icon: PieChart, tKey: "accountingBalanceSheet", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/account", icon: TableProperties, tKey: "accountingAccountSheet", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/card", icon: ClipboardList, tKey: "accountingAccountCard", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/analysis", icon: ArrowRightLeft, tKey: "accountingAccountAnalysis", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/subkonto", icon: UsersRound, tKey: "accountingSubkonto", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/journal", icon: NotebookText, tKey: "accountingJournal", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  // ERP card 037: who owes whom, where the money went, the invoices nobody paid; the cash book of the cash desk.
  { module: "accounting", href: "/accounting/reports/debts", icon: UsersRound, tKey: "accountingDebts", searchKeys: ["accountingDebtsFormer"], group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/money", icon: Landmark, tKey: "accountingMoneyFlow", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/unpaid", icon: Receipt, tKey: "accountingUnpaid", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/reports/books", icon: ClipboardCheck, tKey: "accountingBooksCheck", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  // ERP card 048: is everything in order in the books of a month.
  { module: "accounting", href: "/accounting/reports/express", icon: ListChecks, tKey: "accountingExpressCheck", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  // ERP card 047o: the balance sheet and the profit report in the official form.
  { module: "accounting", href: "/accounting/reports/forms", icon: Scale, tKey: "accountingForms", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/reports" },
  { module: "accounting", href: "/accounting/cash/book", icon: BookOpen, tKey: "accountingCashBook", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/cash" },
  { module: "accounting", href: "/accounting/settings", icon: SlidersHorizontal, tKey: "accountingSettings", group: "Accounting", permissionScope: "accounting" },
  { module: "accounting", href: "/accounting/settings/ban", icon: Lock, tKey: "accountingChangeBan", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/organizations", icon: Building2, tKey: "accountingOrganizations", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/functionality", icon: ToggleRight, tKey: "accountingFunctionality", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/parameters", icon: ListChecks, tKey: "accountingParameters", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/policy", icon: BookOpen, tKey: "accountingPolicy", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/taxes", icon: Percent, tKey: "accountingTaxes", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/chart", icon: ClipboardList, tKey: "accountingChart", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  // ERP card 023: which account takes what, and who does what.
  { module: "accounting", href: "/accounting/settings/accounts", icon: Waypoints, tKey: "accountingAccountRules", searchKeys: ["accountingAccountRulesFormer"], group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/access", icon: UsersRound, tKey: "accountingAccess", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "accounting", href: "/accounting/settings/parameters/chart", icon: SlidersHorizontal, tKey: "accountingChartSetup", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  // «Помощник ввода остатков» (ERP card 042): what an organization had and owed on the evening before its books begin.
  { module: "accounting", href: "/accounting/settings/opening", icon: Scale, tKey: "accountingOpening", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  // «Параметры учёта → НДС → Способ расчёта НДС» (ERP card 014).
  { module: "accounting", href: "/accounting/settings/parameters/vat", icon: Percent, tKey: "accountingVatCalculation", group: "Accounting", permissionScope: "accounting", partOf: "/accounting/settings" },
  { module: "analytics", href: "/reports", icon: BarChart3, tKey: "reports", searchKeys: ["reportsFormer"], group: "Analytics" },
  { module: "analytics", href: "/reports/sales", icon: BarChart3, tKey: "reportsSales", group: "Analytics", partOf: "/reports" },
  // The figures are the books' own, so the page goes with «Mühasibat» and its rights; it stands where one looks at results.
  { module: "accounting", href: "/reports/products", icon: PackageSearch, tKey: "productProfit", group: "Analytics", permissionScope: "accounting" },
  { module: "analytics", href: "/reports/builder", icon: FileSpreadsheet, tKey: "reportBuilder", group: "Analytics" },
  { module: "analytics", href: "/ai/actions", icon: Inbox, tKey: "aiActions", group: "Analytics", addon: "ai" },
  { module: "analytics", href: "/ai-command-center", icon: Brain, tKey: "aiCenter", group: "Analytics", addon: "ai" },
  // Voice console — NOT in the menu. The orb is mounted in the dashboard layout
  // and is present on every page, so a separate entry pointed at a page that
  // does the same thing in one place only. The owner put it plainly: the menu
  // item is redundant when the icon is everywhere. The page still exists and is
  // still gated; nothing links to it.
  // KPI Arena — cross-department gamified leaderboard ("Crypto Bubbles" style).
  // Gated on `analytics` (a base-plan module) for sidebar visibility; the page
  // itself shows only the groups the viewer may see (RBAC + per-group module
  // gate via /api/v1/leaderboard/groups), so a non-manager sees just their dept.
  { module: "analytics", href: "/leaderboard", icon: Award, tKey: "kpiArena", group: "Analytics" },
  // Projects lives in CRM group (next to Tasks/Deals/Contacts) because
  // 90% of usage is around customer projects — sales/onboarding/delivery.
  // Phase 2 (Task→Project rollup) ties these together so the navigation
  // adjacency reflects the data adjacency.
  { module: "crm", href: "/projects", icon: FolderKanban, tKey: "projects", group: "CRM" },
  // Route & Field: this list is the module's only menu (owner, 2026-11-01 —
  // the tabs above each page and «All MTM tools» repeated it). Ordered as the
  // working day goes; the sidebar draws a thin line where mtmSection changes.
  { module: "mtm", tenantCapability: "route-field", href: "/mtm", icon: MapPin, tKey: "mtmDashboard", group: "Route & Field", mtmSection: "daily" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/routes", icon: Route, tKey: "mtmRoutes", group: "Route & Field", mtmSection: "daily" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/calendar", icon: CalendarDays, tKey: "mtmCalendar", group: "Route & Field", mtmSection: "daily" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/map", icon: MapPin, tKey: "mtmMap", group: "Route & Field", mtmSection: "daily" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/visits", icon: CheckSquare, tKey: "mtmVisits", group: "Route & Field", mtmSection: "daily" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/tasks", icon: ClipboardList, tKey: "mtmTasks", group: "Route & Field", mtmSection: "daily", fieldSection: "tasks" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/planograms", icon: PlanogramIcon, tKey: "mtmPlanograms", group: "Route & Field", mtmSection: "daily", orgSetting: "planogramsEnabled" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/merchandising", icon: MerchIcon, tKey: "mtmMerch", group: "Route & Field", mtmSection: "daily", orgSetting: "merchandisingEnabled" },
  { module: "mtm", href: "/mtm/promotions", icon: FileBadge, tKey: "mtmPromotions", group: "Route & Field", mtmSection: "daily", orgSetting: "pharmacyPromotionsEnabled" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/customers", icon: Building2, tKey: "mtmCustomers", group: "Route & Field", mtmSection: "reference" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/contacts", icon: Users, tKey: "mtmContacts", group: "Route & Field", mtmSection: "reference", orgSetting: "fieldContactsEnabled" },
  // «Sorğular» (owner 2026-12-28): everything agents send for a decision, in one list with search.
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/requests", icon: Inbox, tKey: "mtmRequests", group: "Route & Field", mtmSection: "reference" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/agents", icon: UserCog, tKey: "mtmAgents", group: "Route & Field", mtmSection: "reference" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/products", icon: PackageOpen, tKey: "mtmProducts", group: "Route & Field", mtmSection: "reference", fieldSection: "products" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/alerts", icon: AlertTriangle, tKey: "mtmAlerts", group: "Route & Field", mtmSection: "control", fieldSection: "alerts" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/photos", icon: Camera, tKey: "mtmPhotos", group: "Route & Field", mtmSection: "control", fieldSection: "photos" },
  { module: "mtm", href: "/mtm/operations", icon: Radio, tKey: "mtmOperations", group: "Route & Field", mtmSection: "control", fieldSection: "operations" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/analytics", icon: BarChart3, tKey: "mtmAnalytics", group: "Route & Field", mtmSection: "results", fieldSection: "analytics" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/reports", icon: FileBarChart, tKey: "mtmReports", group: "Route & Field", mtmSection: "results" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/leaderboard", icon: Trophy, tKey: "mtmLeaderboard", group: "Route & Field", mtmSection: "results", fieldSection: "leaderboard" },
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/activity", icon: Activity, tKey: "mtmActivity", group: "Route & Field", mtmSection: "results", fieldSection: "activity" },
  // Who works in the module and as what: the employee card behind each login.
  // Admin-only like the endpoints it calls — linking a card to a login is how a
  // person is given (or takes) a field scope.
  { module: "mtm", tenantCapability: "route-field", href: "/mtm/access", icon: KeyRound, tKey: "mtmAccess", group: "Route & Field", mtmSection: "administration", allowedRoles: ADMIN_ROLES },
  { module: "mtm", href: "/mtm/settings", icon: Settings, tKey: "mtmSettings", group: "Route & Field", mtmSection: "administration" },
  // Personnel: work-time attendance for HR, its own sidebar section and its
  // own sellable capability — no Route & Field needed (owner, 2026-10-14). The
  // former pages live as tabs of these four destinations.
  { tenantCapability: "personnel", href: "/mtm/attendance", icon: Clock, tKey: "personnelToday", group: "Personnel", orgSetting: "attendanceEnabled" },
  { tenantCapability: "personnel", href: "/mtm/attendance/timesheet", icon: FileSpreadsheet, tKey: "personnelTimesheet", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Leave: requests, the team's calendar, balances and orders (owner, 2026-12-13).
  { tenantCapability: "personnel", href: "/mtm/attendance/leave", icon: Palmtree, tKey: "personnelLeave", group: "Personnel", orgSetting: "attendanceEnabled" },
  { tenantCapability: "personnel", href: "/mtm/attendance/people", icon: Users, tKey: "personnelPeople", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Positions, the staff list, salaries and job descriptions (owner, 2026-12-23, docs/module-plans/hr-pay-and-orders.md, step 1).
  { tenantCapability: "personnel", href: "/mtm/attendance/positions", icon: BriefcaseBusiness, tKey: "personnelPositions", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Whom the company looks for and who has applied (owner, 2026-12-28, docs/mockups/personnel-hiring).
  { tenantCapability: "personnel", href: "/mtm/attendance/hiring", icon: UserRoundSearch, tKey: "personnelHiring", group: "Personnel", orgSetting: "attendanceEnabled", alsoSetting: "attendanceHiringEnabled" },
  // A month of pay: questions, the figures, the bank's list, payslips (owner, 2026-12-25, step 3 of the same plan).
  { tenantCapability: "personnel", href: "/mtm/attendance/payroll", icon: Banknote, tKey: "personnelPayroll", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Documents sent to employees for signature and the files HR keeps for them (owner, 2026-12-20).
  { tenantCapability: "personnel", href: "/mtm/attendance/documents", icon: FileSignature, tKey: "personnelDocuments", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Laptops, phones, keys: what the company gave to whom (owner, 2026-12-24, step 4 of docs/module-plans/hr-pay-and-orders.md).
  { tenantCapability: "personnel", href: "/mtm/attendance/property", icon: Laptop, tKey: "personnelProperty", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Announcements to employees and the coming birthdays (owner, 2026-12-21, step 6 of the kabinet mock).
  { tenantCapability: "personnel", href: "/mtm/attendance/announcements", icon: Megaphone, tKey: "personnelAnnouncements", group: "Personnel", orgSetting: "attendanceEnabled" },
  // Explanations for being late or absent, all in one place (owner, 2026-11-20).
  { tenantCapability: "personnel", href: "/mtm/attendance/explanations", icon: MessageSquareText, tKey: "personnelExplanations", group: "Personnel", orgSetting: "attendanceEnabled" },
  // The company's people in figures (owner, 2026-12-27, docs/mockups/people-analytics).
  { tenantCapability: "personnel", href: "/mtm/attendance/analytics", icon: PieChart, tKey: "personnelAnalytics", group: "Personnel", orgSetting: "attendanceEnabled" },
  { tenantCapability: "personnel", href: "/mtm/attendance/reports", icon: BarChart3, tKey: "personnelReports", group: "Personnel", orgSetting: "attendanceEnabled" },
  // The company's name, VÖEN, director, signature and stamp for its papers (owner, 2026-12-25, docs/mockups/staffdrive-inside).
  { tenantCapability: "personnel", href: "/mtm/attendance/company", icon: Building2, tKey: "personnelCompany", group: "Personnel", orgSetting: "attendanceEnabled" },
  { tenantCapability: "personnel", href: "/mtm/attendance/settings", icon: Settings, tKey: "personnelSettings", group: "Personnel", orgSetting: "attendanceEnabled", orgSettingAdminBypass: true },
  // Workforce is a first-class capability, not a Route & Field child. It has
  // no `module` on purpose: a tenant can run timekeeping with no routes.
  { href: "/workforce", icon: Clock, tKey: "workforceToday", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  { href: "/workforce/timesheet", icon: CalendarDays, tKey: "workforceTimesheet", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  { href: "/workforce/reports", icon: FileBarChart, tKey: "workforceReports", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  { href: "/workforce/reports/site-transitions", icon: Route, tKey: "workforceSiteTransitions", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  { href: "/workforce/evidence", icon: Shield, tKey: "workforceEvidence", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  { href: "/workforce/requests", icon: ClipboardList, tKey: "workforceRequests", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce" },
  // Grant-aware authorization remains server-side. This narrow page contains
  // only the SCHEDULE_READ/WRITE-gated calendar surface. Deliberately omit the
  // legacy CRM permissionScope: an independent Workforce SCHEDULER grant may
  // belong to any active tenant user, including support/ticketing CRM roles.
  { href: "/workforce/calendar", icon: CalendarDays, tKey: "workforceCalendar", group: "HRM", capability: "workforce-hrm" },
  { href: "/workforce/exceptions", icon: AlertTriangle, tKey: "workforceExceptions", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce", allowedRoles: ["admin", "superadmin"] },
  { href: "/workforce/configuration", icon: Settings, tKey: "workforceConfiguration", group: "HRM", capability: "workforce-hrm", permissionScope: "workforce", allowedRoles: ["admin", "superadmin"] },
  // Phase 7 — R2 Health Cloud
  { module: "health", href: "/health", icon: HeartPulse, tKey: "healthPatients", group: "Health Cloud" },
  { module: "health", href: "/health/encounters", icon: ClipboardPlus, tKey: "healthEncounters", group: "Health Cloud" },
  { module: "health", href: "/health/care-plans", icon: FileCheck, tKey: "healthCarePlans", group: "Health Cloud" },
  { module: "health", href: "/health/providers", icon: Users, tKey: "healthProviders", group: "Health Cloud" },
  // Phase 7 — R7 Insurance Cloud
  { module: "insurance", href: "/insurance", icon: Umbrella, tKey: "insurancePolicyholders", group: "Insurance Cloud" },
  { module: "insurance", href: "/insurance/policies", icon: FileText, tKey: "insurancePolicies", group: "Insurance Cloud" },
  { module: "insurance", href: "/insurance/claims", icon: Shield, tKey: "insuranceClaims", group: "Insurance Cloud" },
  { module: "insurance", href: "/insurance/beneficiaries", icon: Users, tKey: "insuranceBeneficiaries", group: "Insurance Cloud" },
  // Phase 7 — R8 Public Sector Cloud
  { module: "public-sector", href: "/public-sector", icon: Landmark, tKey: "publicSectorCitizens", group: "Public Sector" },
  { module: "public-sector", href: "/public-sector/cases", icon: ClipboardList, tKey: "publicSectorCases", group: "Public Sector" },
  { module: "public-sector", href: "/public-sector/licenses", icon: FileBadge, tKey: "publicSectorLicenses", group: "Public Sector" },
  { module: "public-sector", href: "/public-sector/grants", icon: DollarSign, tKey: "publicSectorGrants", group: "Public Sector" },
  // Phase 7 — R11 Media Cloud
  { module: "media", href: "/media", icon: Tv2, tKey: "mediaSubscribers", group: "Media Cloud" },
  { module: "media", href: "/media/content", icon: FileText, tKey: "mediaContent", group: "Media Cloud" },
  { module: "media", href: "/media/ad-campaigns", icon: Radio, tKey: "mediaAdCampaigns", group: "Media Cloud" },
  // Phase 7 — R6 Energy & Utilities Cloud
  { module: "energy", href: "/energy", icon: Flame, tKey: "energyCustomers", group: "Energy & Utilities" },
  { module: "energy", href: "/energy/metering", icon: Gauge, tKey: "energyMetering", group: "Energy & Utilities" },
  { module: "energy", href: "/energy/outages", icon: Zap, tKey: "energyOutages", group: "Energy & Utilities" },
  { module: "energy", href: "/energy/service-calls", icon: Wrench, tKey: "energyServiceCalls", group: "Energy & Utilities" },
  // ── Module-scoped settings ────────────────────────────────────────────────
  // These pages live under /settings/* but their HOME is a specific module, so
  // they're gated by that module and shown at the BOTTOM of its sidebar group
  // (array order) — NOT in the generic Parametrlər catch-all. Same pattern as
  // intake-forms / approval-rules above. The /settings landing no longer
  // duplicates these as tiles.
  // CRM — pipelines/quotas/territories moved to the Sales group (see top of array).
  { module: "boards", href: "/settings/task-templates", icon: FileText, tKey: "taskTemplates", group: "Boards" },
  // NB: custom-fields + currencies deliberately NOT moved — LEGACY_MODULE_MAP
  // (modules.ts:67) classifies both as `settings` (org-level, cross-cutting:
  // currencies drive deal/invoice amounts, custom-fields span every entity), so
  // they stay in Parametrlər. Moving them would 403 the page for a tenant that
  // has crm/finance but not the settings module.
  // Finance: the invoice, its letter and what «Finance» tells of are one page since 2026-12-28 (docs/mockups/finance-settings).
  // The two old addresses only lead there; the search still finds the page by their names.
  { module: "finance", href: "/finance/settings", icon: SlidersHorizontal, tKey: "financeSettingsNav", searchKeys: ["invoiceSettingsNav", "financeNotificationsNav"], group: "Finance", permissionScope: "finance" },
  { module: "finance", href: "/settings/invoice-settings", icon: FileSpreadsheet, tKey: "invoiceSettingsNav", group: "Finance", permissionScope: "finance", menuHidden: true },
  { module: "finance", href: "/settings/finance-notifications", icon: Bell, tKey: "financeNotificationsNav", group: "Finance", permissionScope: "finance", menuHidden: true },
  // Support settings live inside the Support group next to /tickets above.
  // Communication
  { module: "omnichannel", href: "/settings/web-chat", icon: MessageCircle, tKey: "webChatNav", searchKeys: ["webChatNavFormer"], group: "Communication" },
  // Per-group AI agent — last section of the Communication group (omnichannel's own
  // agent + per-channel AI/agent matrix; kept separate from the support/sales agents).
  { module: "omnichannel", href: "/inbox/ai-agent", icon: Sparkles, tKey: "aiAgentNav", searchKeys: ["aiAgentNavFormer"], group: "Communication", addon: "ai" },
  // Comments under the company's posts and reels (owner 2026-11-22): people write the reel's word
  // under the reel, not in Direct. Grouped by post, answered here (lib/inbox/comments-board).
  { module: "omnichannel", href: "/inbox/comments", icon: MessageCircle, tKey: "inboxCommentsNav", group: "Communication" },
  // Its training (owner 2026-11-15) is part of the one «AI agent» page since 2026-12-07 (owner:
  // «зачем это если есть обучение»); the old address forwards there.
  { module: "omnichannel", href: "/inbox/ai-training", icon: GraduationCap, tKey: "aiTrainingNav", group: "Communication", addon: "ai", partOf: "/inbox/ai-agent" },

  // ── Org-level / cross-cutting settings ────────────────────────────────────
  // These nine used to exist ONLY as cards on the /settings hub. That made the
  // hub a mandatory second stop — the owner's words: "не нужно чтоб были в
  // bütün parametrlər". They are listed here first, in the hub's original card
  // order, so the org-level pages read as a block before the module setup ones.
  //
  // Every item here names the ROLE it is for, because the `settings` module
  // only says the tenant has organization settings — and every tenant does. A
  // manager's matrix row is `settings: []`: until 2026-10-02 they were shown the
  // whole block anyway, opened /settings/users and saw Edit / Reset password /
  // Delete on their colleagues (each of which then answered 403). The scope on
  // an item is the one its page's API asks for, so the menu offers a page
  // exactly when the server would serve it:
  //   - `settings`  — organization configuration (admins; viewer reads it all);
  //   - `audit`     — the audit journal, which managers do read;
  //   - ADMIN_ROLES — pages whose every request is admin-only (the proxy
  //     already bounces roles/security/billing, the APIs behind API keys and
  //     the telephony provider check `isAdmin` / `voip:admin`);
  //   - nothing     — /settings/notifications is the person's OWN preferences.
  // The dashboard layout refuses the same pages by URL (isNavPathRoleBlocked).
  { module: "settings", href: "/settings/organization", icon: Building2, tKey: "organizationSettings", group: "Settings", permissionScope: "settings" },
  // «Помощник настройки» (src/lib/setup-helper.ts): its steps write the company's settings, so it is the
  // administrators' — the page says so to anyone else who opens its address.
  { module: "settings", href: "/settings/setup-helper", icon: SlidersHorizontal, tKey: "setupHelper", group: "Settings", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/settings/billing", icon: CreditCard, tKey: "billingSettings", group: "Settings", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/settings/roles", icon: UserCog, tKey: "rolesSettings", group: "Settings", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/settings/security", icon: Lock, tKey: "securitySettings", group: "Settings", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/settings/audit-log", icon: FileText, tKey: "auditLogSettings", group: "Settings", permissionScope: "audit", orgWide: true },
  { module: "settings", href: "/settings/custom-fields", icon: Sparkles, tKey: "customFieldsSettings", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/notifications", icon: BellRing, tKey: "notificationSettings", group: "Settings" },
  { module: "settings", href: "/settings/custom-domains", icon: Globe2, tKey: "customDomainsSettings", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/dashboard", icon: LayoutDashboard, tKey: "dashboardSettings", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/workflows", icon: Zap, tKey: "workflows", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/workflows/templates", icon: Sparkles, tKey: "workflowTemplates", group: "Settings", permissionScope: "settings" },
  // Not `users`: that scope is the team roster a manager reads to hand work to
  // a colleague. This page is account administration, and all of it writes
  // through `settings`.
  { module: "settings", href: "/settings/users", icon: Users, tKey: "users", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/smtp-settings", icon: Server, tKey: "smtp", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/integrations", icon: Plug, tKey: "integrations", group: "Settings", permissionScope: "settings" },
  // The organization's own Telegram bot for its employees (task 8).
  // Channels serve every module — the inbox, MTM notifications, sales, support — so they live in Settings for every
  // tenant, not inside Omni-channel (owner, 2026-10-26: «каналы могут использоваться в разных модулях»). The
  // employees' Telegram bot is a card in the same catalog (/settings/channels/telegram-staff); its own menu entry went.
  { module: "settings", href: "/settings/channels", icon: Radio, tKey: "channelsNav", group: "Settings", allowedRoles: ADMIN_ROLES },
  // Telephony provider setup. Lives under Settings (not Support) because that is
  // where owners look for it — the page configures a provider connection, not a
  // support workflow. Still addon-gated: the VoIP add-on covers this page plus
  // the call log and call insights.
  { module: "settings", href: "/settings/voip", icon: Phone, tKey: "voip", group: "Settings", addon: "voip", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/marketplace", icon: Package, tKey: "marketplace", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/api-keys", icon: Key, tKey: "apiKeys", group: "Settings", allowedRoles: ADMIN_ROLES },
  // The company's own Claude / ChatGPT reading the CRM (src/lib/mcp): opened per client in the tenant's card.
  { module: "settings", feature: "mcp_connect", href: "/settings/mcp-connect", icon: Plug, tKey: "mcpConnect", group: "Settings", allowedRoles: ADMIN_ROLES },
  { module: "settings", href: "/settings/field-permissions", icon: Shield, tKey: "fieldPermissions", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/leaderboard", icon: Gauge, tKey: "kpiArenaConfig", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/call-tasks", icon: ClipboardList, tKey: "callTaskSettings", group: "Settings", permissionScope: "settings" },
  { module: "settings", href: "/settings/ai-automation", icon: Bot, tKey: "aiAutomation", group: "Settings", addon: "ai", permissionScope: "settings" },
  // The client's own AI keys: opened per client in the tenant's card (owner, 2027-01-02). What AI cost is LeadDrive's own page, /admin/tenants/[id]/ai-spend.
  { module: "settings", feature: "ai_own_keys", href: "/settings/ai-keys", icon: Key, tKey: "aiKeys", group: "Settings", permissionScope: "settings" },
]

/**
 * Premium mono nav palette (2026-06-07 — replaced the per-group "rainbow" where
 * every section had its own saturated colour, which read as un-premium). One
 * restrained accent: group labels stay uniform-muted; the active nav item is a
 * white "capsule" (white icon + text + a slightly stronger bg) marked by a
 * single brand-orange (#FF4D00) left bar — the only colour left in the menu.
 * Named constants (not per-group maps) = single source of truth, consumed by the
 * sidebar + command palette.
 */
export const NAV_GROUP_LABEL = "text-white/60"        // group header text — uniform, muted but clearly legible
export const NAV_ACTIVE_ICON = "text-white"           // active item icon — white (the accent is the bar only)
export const NAV_ACTIVE_BAR = "before:bg-[#FF4D00]"   // active item left accent bar — the single brand accent

/**
 * Stable group order = order of first appearance in `navItems`. The launcher
 * and sidebar both iterate groups in this order so the two views stay aligned.
 */
export const NAV_GROUP_ORDER: string[] = [...new Set(navItems.map((i) => i.group))]

/**
 * Richer, more varied palette used ONLY by the App Launcher / Quick Access tiles
 * (the sidebar keeps its restrained dark-navy accents). Each group gets a
 * distinct hue so the grid is colourful and scannable instead of all-orange.
 * `chip` = soft tinted icon-chip background, `icon` = vivid glyph colour, `dot`
 * = solid accent for section headers. Literal class strings so Tailwind detects
 * them. Works in light, dark, and wallpaper themes (tint + vivid glyph read on
 * any background).
 */
export const GROUP_LAUNCHER_STYLE: Record<string, { chip: string; icon: string; dot: string }> = {
  CRM:                    { chip: "bg-orange-500/15",  icon: "text-orange-500",  dot: "bg-orange-500" },
  Boards:                 { chip: "bg-orange-500/15",  icon: "text-orange-600",  dot: "bg-orange-600" },
  Booking:                { chip: "bg-emerald-500/15", icon: "text-emerald-600", dot: "bg-emerald-500" },
  Sales:                  { chip: "bg-red-500/15",     icon: "text-red-500",     dot: "bg-red-500" },
  "Contracts Control":    { chip: "bg-blue-500/15",    icon: "text-blue-500",    dot: "bg-blue-500" },
  Marketing:              { chip: "bg-pink-500/15",    icon: "text-pink-500",    dot: "bg-pink-500" },
  "Loyalty Program":      { chip: "bg-lime-500/15",    icon: "text-lime-600",    dot: "bg-lime-500" },
  Communication:        { chip: "bg-violet-500/15",  icon: "text-violet-500",  dot: "bg-violet-500" },
  "Social Monitoring":  { chip: "bg-green-500/15",   icon: "text-green-600",   dot: "bg-green-500" },
  VoIP:                 { chip: "bg-cyan-500/15",    icon: "text-cyan-600",    dot: "bg-cyan-500" },
  Support:              { chip: "bg-emerald-500/15", icon: "text-emerald-500", dot: "bg-emerald-500" },
  Finance:              { chip: "bg-amber-500/15",   icon: "text-amber-600",   dot: "bg-amber-500" },
  Procurement:          { chip: "bg-orange-500/15",  icon: "text-orange-600",  dot: "bg-orange-500" },
  Manufacturing:        { chip: "bg-stone-500/15",   icon: "text-stone-600",   dot: "bg-stone-500" },
  Warehouse:            { chip: "bg-sky-500/15",     icon: "text-sky-600",     dot: "bg-sky-500" },
  Accounting:           { chip: "bg-green-500/15",   icon: "text-green-600",   dot: "bg-green-500" },
  POS:                  { chip: "bg-orange-500/15",  icon: "text-orange-600",  dot: "bg-orange-500" },
  "Signatures & Requests": { chip: "bg-indigo-500/15", icon: "text-indigo-500", dot: "bg-indigo-500" },
  Analytics:            { chip: "bg-purple-500/15",  icon: "text-purple-500",  dot: "bg-purple-500" },
  ERP:                  { chip: "bg-indigo-500/15",  icon: "text-indigo-500",  dot: "bg-indigo-500" },
  "Route & Field":      { chip: "bg-cyan-500/15",    icon: "text-cyan-500",    dot: "bg-cyan-500" },
  Personnel:            { chip: "bg-teal-500/15",    icon: "text-teal-600",    dot: "bg-teal-500" },
  HRM:                  { chip: "bg-sky-500/15",     icon: "text-sky-600",     dot: "bg-sky-500" },
  "Health Cloud":       { chip: "bg-rose-500/15",    icon: "text-rose-500",    dot: "bg-rose-500" },
  "Insurance Cloud":    { chip: "bg-sky-500/15",     icon: "text-sky-500",     dot: "bg-sky-500" },
  "Public Sector":      { chip: "bg-teal-500/15",    icon: "text-teal-500",    dot: "bg-teal-500" },
  "Media Cloud":        { chip: "bg-fuchsia-500/15", icon: "text-fuchsia-500", dot: "bg-fuchsia-500" },
  "Energy & Utilities": { chip: "bg-yellow-500/15",  icon: "text-yellow-600",  dot: "bg-yellow-500" },
  Settings:             { chip: "bg-slate-500/15",   icon: "text-slate-500",   dot: "bg-slate-500" },
}

const FALLBACK_LAUNCHER_STYLE = { chip: "bg-muted", icon: "text-muted-foreground", dot: "bg-muted-foreground" }

/** Launcher tile/chip colours for a group, with a neutral fallback. */
export function groupLauncherStyle(group: string) {
  return GROUP_LAUNCHER_STYLE[group] ?? FALLBACK_LAUNCHER_STYLE
}

/**
 * The nav items the given org may see, gated identically to the sidebar:
 * superadmin sees every module-backed item (subject to feature, add-on and
 * capability flags); every other role is additionally gated by `hasModule` on
 * the item's GROUP module.
 * `feature` (when present) must be explicitly enabled in `org.modules`;
 * `addon` (when present) must pass `hasModule` — the AI/VoIP add-ons are paid
 * cross-cutting flags layered ON TOP of the group module, so they gate on both
 * paths exactly like `feature` does.
 */
export function isNavItemEnabled(
  org: OrgNavContext,
  item: NavItem,
  options: { ignoreModuleGate?: boolean } = {},
): boolean {
  const featureEnabled = !item.feature || org.modules?.[item.feature] === true
  const addonEnabled = !item.addon || hasModule(org, item.addon)
  const capability = item.tenantCapability ?? item.capability
  const moduleEnabled = options.ignoreModuleGate || !item.module || Boolean(capability) || hasModule(org, item.module)
    || (!!item.homeFallback && hasModule(org, item.homeFallback.module))
  const capabilityEnabled = !capability || isTenantCapabilityEnabled(capability, {
    plan: org.plan,
    addons: org.addons,
    modules: org.modules,
  })
  return moduleEnabled && featureEnabled && addonEnabled && capabilityEnabled
}

/** Attendance stays hidden until opt-in is known; legacy menu behavior is retained. */
export function isNavItemOrgSettingEnabled(org: OrgNavContext, item: NavItem): boolean {
  if (item.fieldSection && org.hiddenFieldSections?.includes(item.fieldSection)) return false
  if (item.orgSettingAdminBypass && (org.role === "admin" || org.role === "superadmin")) return true
  return [item.orgSetting, item.alsoSetting].every((key) => !key || isNavOrgSettingOn(key, org.orgSettings?.[key]))
}

/** What the profile of «Склад» and «Бухгалтерия» says of reading a scope: null — it has no say, and the role decides. The notices ask the same as the menu. */
export const profileOpens = (who: { role: string; erpProfile?: string | null }, scope: string): boolean | null => profileAnswer(who, scope, "read")

/** Which sections of the role table a page shows, where its module holds several. The longest address wins. */
const PAGE_SECTIONS: Record<string, readonly string[]> = {
  "/companies": ["companies"], "/contacts": ["contacts"], "/cdp": ["contacts"], "/projects": ["projects"],
  "/leads": ["leads"], "/ai-scoring": ["leads"], "/deals": ["deals"], "/quotes": ["offers"], "/products": ["pricing", "offers", "deals"],
  "/campaigns": ["campaigns"], "/journeys": ["journeys"], "/segments": ["segments"], "/events": ["events"],
  "/tickets": ["tickets"], "/knowledge-base": ["kb"], "/support/voip": ["voip"], "/voip": ["voip"], "/inbox/voip": ["voip"],
  "/invoices": ["invoices"],
  "/reports": ["reports"], "/ai-command-center": ["ai"], "/ai/actions": ["ai"],
  // Everybody's own: the home page, what they were told, how they did.
  "/dashboard": [], "/notifications": [], "/leaderboard": [],
}
/** The rest by the module itself. */
const MODULE_SECTIONS: Record<string, readonly string[]> = {
  crm: ["companies", "contacts"], sales: ["deals", "leads", "offers"], contracts: ["contracts"],
  marketing: ["campaigns", "journeys", "segments", "events"], loyalty: ["loyalty"], omnichannel: ["inbox"], social: ["social"],
  voip: ["voip"], support: ["tickets", "kb"], analytics: ["reports"], boards: ["tasks"], mtm: ["mtm"],
  // Personnel opens by a grant given to a person, and even the grant needs the role to read `mtm`.
  personnel: ["mtm"],
  health: ["health"], insurance: ["insurance"], "public-sector": ["public-sector"], media: ["media"], energy: ["energy-utilities"],
}
/** The sections behind a menu entry, or null when no section closes it. */
export function menuSectionsOf(item: NavItem): readonly string[] | null {
  const path = navItemPathname(item.href)
  const named = Object.keys(PAGE_SECTIONS).filter((base) => path === base || path.startsWith(`${base}/`)).sort((x, y) => y.length - x.length)[0]
  const sections = named ? PAGE_SECTIONS[named] : MODULE_SECTIONS[item.tenantCapability ?? item.module ?? ""]
  return sections && sections.length > 0 ? sections : null
}

/**
 * Роль-гейт для поверхностей с более строгой границей, чем у модуля: модуль
 * отвечает «купил ли это тенант», это — «можно ли этому человеку сюда».
 * Superadmin проходит по wildcard внутри checkPermission, так что отдельная
 * ветка не нужна.
 */
export function isNavItemRoleAllowed(org: OrgNavContext, item: NavItem): boolean {
  const role = (org.role as Role) || "viewer"
  // An outside reviewer (src/lib/reviewer-access.ts) is refused every settings
  // page by the proxy, so the menu does not offer one: no Settings group, and no
  // section's own /settings/… entry either.
  if (role === REVIEWER_ROLE && (item.group === "Settings" || reviewerPageClosed(navItemPathname(item.href)))) return false
  // A section of Settings an admin ticked for this person opens its page for
  // them whatever the role says — the server lets the same section's routes
  // through (lib/settings-sections.ts). Deal and lead fields are such a section's page in the Sales group.
  if (settingsGrantOpensPage({ role, settingsSections: org.settingsSections }, navItemPathname(item.href))) return true
  if (item.permissionScope && !(profileOpens({ role, erpProfile: org.erpProfile }, item.permissionScope) ?? checkPermission(role, item.permissionScope, "read"))) return false
  // An entry every section behind which is closed to the role leads to a page of refusals (owner, 2027-01-01, «Rollar»:
  // the menu of a person is what their role opens). One open section is enough: the page shows what there is.
  const sections = item.permissionScope || item.group === "Settings" ? null : menuSectionsOf(item)
  if (sections && !sections.some((scope) => profileOpens({ role, erpProfile: org.erpProfile }, scope) ?? checkPermission(role, scope, "read"))) return false
  if (item.allowedRoles && !item.allowedRoles.includes(role)) return false
  if (item.orgWide && (org.hiddenModules?.length ?? 0) > 0) return false
  return true
}

/** An entry of the sidebar and the launcher: not a page inside another entry, not hidden. */
export function isMenuEntry(item: NavItem): boolean {
  return !item.partOf && !item.menuHidden
}

/** The address the menu lights for this page: a page inside an entry lights that entry. */
export function menuPathname(pathname: string): string {
  return matchNavItem(pathname)?.partOf ?? pathname
}

export function accessibleNavItems(org: OrgNavContext): NavItem[] {
  const showAll = org.role === "superadmin"
  return navItems.filter((item) =>
    isNavItemEnabled(org, item, { ignoreModuleGate: showAll })
    && isNavItemRoleAllowed(org, item)
    && isNavItemOrgSettingEnabled(org, item)
    && (!item.alsoModule || showAll || hasModule(org, item.alsoModule))
  ).map((item) => navItemAtHome(org, item, showAll))
}

/** The item as this organization's menu shows it: in its own group, or in its `homeFallback`. */
function navItemAtHome(org: OrgNavContext, item: NavItem, showAll: boolean): NavItem {
  if (!item.homeFallback || !item.module || showAll || hasModule(org, item.module)) return item
  return { ...item, module: item.homeFallback.module, group: item.homeFallback.group }
}

/**
 * A person who has nothing but the boards (owner, 2026-11-06: «тем, кому выдан
 * доступ только на этот модуль, боковая панель убиралась»): every page their
 * menu would list, the personal Settings block aside, belongs to the boards
 * module. The layout then drops the sidebar and opens the boards instead of the
 * CRM home. Admins are never restricted, so never boards-only.
 */
export function isBoardsOnlyWorkspace(org: OrgNavContext): boolean {
  if (org.role === "admin" || org.role === "superadmin") return false
  const work = accessibleNavItems(org).filter((item) => item.group !== "Settings")
  return work.length > 0 && work.every((item) => item.module === "boards")
}

/**
 * Страницы, управляющие своим URL через raw History API (сейчас — только
 * /social-monitoring), диспатчат это событие после каждого pushState/
 * replaceState. Сайдбар слушает его (плюс popstate), чтобы подсветка
 * query-пунктов читала РЕАЛЬНЫЙ window.location, а не устаревший
 * canonicalUrl роутера Next (raw-запись помечена __NA и роутером игнорится).
 */
export const RAW_LOCATION_CHANGE_EVENT = "leaddrive:rawlocationchange"

/**
 * Pathname part of a nav href: items of query-параметризованных разделов (все
 * виды /social-monitoring) несут `?…` в href, а сравнение с usePathname() и
 * módule-гейт по URL должны идти по чистому pathname.
 */
export function navItemPathname(href: string): string {
  const queryIndex = href.indexOf("?")
  return queryIndex === -1 ? href : href.slice(0, queryIndex)
}

/**
 * Resolve a pathname to the most specific nav item it belongs to. Exact href
 * wins; otherwise the longest href that is a path-prefix (so `/deals/123` →
 * `/deals`, but `/mtm/map` → `/mtm/map`, not the shorter `/mtm`). Used by the
 * recents tracker to record the module a visited page belongs to. Query-часть
 * href игнорируется: первый item с совпавшим pathname представляет страницу.
 */
/**
 * Path-part of the ONE item a URL selects, out of the items actually shown:
 * of every item whose base matches, the LONGEST wins.
 *
 * Landing pages are a path-prefix of their own children (`/settings` of
 * `/settings/users`, `/mtm` of `/mtm/map`), so a plain prefix test lit the hub
 * and the child at once — two selected destinations, which is the bug the
 * `/mtm` special case was originally added to stop. Longest-match generalises
 * that fix instead of naming each landing page: `/settings/users` selects only
 * the users item, while `/settings/security` — a page with a card on the
 * settings hub but no sidebar item of its own — still selects the hub rather
 * than leaving the whole sidebar unhighlighted.
 *
 * `/mtm` keeps its exact-only matcher: it must never win a child's URL even
 * when no MTM child item matched, which is stricter than longest-match alone.
 *
 * Pass the items the caller actually renders (accessibleNavItems), not the raw
 * list — an item this org cannot see must not win and leave every rendered item
 * unhighlighted. Query-параметризованные пункты (виды /social-monitoring) делят
 * один base: они все совпадут, а различает их проверка query у вызывающего.
 */
export function activeNavBase(items: readonly NavItem[], pathname: string): string {
  let best = ""
  for (const item of items) {
    const base = navItemPathname(item.href)
    const matches = base === "/mtm"
      ? isMtmNavigationItemActive(base, pathname)
      : pathname === base || (base !== "/" && pathname.startsWith(base + "/"))
    if (matches && base.length > best.length) best = base
  }
  return best
}

export function matchNavItem(pathname: string): NavItem | undefined {
  const exact = navItems.find((i) => navItemPathname(i.href) === pathname)
  if (exact) return exact
  let best: NavItem | undefined
  for (const i of navItems) {
    const base = navItemPathname(i.href)
    if (base !== "/" && pathname.startsWith(base + "/")) {
      if (!best || base.length > navItemPathname(best.href).length) best = i
    }
  }
  return best
}

/**
 * The permission scopes behind /api/finance, /api/cost-model and
 * /api/budgeting, and those of the two ERP modules. A page gated by one of them is refused by URL to a role that
 * cannot read it, wherever the page sits in the menu.
 */
const URL_REFUSED_SCOPES: ReadonlySet<string> = new Set(["finance", "profitability", "budgeting", "warehouse", "accounting"])

/**
 * Whether the dashboard layout must refuse this URL to this person on ROLE
 * grounds — the page guard's second question, after "does the tenant have the
 * module".
 *
 * Only the organization-administration block (the Settings group) and the
 * finance pages are refused by URL. Elsewhere the role rule hides the menu
 * entry and nothing more, on purpose: Workforce admits people through
 * per-person grants the role matrix knows nothing about, so a page its menu
 * does not offer may still be theirs to open. Settings and finance have no such
 * grants — what the menu withholds there, the API answers 403 to, and a page
 * built out of 403s still draws its buttons.
 */
export function isNavPathRoleBlocked(org: OrgNavContext, pathname: string): boolean {
  const item = matchNavItem(pathname)
  if (!item) return false
  if (item.group !== "Settings" && !URL_REFUSED_SCOPES.has(item.permissionScope ?? "")) return false
  return !isNavItemRoleAllowed(org, item)
}
