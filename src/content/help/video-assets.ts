import type { HelpLocale, HelpSlug } from "@/content/help/registry"
import { HELP_VIDEO_AVAILABILITY, HELP_VIDEO_DURATIONS } from "@/content/help/video-availability.generated"

export type HelpVideoLocale = Extract<HelpLocale, "az" | "en" | "ru">

export interface HelpVideoEntry {
  slug: string
  routes: readonly string[]
  helpSlugs?: readonly HelpSlug[]
  /**
   * More films of the same screen, played from its one card: the screen's own film first, then these, as a list
   * under the player (owner 2026-12-07, «Да, снимай»: the contract card is five films, not one long one). Each is an
   * entry of its own with no route, so it opens only from this list or by its slug.
   */
  more?: readonly string[]
  /**
   * The list is the module's whole path, not this screen's own films (owner 2026-12-08: walking the left menu, he
   * never reached «Yeni müqavilə» or «İmza» — they play on screens the menu does not open). A film of such a list keeps
   * its own screen's list: opened anywhere else, it shows that one.
   */
  tour?: true
  /** The screen draws `HelpVideoButton` in its own top row; the strip above the page is not drawn there. */
  ownButton?: true
}

const HELP_VIDEO_BASE_PATH = process.env.NEXT_PUBLIC_HELP_VIDEO_BASE_URL ?? "/api/help-videos"
const HELP_VIDEO_ASSET_VERSION = "20270102-settings-roles"
const HELP_VIDEO_BLOCKED_LOCAL_TTS_SLUGS = new Set<string>()

const HELP_VIDEO_ENTRIES_RAW = [
  // «Bütün modullar» opens from the header on every screen, so its film lives in the dashboard's list (2026-12-20).
  { slug: "dashboard", routes: [], helpSlugs: ["crm-dashboard"], more: ["all-modules", "davinci", "mcp-connect-company"] },
  { slug: "all-modules", routes: [] },
  { slug: "davinci", routes: [], helpSlugs: ["ai-assistant"] },
  // A company at work through its own Claude: on the page where it is connected, and in the dashboard's list; `more: []` — on its own page it plays alone (2026-12-27).
  { slug: "mcp-connect-company", routes: ["/settings/mcp-connect"], more: [] },
  { slug: "deals", routes: ["/deals"] },
  // «Müzakirə» is a panel of the deal and contract cards, not a screen: its film plays from both lists (2026-12-20).
  { slug: "deal-detail", routes: ["/deals/*"], more: ["record-discussion"] },
  { slug: "record-discussion", routes: [] },
  { slug: "companies", routes: ["/companies"] },
  // The lists and the cards of a client and of a lead, filmed 2026-12-24 — the day both cards were rebuilt.
  { slug: "contacts", routes: ["/contacts", "/contacts/segments"], helpSlugs: ["contacts-list", "contacts"], more: ["contact-card"] },
  { slug: "contact-card", routes: ["/contacts/*"], helpSlugs: ["contact-detail"], more: ["contacts"] },
  // Boards (re-filmed 2026-12-03 after the teams, task types and «Mənim işlərim» changes): the list and
  // a board's configuration, one board, the teams page with a team's own page, and «Mənim işlərim».
  { slug: "boards", routes: ["/boards"], helpSlugs: ["board-settings"] },
  { slug: "board-view", routes: ["/boards/*"] },
  { slug: "boards-mine", routes: ["/boards/mine"] },
  // One's own hours and the report over everybody's (filmed 2026-12-14, owner: «полноценный с примерами»): a designer's
  // week — timer, a cell, a forgotten timer — and what her director reads out of it. One film for both screens.
  { slug: "boards-my-time", routes: ["/boards/my-time", "/boards/time"] },
  { slug: "boards-teams", routes: ["/boards/teams", "/boards/team/*"] },
  { slug: "products", routes: ["/products"] },
  { slug: "notifications", routes: ["/notifications"] },
  { slug: "projects", routes: ["/projects"] },
  { slug: "task-templates", routes: ["/settings/task-templates"] },
  { slug: "settings-roles", routes: ["/settings/roles"], helpSlugs: ["roles"] },
  { slug: "leads", routes: ["/leads"], more: ["lead-card"] },
  { slug: "lead-card", routes: ["/leads/*"], helpSlugs: ["lead-detail"], more: ["leads"], ownButton: true },
  { slug: "web-to-lead", routes: ["/settings/web-to-lead"], helpSlugs: ["web-to-lead"] },
  { slug: "lead-rules", routes: ["/settings/lead-rules"], helpSlugs: ["lead-rules"] },
  // Quotes (re-filmed 2026-12-06 after the quote in blocks, #1928/#1931/#1935): one film from the list through a quote's
  // own page to the contract it makes, so the quote's page («quote-detail») plays it too.
  { slug: "quotes", routes: ["/quotes", "/quotes/*"], helpSlugs: ["quote-detail"], more: ["finance-discount"] },
  { slug: "sequences", routes: ["/sequences"] },
  { slug: "meetings", routes: ["/meetings"] },
  // One screen, one address, one short film: the section's own tabs became
  // pages so a person gets the video of the screen they opened, not a
  // four-minute tour of all four (owner, 2026-11-10).
  { slug: "meetings-clients", routes: ["/meetings/clients"] },
  { slug: "meetings-services", routes: ["/meetings/services"] },
  { slug: "meetings-whatsapp", routes: ["/meetings/whatsapp"] },
  { slug: "meetings-team", routes: ["/meetings/team"] },
  { slug: "forecast", routes: ["/forecast"] },
  { slug: "sales-forecast-settings", routes: ["/settings/sales-forecast"], helpSlugs: ["sales-forecast-settings"] },
  { slug: "forecast-snapshots", routes: ["/forecast/snapshots"] },
  { slug: "forecast-waterfall", routes: ["/forecast/waterfall"] },
  { slug: "forecast-velocity", routes: ["/forecast/velocity"] },
  { slug: "pipelines", routes: ["/settings/pipelines"] },
  // Deals after the Dynamics 365 changes (filmed 2026-12-07 on the demo's furniture maker, in az, ru and en): the
  // company's own fields and the deal's code and name rule got their first films.
  { slug: "custom-fields", routes: ["/settings/sales-fields"], helpSlugs: ["custom-fields"] },
  { slug: "deal-naming", routes: ["/settings/deal-naming"] },
  { slug: "quotas", routes: ["/settings/quotas"] },
  { slug: "territories", routes: ["/settings/territories"] },
  // Contracts (re-filmed 2026-12-07, owner: «Сделай видеогайды по всем разделам модуля договоров… Да, снимай»): every
  // screen of the module, on real examples made on the demo stand and kept there; the WhatsApp code and the tax check
  // are imitated, nothing goes to a real person. A screen with more to show than one short film plays a list of them.
  // Azerbaijani was voiced with the paid voice; Russian and English (2026-12-08, «Да, делай ru/en») with the free one,
  // filmed with the screen in that language and each example as the Azerbaijani take left it.
  // The contracts list — the module's first item in the left menu — plays the whole path, so the films of the wizard
  // and of a contract's card are found from the menu too.
  {
    slug: "contracts",
    routes: ["/contracts"],
    tour: true,
    more: [
      "contract-new",
      "contract-new-person",
      "contract-from-word",
      "contract-detail",
      "contract-signing",
      "contract-documents",
      "contract-changes",
      "contract-ending",
    ],
  },
  { slug: "contract-new", routes: ["/contracts/new"], more: ["contract-new-person", "contract-from-word"] },
  { slug: "contract-new-person", routes: [] },
  // The owner's own Fanum service contract, uploaded from Word into a blank contract (2026-12-08: «бери мой фанум
  // скрывая детали»): a demo copy, the client is the demo's Northline, every real number and name masked.
  { slug: "contract-from-word", routes: [] },
  {
    slug: "contract-detail",
    routes: ["/contracts/*"],
    more: ["contract-signing", "contract-documents", "contract-changes", "contract-ending", "record-discussion"],
  },
  { slug: "contract-signing", routes: [] },
  { slug: "contract-documents", routes: [] },
  { slug: "contract-changes", routes: [] },
  { slug: "contract-ending", routes: [] },
  { slug: "contract-milestones", routes: ["/contracts/milestones"], helpSlugs: ["contracts-milestones"] },
  { slug: "contract-lifecycle", routes: ["/contracts/lifecycle"], helpSlugs: ["contracts-lifecycle"] },
  { slug: "contract-templates", routes: ["/contracts/templates"], more: ["contract-template-word"] },
  { slug: "contract-template-word", routes: [] },
  { slug: "contract-counterparties", routes: ["/contracts/counterparties"] },
  { slug: "contract-requisites", routes: ["/contracts/requisites"] },
  { slug: "intake-forms", routes: ["/settings/intake-forms"] },
  { slug: "contract-request", routes: ["/contracts/request"], helpSlugs: ["contracts-request"] },
  { slug: "contract-analytics", routes: ["/contracts/analytics"], helpSlugs: ["contracts-analytics"] },
  {
    slug: "contract-approval-rules",
    routes: ["/settings/approval-rules", "/settings/approval-delegates"],
    helpSlugs: ["approval-rules", "approval-delegates"],
  },
  // «İmza və sorğular» (filmed 2026-12-14 on a made-up company, owner: «не просто вписывай, а имитируй, создавай»): an act
  // sent and signed by both sides, an instruction every employee signs, an expense asked for, decided in Telegram and
  // turned into a payment draft. WhatsApp and Telegram are imitated with what the app really sent.
  { slug: "signatures", routes: ["/signatures", "/signatures/*"], more: ["signatures-everyone"] },
  { slug: "signatures-everyone", routes: ["/signatures/templates", "/signatures/batch/*"] },
  { slug: "requests", routes: ["/requests", "/requests/*"] },
  { slug: "cdp-insights", routes: ["/cdp/insights"] },
  { slug: "cdp-merge-queue", routes: ["/cdp/merge-queue"] },
  { slug: "campaigns", routes: ["/campaigns"] },
  { slug: "segments", routes: ["/segments"] },
  // Loyalty (filmed anew 2026-12-23, owner: «посмотри, какие разделы устарели, гайды обнови по новому сценарию и
  // возможностям, с реальными примерами»): a made-up coffee house with two months of guests. The panel reminds them of a
  // free coffee; the till finds a guest by phone and by a scanned card, takes a promo code and points with the guest's
  // code; a guest makes a card on a phone and pays with it; a tier, a birthday rule and a promo code are made for real.
  // The builder — the module's first menu item — opens on how a customer gets the card, then plays its own film.
  { slug: "loyalty-card", routes: ["/loyalty/builder"], more: ["loyalty-builder"] },
  { slug: "loyalty-builder", routes: ["/loyalty/builder"] },
  { slug: "loyalty-dashboard", routes: ["/loyalty/dashboard"] },
  { slug: "loyalty-tiers", routes: ["/loyalty/tiers"] },
  { slug: "loyalty-earn-rules", routes: ["/loyalty/earn-rules"] },
  { slug: "loyalty-promo-codes", routes: ["/loyalty/promo-codes"] },
  { slug: "loyalty-pos", routes: ["/loyalty/pos"], more: ["loyalty-card"] },
  // «Kampaniyalar» (filmed 2026-12-22 on a made-up tea brand, owner: «сделать видеогайды с реальными примерами создавая
  // кейсы… на азербайджанском особенно»): one screen with one address, so one list of six — a campaign made and started,
  // the shopper's phone, the receipts left to a person, a prize handed over, who sells at what price (2026-12-23), the
  // figures and a change through a second person.
  {
    slug: "loyalty-campaigns",
    routes: ["/loyalty/campaigns"],
    more: ["loyalty-campaigns-shopper", "loyalty-campaigns-receipts", "loyalty-campaigns-prizes", "loyalty-campaigns-prices", "loyalty-campaigns-rules"],
  },
  { slug: "loyalty-campaigns-shopper", routes: [] },
  { slug: "loyalty-campaigns-receipts", routes: [] },
  { slug: "loyalty-campaigns-prizes", routes: [] },
  { slug: "loyalty-campaigns-prices", routes: [] },
  { slug: "loyalty-campaigns-rules", routes: [] },
  { slug: "email-templates", routes: ["/email-templates"] },
  { slug: "email-log", routes: ["/email-log"] },
  { slug: "attribution-models", routes: ["/attribution/models"] },
  { slug: "campaign-roi", routes: ["/campaign-roi"] },
  { slug: "ai-scoring", routes: ["/ai-scoring"] },
  { slug: "journeys", routes: ["/journeys"] },
  // Events and surveys, filmed 2026-12-24 on a made-up training centre (owner: «Переснять»), the day after both were
  // redone: three films each. The list plays them in the order of the work; a card starts with the one about itself.
  { slug: "events", routes: ["/events"], more: ["events-registration", "events-report"] },
  { slug: "events-registration", routes: ["/events/*"], helpSlugs: ["event-detail"], more: ["events-report", "events"] },
  { slug: "events-report", routes: [] },
  { slug: "surveys", routes: ["/surveys"], more: ["surveys-send", "survey-answers"] },
  { slug: "survey-answers", routes: ["/surveys/*"], helpSlugs: ["survey-detail"], more: ["surveys", "surveys-send"] },
  { slug: "surveys-send", routes: [] },
  { slug: "account-engagement", routes: ["/accounts/engagement"], helpSlugs: ["account-engagement"] },
  { slug: "ai-actions", routes: ["/ai/actions"], helpSlugs: ["ai-actions"] },
  // Service Desk (filmed 2026-12-28 on a made-up company, the day after its screens were redone): «Müraciətlər», the
  // module's first item, plays the whole path; each screen has its own. The last film is the knowledge base and what a
  // customer sees of it in the portal.
  {
    slug: "tickets",
    routes: ["/tickets"],
    tour: true,
    more: ["ticket-detail", "complaints", "sla-policies", "skill-routing", "knowledge-base"],
  },
  { slug: "ticket-detail", routes: ["/tickets/*"], helpSlugs: ["ticket-detail"] },
  {
    slug: "inbox-automation",
    routes: ["/inbox/automation"],
    helpSlugs: ["inbox-automation"],
  },
  // «AI agent» (filmed 2026-12-22 on a made-up developer): a price from the company's own list, a price the list does not
  // have, and a number whose rules keep prices for the office. Before it the page had only its written help.
  { slug: "inbox-ai-agent", routes: ["/inbox/ai-agent"], helpSlugs: ["inbox-ai-agent"], more: ["inbox-ai-memory"] },
  // Three sections of the inbox, filmed 2026-12-23 on a made-up developer: what the AI remembers of a customer, the
  // alert about a customer left without an answer, and the reminders to a customer who went silent.
  { slug: "inbox-ai-memory", routes: [] },
  { slug: "inbox-unanswered-alert", routes: ["/inbox/analytics/unanswered-alert"] },
  { slug: "inbox-silent-customers", routes: ["/inbox/chatbot-rules"], helpSlugs: ["chatbot-rules"] },
  // «Materiallar» (filmed 2026-12-23, the same made-up developer): the library, a file in a reply and a file in a rule.
  { slug: "inbox-materials", routes: ["/inbox/materials"], helpSlugs: ["inbox-materials"] },
  { slug: "escalation", routes: ["/settings/escalation"], helpSlugs: ["escalation"] },
  { slug: "complaints", routes: ["/complaints"] },
  { slug: "agent-desktop", routes: ["/support/agent-desktop"] },
  { slug: "entitlements", routes: ["/support/entitlements"] },
  { slug: "skill-routing", routes: ["/support/skill-routing"] },
  { slug: "agent-calendar", routes: ["/support/calendar"] },
  { slug: "voip", routes: ["/support/voip"] },
  // «Söhbət analitikası» (filmed 2026-12-22 on a made-up shop): the queue with its tiles, one call's card, and the
  // operators beside the quality checklist. «Operatorlar» and «Keyfiyyət siyahısı» are tabs of the section's own address,
  // so their film has no route and plays from the list of either screen.
  { slug: "voip-insights", routes: ["/voip/insights"], more: ["voip-insights-call", "voip-insights-people"] },
  { slug: "voip-insights-call", routes: ["/voip/insights/*"], more: ["voip-insights", "voip-insights-people"] },
  { slug: "voip-insights-people", routes: [] },
  { slug: "knowledge-base", routes: ["/knowledge-base"] },
  { slug: "sla-policies", routes: ["/settings/sla-policies"] },
  {
    slug: "whatsapp-business-calls",
    routes: ["/settings/channels/connect/whatsapp-business-calls"],
  },
  {
    slug: "channels",
    routes: ["/settings/channels/connect", "/settings/channels"],
    helpSlugs: ["channels"],
  },
  { slug: "portal-users", routes: ["/settings/portal-users"] },
  { slug: "settings-voip", routes: ["/settings/voip"] },
  // The invoices have five films of one address: a new invoice, who owes us, what repeats every month, whether the customer agrees, WhatsApp.
  { slug: "invoices", routes: ["/invoices", "/invoices/create"], helpSlugs: ["invoices", "invoice-create"], more: ["finance-receivables", "finance-recurring", "finance-reconcile", "finance-whatsapp"] },
  { slug: "subscriptions", routes: ["/billing/subscriptions"] },
  // Finance (filmed anew 2026-12-28 on its new screens and a made-up advertising firm). The panel — the module's first
  // item — plays a customer's way in short, then each screen, the settings last. The supplier's way is out of the list since
  // 2026-12-29 (owner: the films repeat each other): «Мы платим» and «Выписка банка» show every step of it. The film is kept.
  {
    slug: "finance",
    routes: ["/finance"],
    helpSlugs: ["finance-overview"],
    tour: true,
    more: [
      "finance-cycle-client",
      "invoices",
      "finance-receivables",
      "finance-recurring",
      "finance-reconcile",
      "finance-whatsapp",
      "finance-bills",
      "finance-payment-orders",
      "finance-bank",
      "finance-bank-many",
      "finance-expenses",
      "finance-funds",
      "finance-e-qaime",
      "finance-e-qaime-install",
      "finance-e-qaime-auto",
      "finance-forecast",
      "finance-what-if",
      "finance-letter",
      "finance-settings",
    ],
  },
  { slug: "finance-cycle-client", routes: [] },
  { slug: "finance-cycle-supplier", routes: [] },
  { slug: "finance-receivables", routes: [] },
  { slug: "finance-bills", routes: ["/finance/pay", "/finance/pay/new", "/finance/pay/*"], helpSlugs: ["finance-bills"], more: ["finance-payment-orders"] },
  { slug: "finance-payment-orders", routes: [] },
  { slug: "finance-bank", routes: ["/finance/bank"], helpSlugs: ["finance-bank"], more: ["finance-bank-many", "finance-expenses"] },
  { slug: "finance-bank-many", routes: [] },
  { slug: "finance-funds", routes: ["/finance/funds", "/finance/funds/*"], helpSlugs: ["finance-funds"] },
  // Only on its own screen: the sending is switched on company by company, and a list must not promise the others a button they do not have.
  { slug: "finance-e-qaime-send", routes: ["/finance/e-qaime/send"] },
  { slug: "finance-e-qaime", routes: ["/finance/e-qaime", "/finance/e-qaime/*"], helpSlugs: ["finance-e-qaime"], more: ["finance-e-qaime-install", "finance-e-qaime-auto"] },
  // For somebody who has never put an extension from a file: opened from the steps on that screen too (first-day.tsx).
  { slug: "finance-e-qaime-install", routes: [] },
  { slug: "finance-e-qaime-auto", routes: [] },
  { slug: "finance-recurring", routes: ["/invoices/recurring", "/invoices/recurring/*"] },
  { slug: "finance-reconcile", routes: ["/invoices/reconcile/*"], helpSlugs: ["invoices-reconcile"] },
  { slug: "finance-whatsapp", routes: ["/invoices/whatsapp"], helpSlugs: ["invoice-whatsapp"] },
  // The owner's money (filmed 2026-12-28 on the same made-up companies): the forecast with its two companions on one screen,
  // the expense check inside «Bank», the price of a discount inside a quote, profit by product.
  { slug: "finance-forecast", routes: ["/finance/forecast"], more: ["finance-what-if", "finance-letter"] },
  { slug: "finance-what-if", routes: [] },
  { slug: "finance-letter", routes: ["/finance/forecast/letter"] },
  { slug: "finance-expenses", routes: [] },
  { slug: "finance-discount", routes: [] },
  { slug: "warehouse-profit", routes: ["/reports/products"], helpSlugs: ["product-profit"] },
  // «Склад» and «Бухгалтерия» (filmed 2026-12-23 on a stand with a made-up company; ERP cards 007–019). The module's first
  // item plays the whole path — how the section works, the first day, then every kind of document; each screen its own.
  {
    slug: "warehouse",
    routes: ["/warehouse"],
    tour: true,
    more: [
      "warehouse-start",
      "warehouse-receipts",
      "accounting-receive",
      "warehouse-labels",
      "warehouse-sales",
      "warehouse-reserved",
      "invoice-shipment",
      "accounting-returns",
      "warehouse-transfers",
      "warehouse-stocktaking",
      "warehouse-own-use",
      "warehouse-production",
      "warehouse-output-cost",
      "warehouse-supply",
      "warehouse-prices",
      "warehouse-documents",
      "warehouse-reports",
      "warehouse-nomenclature",
      "warehouse-directories",
    ],
  },
  { slug: "warehouse-start", routes: ["/warehouse/opening-stock", "/warehouse/opening-stock/*", "/warehouse/file-load"] },
  { slug: "warehouse-receipts", routes: ["/warehouse/receipts", "/warehouse/receipts/*"] },
  { slug: "warehouse-sales", routes: ["/warehouse/sales", "/warehouse/sales/*"], more: ["invoice-shipment"] },
  { slug: "invoice-shipment", routes: [] },
  { slug: "warehouse-transfers", routes: ["/warehouse/transfers", "/warehouse/transfers/*"] },
  { slug: "warehouse-stocktaking", routes: ["/warehouse/stocktakings", "/warehouse/stocktakings/*", "/warehouse/surpluses", "/warehouse/surpluses/*"] },
  { slug: "warehouse-own-use", routes: ["/warehouse/requisitions", "/warehouse/requisitions/*", "/warehouse/write-offs", "/warehouse/write-offs/*"] },
  { slug: "warehouse-documents", routes: ["/warehouse/documents"] },
  { slug: "warehouse-reports", routes: ["/warehouse/reports/stock", "/warehouse/reports/turnover", "/warehouse/reports/negative"] },
  { slug: "warehouse-nomenclature", routes: ["/warehouse/nomenclature", "/warehouse/nomenclature/*", "/warehouse/units", "/warehouse/nomenclature-groups"] },
  { slug: "warehouse-directories", routes: ["/warehouse/warehouses", "/warehouse/warehouses/*", "/warehouse/counterparties", "/warehouse/counterparties/*", "/warehouse/posting"] },
  // The screens of 2026-12-29 (cards 047a–047g), filmed with examples of their own.
  { slug: "warehouse-supply", routes: ["/warehouse/supply", "/warehouse/supply/*"] },
  { slug: "warehouse-labels", routes: ["/warehouse/labels"] },
  { slug: "warehouse-reserved", routes: ["/warehouse/reserved"] },
  { slug: "warehouse-prices", routes: ["/warehouse/prices", "/warehouse/prices/*"] },
  { slug: "warehouse-production", routes: ["/warehouse/production", "/warehouse/production/*"], more: ["warehouse-output-cost"] },
  { slug: "warehouse-output-cost", routes: ["/accounting/month/output"], more: ["warehouse-production"] },
  {
    slug: "accounting",
    routes: ["/accounting", "/accounting/settings", "/accounting/settings/organizations", "/accounting/settings/organizations/*", "/accounting/settings/functionality"],
    tour: true,
    // The order of an accountant's first month: the balances, every day's work, the month, the settings.
    more: [
      "accounting-start",
      "accounting-opening-currency",
      "accounting-receive",
      "accounting-landed",
      "accounting-bank",
      "accounting-statement",
      "accounting-accountable",
      "accounting-currency",
      "accounting-debts",
      "accounting-returns",
      "accounting-entries",
      "accounting-assets",
      "personnel-wages",
      "accounting-reports",
      "accounting-eqaime",
      "accounting-vat",
      "accounting-vat-deposit",
      "accounting-month",
      "warehouse-output-cost",
      "accounting-month-open",
      "accounting-compare",
      "accounting-profit",
      "accounting-forms",
      "accounting-express",
      "accounting-people",
      "accounting-policy",
      "accounting-no-vat",
      "accounting-chart",
    ],
  },
  // Filmed on three months of made-up books (scripts/help-video/accounting-film-seed.mjs), 2026-12-28.
  { slug: "accounting-start", routes: ["/accounting/settings/opening", "/accounting/settings/opening/*"], more: ["accounting-opening-currency"] },
  { slug: "accounting-opening-currency", routes: [] },
  { slug: "accounting-receive", routes: ["/warehouse/eqaime", "/warehouse/eqaime/*"] },
  { slug: "accounting-bank", routes: ["/accounting/bank", "/accounting/bank/*", "/accounting/cash", "/accounting/cash/*"], more: ["accounting-vat-deposit"] },
  { slug: "accounting-statement", routes: ["/accounting/bank/statement"] },
  { slug: "accounting-debts", routes: ["/accounting/contracts", "/accounting/contracts/*", "/accounting/reports/debts", "/accounting/reconciliations", "/accounting/reconciliations/*"] },
  { slug: "accounting-returns", routes: ["/warehouse/returns", "/warehouse/returns/*"] },
  { slug: "accounting-entries", routes: ["/accounting/entries", "/accounting/operations", "/accounting/operations/*"] },
  { slug: "accounting-reports", routes: ["/accounting/reports", "/accounting/reports/*"] },
  { slug: "accounting-vat", routes: ["/accounting/vat", "/accounting/vat/*"], more: ["accounting-vat-deposit"] },
  { slug: "accounting-month", routes: ["/accounting/month", "/accounting/month/money", "/accounting/month/operation/*", "/accounting/settings/ban"] },
  { slug: "accounting-month-open", routes: ["/accounting/month/open"] },
  { slug: "accounting-compare", routes: ["/accounting/month/compare"] },
  { slug: "accounting-express", routes: ["/accounting/reports/express"] },
  { slug: "accounting-people", routes: ["/accounting/settings/access"] },
  { slug: "accounting-policy", routes: ["/accounting/settings/policy", "/accounting/settings/taxes", "/accounting/settings/parameters/vat"], more: ["accounting-no-vat"] },
  { slug: "accounting-chart", routes: ["/accounting/settings/chart", "/accounting/settings/parameters/chart"] },
  { slug: "accounting-eqaime", routes: ["/accounting/eqaime"] },
  // The screens of 2026-12-29 (cards 047d, 047h–047n).
  { slug: "personnel-wages", routes: ["/accounting/wages"] },
  { slug: "accounting-assets", routes: ["/accounting/assets", "/accounting/assets/*"] },
  { slug: "accounting-accountable", routes: ["/accounting/accountable", "/accounting/accountable/*"] },
  { slug: "accounting-currency", routes: ["/accounting/currency", "/accounting/currency/*"] },
  { slug: "accounting-landed", routes: ["/accounting/landed", "/accounting/landed/*"] },
  { slug: "accounting-profit", routes: ["/accounting/profit", "/accounting/profit/*"] },
  { slug: "accounting-forms", routes: ["/accounting/reports/forms"] },
  { slug: "accounting-vat-deposit", routes: [] },
  { slug: "accounting-no-vat", routes: [] },
  { slug: "profitability", routes: ["/profitability"] },
  { slug: "pricing", routes: ["/pricing"] },
  { slug: "finance-settings", routes: ["/finance/settings"], helpSlugs: ["finance-settings"] },
  // «Təchizat», filmed 2026-12-30 on the example company of «Anbar» (docs/module-plans/procurement-merge.md, stage 7.3); the panel, the
  // first of the menu, plays the whole way.
  { slug: "procurement-panel", routes: ["/procurement"], tour: true, more: ["procurement", "procurement-orders", "procurement-info", "procurement-tenders", "procurement-auctions", "procurement-budgets", "procurement-suppliers", "procurement-supplier-card", "procurement-reports"] },
  { slug: "procurement", routes: ["/procurement/requests", "/procurement/requests/*"], helpSlugs: ["procurement-requests"] },
  { slug: "procurement-orders", routes: ["/procurement/orders", "/procurement/orders/*"] },
  { slug: "procurement-budgets", routes: ["/procurement/budgets", "/procurement/budgets/*"] },
  { slug: "procurement-info", routes: ["/procurement/info", "/procurement/info/*"], more: ["procurement-tenders"] },
  { slug: "procurement-tenders", routes: ["/procurement/tenders", "/procurement/tenders/*"], more: ["procurement-auctions", "procurement-info"] },
  { slug: "procurement-auctions", routes: ["/procurement/auctions/*"], more: ["procurement-tenders"] },
  { slug: "procurement-suppliers", routes: ["/procurement/suppliers"], more: ["procurement-supplier-card"] },
  { slug: "procurement-supplier-card", routes: ["/procurement/suppliers/*"], more: ["procurement-suppliers"] },
  { slug: "procurement-reports", routes: ["/procurement/reports"] },
  { slug: "procurement-settings", routes: ["/procurement/settings"] },
  // Production (filmed 2026-12-14 on a local stand of the released build, owner: «видео гайды с реальными примерами и
  // действиями»): one furniture workshop, one restaurant's chairs from the recipe to the hand-over. The menu's first
  // screen plays the whole path.
  {
    slug: "manufacturing-orders",
    routes: ["/manufacturing/orders", "/manufacturing/orders/*"],
    tour: true,
    more: ["manufacturing-specs", "manufacturing-my-work", "manufacturing-reports"],
  },
  { slug: "manufacturing-specs", routes: ["/manufacturing/specs"] },
  { slug: "manufacturing-my-work", routes: ["/manufacturing/my-work"] },
  { slug: "manufacturing-reports", routes: ["/manufacturing/reports"] },
  // «Sosial Monitorinq» (filmed 2026-12-26 on a stand with a made-up maker of tea and sweets): its five sections share one
  // address, so the list of films is the way from one to another.
  {
    slug: "social-monitoring",
    routes: ["/social-monitoring"],
    helpSlugs: ["social-monitoring"],
    tour: true,
    more: ["social-monitoring-findings", "social-monitoring-brands", "social-monitoring-report", "social-monitoring-settings"],
  },
  { slug: "social-monitoring-findings", routes: [] },
  { slug: "social-monitoring-brands", routes: [] },
  { slug: "social-monitoring-report", routes: [] },
  { slug: "social-monitoring-settings", routes: [] },
  // «Analytics» (filmed 2026-12-26 on a stand with a made-up furniture workshop): the module's first screen plays the whole path.
  { slug: "analytics", routes: ["/reports"], helpSlugs: ["analytics-home"], tour: true, more: ["reports", "report-builder", "report-builder-table", "kpi-arena"] },
  // Filmed 2026-12-29 on a stand with a made-up furniture workshop.
  { slug: "kpi-arena", routes: ["/leaderboard"], helpSlugs: ["leaderboard"] },
  { slug: "reports", routes: ["/reports/sales"] },
  { slug: "report-builder", routes: ["/reports/builder"], more: ["report-builder-table"] },
  { slug: "report-builder-table", routes: [] },
  { slug: "ai-command-center", routes: ["/ai-command-center"] },
  { slug: "mtm-overview", routes: ["/mtm"], helpSlugs: ["mtm-overview"] },
  { slug: "mtm-map", routes: ["/mtm/map"], helpSlugs: ["mtm-map"], ownButton: true },
  { slug: "mtm-routes", routes: ["/mtm/routes"], helpSlugs: ["mtm-routes"] },
  { slug: "mtm-visits", routes: ["/mtm/visits"], helpSlugs: ["mtm-visits"] },
  { slug: "mtm-tasks", routes: ["/mtm/tasks"], helpSlugs: ["mtm-tasks"] },
  // Filmed 2026-12-14 for real: the shelf is laid out in the office, checked on the phone (the published app on an
  // emulator, scripts/e2e/planogram_visit.py in leaddrive-mtm) and the photo it sent is accepted in the office.
  { slug: "mtm-planograms", routes: ["/mtm/planograms", "/mtm/planograms/*"], helpSlugs: ["mtm-planograms"] },
  // Filmed with the agent's phone in the picture: Route Field itself (scripts/help-video/field-phone).
  { slug: "mtm-merchandising", routes: ["/mtm/merchandising"], helpSlugs: ["mtm-merchandising"] },
  // «Modulun qurulması»: a made-up company answers the questions and builds its menu (video/scenarios/field-setup.mjs).
  { slug: "mtm-setup", routes: ["/mtm/setup"] },
  { slug: "mtm-customers", routes: ["/mtm/customers"], helpSlugs: ["mtm-customers"] },
  { slug: "mtm-photos", routes: ["/mtm/photos"], helpSlugs: ["mtm-photos"] },
  { slug: "mtm-alerts", routes: ["/mtm/alerts"], helpSlugs: ["mtm-alerts"] },
  { slug: "mtm-agents", routes: ["/mtm/agents"], helpSlugs: ["mtm-agents"] },
  { slug: "mtm-analytics", routes: ["/mtm/analytics"], helpSlugs: ["mtm-analytics"] },
  { slug: "mtm-leaderboard", routes: ["/mtm/leaderboard"], helpSlugs: ["mtm-leaderboard"] },
  { slug: "mtm-activity", routes: ["/mtm/activity"], helpSlugs: ["mtm-activity"] },
  // Personnel → Leave (filmed 2026-12-20): a request from Time approved, the calendar, balances from the hire date, an order.
  { slug: "personnel-leave", routes: ["/mtm/attendance/leave"] },
  // Personnel (filmed 2026-12-22 in `demo`): the personal file, documents for signature, «Kabinetim», announcements.
  { slug: "personnel-dossier", routes: ["/mtm/attendance/people/*"], more: ["personnel-files", "personnel-property", "personnel-leaving"] },
  { slug: "personnel-kabinet", routes: [] },
  { slug: "personnel-documents", routes: ["/mtm/attendance/documents"], more: ["personnel-certificates"] },
  { slug: "personnel-announcements", routes: ["/mtm/attendance/announcements"] },
  // Personnel, the other sections, on a stand with an invented company. The first menu entry plays the whole way, and begins
  // with the lesson for somebody who has never opened the module (owner 2026-12-26).
  {
    slug: "personnel-start",
    routes: ["/mtm/attendance"],
    tour: true,
    more: ["personnel-today", "personnel-time", "personnel-timesheet", "personnel-leave", "personnel-people", "personnel-files", "personnel-hiring", "personnel-positions", "personnel-payroll", "personnel-dossier", "personnel-documents", "personnel-certificates", "personnel-property", "personnel-leaving", "personnel-announcements", "personnel-explanations", "personnel-analytics", "personnel-reports", "personnel-settings", "personnel-shifts", "personnel-door", "personnel-company", "personnel-kabinet"],
  },
  { slug: "personnel-today", routes: [] },
  { slug: "personnel-time", routes: [] },
  { slug: "personnel-timesheet", routes: ["/mtm/attendance/timesheet"] },
  { slug: "personnel-people", routes: ["/mtm/attendance/people"], more: ["personnel-files", "personnel-time", "personnel-dossier", "personnel-leaving", "personnel-kabinet"] },
  // The questionnaire (filmed 2026-12-29): the employee answers on the phone, HR compare and accept.
  { slug: "personnel-files", routes: [] },
  // Hiring (filmed 2026-12-28): the search, a candidate at every step, the meeting, and the day the person starts.
  { slug: "personnel-hiring", routes: ["/mtm/attendance/hiring"] },
  { slug: "personnel-positions", routes: ["/mtm/attendance/positions"] },
  { slug: "personnel-explanations", routes: ["/mtm/attendance/explanations"] },
  { slug: "personnel-analytics", routes: ["/mtm/attendance/analytics"] },
  { slug: "personnel-reports", routes: ["/mtm/attendance/reports"], more: ["personnel-analytics"] },
  { slug: "personnel-settings", routes: ["/mtm/attendance/settings"], more: ["personnel-shifts", "personnel-door", "personnel-company"] },
  { slug: "personnel-shifts", routes: [] },
  { slug: "personnel-door", routes: [] },
  { slug: "personnel-company", routes: ["/mtm/attendance/company"] },
  // Personnel, the papers around a person's work (filmed 2026-12-25 on the same invented company): certificates, issued things, leaving.
  { slug: "personnel-certificates", routes: [] },
  { slug: "personnel-payroll", routes: ["/mtm/attendance/payroll"], more: ["personnel-positions", "personnel-wages"] },
  { slug: "personnel-property", routes: ["/mtm/attendance/property"] },
  { slug: "personnel-leaving", routes: [] },
  { slug: "mtm-reports", routes: ["/mtm/reports"], helpSlugs: ["mtm-reports"] },
  { slug: "mtm-settings", routes: ["/mtm/settings"], helpSlugs: ["mtm-settings"] },
  // The guided demo's intro clips (src/lib/demo-center/journey). Filmed on the
  // synthetic demo stand and played only inside the demo, so they claim no
  // route: no tenant page ever offers them.
  { slug: "demo-campaigns", routes: [] },
  { slug: "demo-inbox", routes: [] },
  { slug: "demo-leads", routes: [] },
  { slug: "demo-boards", routes: [] },
  // The module chapters' intros (2026-10-17): filmed from the chapter's own
  // screens on the open demo, so they show its invented company and nothing
  // else.
  { slug: "demo-support", routes: [] },
  { slug: "demo-calls", routes: [] },
  { slug: "demo-mtm", routes: [] },
  { slug: "demo-personnel", routes: [] },
  { slug: "demo-contracts", routes: [] },
] as const satisfies readonly HelpVideoEntry[]

export const HELP_VIDEO_ENTRIES: readonly HelpVideoEntry[] = HELP_VIDEO_ENTRIES_RAW

const HELP_VIDEO_ENTRIES_BY_ROUTE = [...HELP_VIDEO_ENTRIES].sort((a, b) => {
  const longestA = Math.max(0, ...a.routes.map((route) => route.length))
  const longestB = Math.max(0, ...b.routes.map((route) => route.length))
  return longestB - longestA
})

const HELP_VIDEO_TITLE_OVERRIDES: Record<string, string> = {
  "account-engagement": "Account Engagement",
  "ai-command-center": "AI Command Center",
  "ai-actions": "AI Advisor",
  "ai-scoring": "AI Scoring",
  "attribution-models": "Attribution Models",
  "budget-config": "Budget Config",
  "campaign-roi": "Campaign ROI",
  "cdp-insights": "CDP Insights",
  "cdp-merge-queue": "CDP Merge Queue",
  "deal-detail": "Deal Page",
  warehouse: "How the Warehouse Works",
  "warehouse-start": "Starting Stock Accounting",
  "warehouse-receipts": "Receiving Goods",
  "warehouse-sales": "Selling Goods",
  "invoice-shipment": "From Invoice to Shipment",
  "warehouse-transfers": "Between Warehouses",
  "warehouse-stocktaking": "Stocktaking: Shortage and Surplus",
  "warehouse-own-use": "Own Use and Write-offs",
  "warehouse-documents": "Documents: Find and Correct",
  "warehouse-reports": "Stock and Reports",
  "warehouse-nomenclature": "Nomenclature",
  "warehouse-directories": "Warehouses and Companies",
  accounting: "Accounting: Where to Start",
  "accounting-policy": "Accounting Policy and Taxes",
  "accounting-chart": "Chart of Accounts",
  "accounting-eqaime": "E-qaimə Numbers",
  "accounting-start": "Moving From the Previous Program: Opening Balances",
  "accounting-opening-currency": "Opening Balances in Currency",
  "accounting-receive": "Receiving Goods by the e-Invoice",
  "accounting-bank": "Money In, Money Out",
  "accounting-statement": "Load the Bank Statement",
  "accounting-debts": "Receivables and Payables",
  "accounting-returns": "Goods Returned, a Price Changed",
  "accounting-entries": "What Did the Document Write?",
  "accounting-reports": "Reports: Choose the Question",
  "accounting-vat": "VAT of the Month",
  "accounting-month": "Closing the Month",
  "accounting-month-open": "A Mistake in a Closed Month",
  "accounting-compare": "The Month Beside the Previous Program",
  "accounting-express": "Express Check: Is Everything in Order?",
  "accounting-people": "Who Does What: Rights",
  "warehouse-supply": "Minimum Stock",
  "warehouse-labels": "Barcodes and Labels",
  "warehouse-reserved": "Keep Goods for a Customer",
  "warehouse-prices": "Prices: Wholesale and Retail",
  "warehouse-production": "From the Workshop to the Warehouse",
  "warehouse-output-cost": "What Did Each Product Cost?",
  "personnel-wages": "Wages in the Books",
  "accounting-assets": "Fixed Assets and Depreciation",
  "accounting-accountable": "Money With Employees",
  "accounting-currency": "Foreign Currency",
  "accounting-landed": "Customs and Delivery in the Price",
  "accounting-profit": "Profit and Its Tax",
  "accounting-forms": "Balance Sheet and Profit",
  "accounting-vat-deposit": "One Payment, Two Accounts: the VAT Deposit",
  "accounting-no-vat": "A Company That Pays No VAT",
  "deal-naming": "Deal Code and Name",
  sequences: "Sales Sequences",
  "board-view": "Board",
  "boards-mine": "My Work",
  "boards-my-time": "My Time",
  "boards-teams": "Teams & Users",
  "contract-analytics": "Contract Analytics",
  "contract-approval-rules": "Approval Rules & Delegates",
  "contract-changes": "Changes After Signing",
  "contract-detail": "Contract Card",
  "contract-documents": "Documents & Money",
  "contract-ending": "Renewal & Ending",
  "contract-new-person": "Contract with a Person",
  "contract-from-word": "Your Contract from Word",
  "contract-signing": "Signing",
  "contract-template-word": "Template from Word",
  "contract-milestones": "Deadlines & Obligations",
  "contract-new": "New Contract",
  "contract-lifecycle": "Contract Lifecycle",
  "contract-request": "Contract Request",
  "contract-templates": "Contract Templates",
  "email-log": "Email Log",
  "email-templates": "Email Templates",
  finance: "Finance Panel",
  "finance-cycle-client": "In Short: From Invoice to Money",
  "finance-cycle-supplier": "A Supplier: From Bill to Payment",
  "finance-receivables": "Accounts Receivable",
  "finance-bills": "Accounts Payable",
  "finance-payment-orders": "The Director's Consent",
  "finance-bank": "The Bank Statement",
  "finance-bank-many": "One Transfer, Several Invoices",
  "finance-funds": "Designated Funds",
  "finance-e-qaime": "E-qaimə: Answer, Pay, Check",
  "finance-e-qaime-send": "Sending an e-Qaimə From an Invoice",
  "finance-e-qaime-install": "Installing the Extension, Step by Step",
  "finance-e-qaime-auto": "Invoices That Refresh by Themselves",
  "finance-whatsapp": "Payment Reminders in WhatsApp",
  "finance-recurring": "The Same Invoice Every Month",
  "finance-reconcile": "Checking the Accounts With Customers",
  "finance-forecast": "Cash Flow Forecast",
  "finance-what-if": "What If…",
  "finance-letter": "Monday's Letter",
  "finance-expenses": "Expense Check",
  "finance-discount": "The Price of a Discount",
  "warehouse-profit": "Profit by Product",
  "forecast-snapshots": "Forecast Snapshots",
  "forecast-velocity": "Forecast Velocity",
  "forecast-waterfall": "Forecast Waterfall",
  "finance-settings": "Finance settings",
  "inbox-ai-agent": "AI Agent: Price Questions",
  "inbox-ai-memory": "AI Remembers the Customer",
  "inbox-unanswered-alert": "Unanswered Customer Alert",
  "inbox-silent-customers": "Silent Customers",
  events: "Create an Event and Invite Guests",
  "events-registration": "How a Guest Signs Up",
  "events-report": "Who Came and What It Brought",
  contacts: "The List of Your Contacts",
  "social-monitoring": "What Is Written About Your Brand",
  "social-monitoring-findings": "Findings: Decide on a Post",
  "social-monitoring-brands": "Brands: Whom We Look for and Where",
  "social-monitoring-report": "Report: PDF and a Weekly Letter",
  "social-monitoring-settings": "Settings: Who Is Told",
  analytics: "The Company's Figures",
  "kpi-arena": "The KPI Arena",
  reports: "The Sales Report",
  "report-builder": "Build a Report Step by Step",
  "report-builder-table": "Save a Report and Build a Table",
  "contact-card": "The Client's Card",
  leads: "The Leads Board",
  "lead-card": "The Lead's Card: from a Call to a Deal",
  surveys: "Create a Survey",
  "surveys-send": "Send a Survey to Clients",
  "survey-answers": "Read the Answers and Call the Unhappy",
  "inbox-materials": "Materials",
  "inbox-automation": "Inbox Automation",
  "lead-rules": "Lead Rules",
  "loyalty-builder": "Loyalty Builder",
  "loyalty-campaigns": "Set a Campaign Up",
  "loyalty-campaigns-prices": "Who Sells at What Price",
  "loyalty-campaigns-prizes": "Hand a Prize Over",
  "loyalty-campaigns-receipts": "Receipts Left to You",
  "loyalty-campaigns-rules": "Results & Changing the Rules",
  "loyalty-campaigns-shopper": "How a Shopper Sends a Receipt",
  "loyalty-card": "How a Customer Gets the Card",
  "loyalty-dashboard": "Loyalty Dashboard",
  "loyalty-earn-rules": "What Earns Points",
  "loyalty-pos": "Loyalty POS",
  "loyalty-promo-codes": "Loyalty Promo Codes",
  "loyalty-tiers": "Loyalty Tiers",
  "meetings-clients": "Meetings · Clients",
  "meetings-services": "Meetings · Services",
  "meetings-team": "Meetings · Team",
  "meetings-whatsapp": "Meetings · WhatsApp",
  "mtm-activity": "MTM Activity",
  "mtm-agents": "MTM Agents",
  "mtm-alerts": "MTM Alerts",
  "mtm-analytics": "MTM Analytics",
  "mtm-customers": "MTM Customers",
  "mtm-leaderboard": "MTM Leaderboard",
  "mtm-map": "MTM Map",
  "mtm-overview": "MTM Overview",
  "mtm-photos": "MTM Photos",
  "mtm-planograms": "MTM Planograms",
  "mtm-merchandising": "MTM Merchandising",
  "mtm-setup": "Module Setup",
  "mtm-reports": "MTM Reports",
  "mtm-routes": "MTM Routes",
  "mtm-settings": "MTM Settings",
  "mtm-tasks": "MTM Tasks",
  "mtm-visits": "MTM Visits",
  "procurement-auctions": "Procurement · Auction",
  "procurement-budgets": "Procurement · Budgets",
  "procurement-orders": "Procurement · Orders",
  "procurement-panel": "Procurement · Panel",
  "procurement-reports": "Procurement · Reports",
  "procurement-settings": "Procurement · Approval Limits",
  "procurement-supplier-card": "Procurement · Supplier Card",
  "procurement-suppliers": "Procurement · Suppliers",
  "procurement-tenders": "Procurement · Tenders",
  "procurement-info": "Procurement · Ask before you buy",
  "sales-forecast-settings": "Sales Forecast Settings",
  "settings-voip": "Settings VoIP",
  "signatures-everyone": "Templates & a Copy for Everyone",
  "all-modules": "All Modules",
  "settings-roles": "Roles and Access",
  davinci: "Da Vinci",
  "mcp-connect-company": "MCP Connect: The Company Through Claude",
  "record-discussion": "Discussion on a Card",
  "personnel-start": "Personnel · Where to Start",
  "personnel-time": "Personnel · Time on the Employee's Phone",
  "personnel-door": "Personnel · The QR at the Door",
  "personnel-shifts": "Personnel · Shifts",
  "personnel-company": "Personnel · Company Details",
  "personnel-leave": "Personnel · Leave",
  "personnel-dossier": "Personnel · The Personal File",
  "personnel-kabinet": "Personnel · My Kabinet",
  "personnel-documents": "Personnel · Documents",
  "personnel-announcements": "Personnel · Announcements and Birthdays",
  "personnel-today": "Personnel · Today",
  "personnel-timesheet": "Personnel · Timesheet",
  "personnel-people": "Personnel · Employees",
  "personnel-files": "Personnel · Personal Files",
  "personnel-hiring": "Personnel · Vacancies",
  "personnel-positions": "Personnel · Positions and Pay",
  "personnel-explanations": "Personnel · Explanations",
  "personnel-analytics": "Personnel · Analytics",
  "personnel-reports": "Personnel · Reports",
  "personnel-settings": "Personnel · Settings",
  "personnel-certificates": "Personnel · Certificates",
  "personnel-payroll": "Personnel · Pay",
  "personnel-property": "Personnel · Company Property",
  "personnel-leaving": "Personnel · Leaving",
  tickets: "Requests: Who Is Waiting for an Answer",
  "ticket-detail": "A Request's Card: Answer and Solve",
  complaints: "Complaints: the Most Dangerous First",
  "knowledge-base": "The Knowledge Base & the Customer Portal",
  "skill-routing": "Who Does What",
  "sla-policies": "When We Answer the Customer",
  "voip-insights": "Conversation Intelligence",
  "voip-insights-call": "A Call's Card",
  "voip-insights-people": "Operators & the Quality Checklist",
  "web-to-lead": "Web to Lead",
  "whatsapp-business-calls": "WhatsApp Business Calling",
}

function versionHelpVideoAsset(src: string) {
  return `${src}?v=${HELP_VIDEO_ASSET_VERSION}`
}

export function normalizeHelpVideoLocale(raw: string): HelpVideoLocale {
  return raw === "az" || raw === "en" || raw === "ru" ? raw : "en"
}

export function getHelpVideoForPath(
  pathname: string | null,
  locale: HelpVideoLocale
): HelpVideoEntry | null {
  return resolveHelpVideoRouteEntry(pathname, (entry) => isHelpVideoAvailable(entry, locale))
}

/**
 * Route → registry entry, ignoring whether the asset was recorded. Only the
 * registry-coverage tests want this; product code must go through
 * getHelpVideoForPath so an unrecorded section never advertises a card.
 */
export function resolveHelpVideoRouteEntry(
  pathname: string | null,
  isEligible: (entry: HelpVideoEntry) => boolean = () => true
): HelpVideoEntry | null {
  if (!pathname) return null
  const cleanPath = pathname.split("?")[0]?.replace(/\/$/, "") || "/"
  if (isHelpVideoPathBlocked(cleanPath)) return null

  const matches = HELP_VIDEO_ENTRIES_BY_ROUTE.filter((entry) =>
    entry.routes.some((route) =>
      // "/base/*" matches only SUB-paths of /base (e.g. a detail page
      // /deals/<id>) but NOT /base itself — so a detail guide can differ from
      // the list guide. Longest-route-first sort makes "/deals/*" win over
      // "/deals" for /deals/<id>, while "/deals" still wins for /deals.
      route.endsWith("/*")
        ? cleanPath.startsWith(`${route.slice(0, -2)}/`)
        : cleanPath === route || cleanPath.startsWith(`${route}/`)
    )
  )

  // A screen that declares its own route owns it, recorded or not. Filtering by
  // eligibility first left the parent's prefix match standing: /meetings/whatsapp
  // is registered but unrecorded, so «Video dərslik» offered the four-minute
  // tour of /meetings instead — the very thing splitting the section into four
  // screens was meant to end (owner, 2026-11-10). Silence is the honest answer
  // until that screen has its own film.
  // Two films may own one screen: the first recorded in this language opens it.
  const own = matches.filter((entry) => entry.routes.includes(cleanPath))
  if (own.length > 0) return own.find(isEligible) ?? null

  // The same holds for a screen's own sub-pages: /contracts/counterparties/company/<id> is the counterparties'
  // screen, not a contract — before 2026-12-04 «/contracts/*» answered for it and for /contracts/requisites with the
  // contract card's film. The most specific route that matches decides; a plain (not «/*») route owns its subtree.
  const deepest = mostSpecificMatch(matches, cleanPath)
  if (deepest && !deepest.route.endsWith("/*")) return isEligible(deepest.entry) ? deepest.entry : null

  // The route that matched decides, not the longest one the entry has: «contacts» also owns /contacts/segments, and by that
  // length it stood before the card's own «/contacts/*».
  const matched = (entry: HelpVideoEntry) => Math.max(...entry.routes.filter((route) => routeMatches(route, cleanPath)).map((route) => route.length))
  return [...matches].sort((a, b) => matched(b) - matched(a)).find(isEligible) ?? null
}

function routeMatches(route: string, path: string): boolean {
  return route.endsWith("/*") ? path.startsWith(`${route.slice(0, -2)}/`) : path === route || path.startsWith(`${route}/`)
}

/** Of the matching entries, the one whose matching route is the longest — the screen the path is deepest inside. */
function mostSpecificMatch(matches: readonly HelpVideoEntry[], path: string): { entry: HelpVideoEntry; route: string } | null {
  let best: { entry: HelpVideoEntry; route: string; depth: number } | null = null
  for (const entry of matches) {
    for (const route of entry.routes) {
      if (!routeMatches(route, path)) continue
      const depth = route.endsWith("/*") ? route.length - 2 : route.length
      // On a tie the «/*» route wins: it asks for a sub-page, so it is the narrower of the two.
      if (!best || depth > best.depth || (depth === best.depth && route.endsWith("/*"))) best = { entry, route, depth }
    }
  }
  return best
}

export function getHelpVideoForSlug(
  slug: HelpSlug | string,
  locale: HelpVideoLocale
): HelpVideoEntry | null {
  const entry =
    HELP_VIDEO_ENTRIES.find(
      (entry) => entry.slug === slug || entry.helpSlugs?.includes(slug as HelpSlug)
    ) ?? null

  return entry && isHelpVideoAvailable(entry, locale) ? entry : null
}

/**
 * What «Video» in a screen's help opens: the screen's own film, else the first recorded one of its list. The dashboard
 * has no film of its own, and until 2026-12-27 its list could not be opened from anywhere.
 */
export function getHelpVideoForHelp(slug: HelpSlug | string, locale: HelpVideoLocale): HelpVideoEntry | null {
  const own = getHelpVideoForSlug(slug, locale)
  if (own) return own
  const screen = HELP_VIDEO_ENTRIES.find((entry) => entry.slug === slug || entry.helpSlugs?.includes(slug as HelpSlug))
  for (const film of screen?.more ?? []) {
    const entry = getHelpVideoForSlug(film, locale)
    if (entry) return entry
  }
  return null
}

/**
 * The films of the screen a film belongs to, in order — the screen's own film, then its `more` — of those recorded in
 * this language. A film that is no screen's and has no list is a list of one.
 */
export function getHelpVideoPlaylist(
  entry: HelpVideoEntry,
  locale: HelpVideoLocale,
  screen?: HelpVideoEntry | null,
): HelpVideoEntry[] {
  // The screen the person is on keeps its list when the film is in it; otherwise the film's own screen's list — never a
  // module's whole path (`tour`), which a film is only a guest of.
  const home = entry.more ? entry : HELP_VIDEO_ENTRIES.find((other) => !other.tour && other.more?.includes(entry.slug)) ?? entry
  const head = screen?.more && (screen.slug === entry.slug || screen.more.includes(entry.slug)) ? screen : home
  return [head.slug, ...(head.more ?? [])]
    .map((slug) => HELP_VIDEO_ENTRIES.find((other) => other.slug === slug))
    .filter((film): film is HelpVideoEntry => Boolean(film && isHelpVideoAvailable(film, locale)))
}

export function getHelpVideoAsset(entry: HelpVideoEntry, locale: HelpVideoLocale) {
  if (!isHelpVideoAvailable(entry, locale)) {
    throw new Error(`Help video ${entry.slug}.${locale} has no recorded asset`)
  }

  const encodedName = encodeURIComponent(`${entry.slug}.${locale}`)

  return {
    videoSrc: versionHelpVideoAsset(`${HELP_VIDEO_BASE_PATH}/${encodedName}.VOICE.mp4`),
    posterSrc: versionHelpVideoAsset(`${HELP_VIDEO_BASE_PATH}/${encodedName}.poster.jpg`),
  }
}

export function isHelpVideoBlockedByVoiceover(slug: string) {
  return HELP_VIDEO_BLOCKED_LOCAL_TTS_SLUGS.has(slug)
}

/**
 * A section offers a video only when the recorded asset for THIS locale really
 * ships (see video-availability.generated.ts). The registry above lists every
 * CRM section so a future recording is a drop-in, but advertising a card for a
 * slug with no file just 404s the <video> and shows "not uploaded yet" — the
 * bug this gate exists to prevent.
 */
/** Whole seconds of the film in this language, when the master was on disk at the last `help-video:sync`; else null. */
export function getHelpVideoDurationSeconds(entry: HelpVideoEntry, locale: HelpVideoLocale): number | null {
  return HELP_VIDEO_DURATIONS[`${entry.slug}.${locale}`] ?? null
}

export function isHelpVideoAvailable(entry: HelpVideoEntry, locale: HelpVideoLocale) {
  if (isHelpVideoBlockedByVoiceover(entry.slug)) return false
  return HELP_VIDEO_AVAILABILITY[entry.slug]?.includes(locale) ?? false
}

/** Screens whose film is not recorded yet: the film of the section around them would be offered under their name. Taken out with the film. */
const PATHS_AWAITING_A_FILM: readonly string[] = ["/mtm/setup", "/mtm/attendance/people/emas"]
function isHelpVideoPathBlocked(pathname: string) {
  return PATHS_AWAITING_A_FILM.some((path) => pathname === path || pathname.startsWith(`${path}/`)) || HELP_VIDEO_ENTRIES.some(
    (entry) =>
      isHelpVideoBlockedByVoiceover(entry.slug) &&
      entry.routes.some((route) => pathname === route || pathname.startsWith(`${route}/`))
  )
}

/**
 * A film's title in the screen's language, where it has one. The titles above are English, and an Azerbaijani team saw
 * «Contract Card» over its contract (prod walk 2026-12-04). The contracts films have their own words; the rest keep the
 * English title until theirs are written.
 */
const HELP_VIDEO_TITLES_LOCAL: Record<string, Partial<Record<HelpVideoLocale, string>>> = {
  // «Marşrut & Sahə» by the names of its menu (audit 2026-12-28: «MTM Planograms» on an Azerbaijani screen).
  "mtm-activity": { az: "Fəaliyyət jurnalı", ru: "Журнал активности" },
  "mtm-agents": { az: "Agentlər", ru: "Агенты" },
  "mtm-alerts": { az: "Xəbərdarlıqlar", ru: "Оповещения" },
  "mtm-analytics": { az: "Analitika", ru: "Аналитика" },
  "mtm-customers": { az: "Müəssisələr", ru: "Учреждения" },
  "mtm-leaderboard": { az: "Reytinq", ru: "Рейтинг" },
  "mtm-map": { az: "Canlı xəritə", ru: "Живая карта" },
  "mtm-overview": { az: "Panel", ru: "Панель" },
  "mtm-photos": { az: "Fotolar", ru: "Фотографии" },
  "mtm-planograms": { az: "Planoqram", ru: "Планограмма" },
  "mtm-merchandising": { az: "Merçendayzinq", ru: "Мерчендайзинг" },
  "mtm-setup": { az: "Modulun qurulması", ru: "Настройка модуля" },
  "mtm-reports": { az: "Hesabatlar", ru: "Отчёты" },
  "mtm-routes": { az: "Marşrutlar", ru: "Маршруты" },
  "mtm-settings": { az: "Parametrlər", ru: "Настройки" },
  "mtm-tasks": { az: "Tapşırıqlar", ru: "Полевые задачи" },
  "mtm-visits": { az: "Vizitlər", ru: "Визиты" },
  "finance-forecast": { az: "Pul axını proqnozu", ru: "Прогноз денежного потока" },
  "finance-what-if": { az: "Nə olar, əgər…", ru: "Что будет, если…" },
  "finance-letter": { az: "Bazar ertəsi məktubu", ru: "Письмо по понедельникам" },
  "finance-expenses": { az: "Xərclərə nəzər", ru: "Проверка расходов" },
  "finance-discount": { az: "Endirimin qiyməti", ru: "Цена скидки" },
  "warehouse-profit": { az: "Məhsul üzrə qazanc", ru: "Прибыль по товарам" },
  "boards-my-time": { az: "Vaxtım", ru: "Моё время" },
  contracts: { az: "Müqavilələr", ru: "Договоры" },
  "contract-new": { az: "Yeni müqavilə", ru: "Новый договор" },
  "contract-detail": { az: "Müqavilə kartı", ru: "Карточка договора" },
  "contract-milestones": { az: "Müddətlər və öhdəliklər", ru: "Сроки и обязательства" },
  "contract-templates": { az: "Müqavilə şablonları", ru: "Шаблоны договоров" },
  "contract-lifecycle": { az: "Müqavilənin həyat dövrü", ru: "Жизненный цикл договора" },
  "contract-request": { az: "Müqavilə sorğusu", ru: "Заявка на договор" },
  "contract-analytics": { az: "Müqavilə analitikası", ru: "Аналитика договоров" },
  "contract-counterparties": { az: "Qarşı tərəflər", ru: "Контрагенты" },
  "contract-requisites": { az: "Bizim rekvizitlər", ru: "Наши реквизиты" },
  "contract-new-person": { az: "Fiziki şəxslə müqavilə", ru: "Договор с физлицом" },
  "loyalty-campaigns": { az: "Kampaniya qurmaq", ru: "Создать кампанию" },
  "loyalty-campaigns-shopper": { az: "Alıcı qəbzi necə göndərir", ru: "Как покупатель отправляет чек" },
  "loyalty-campaigns-receipts": { az: "Mübahisəli qəbzlər", ru: "Спорные чеки" },
  "loyalty-campaigns-prizes": { az: "Hədiyyəni təhvil vermək", ru: "Выдача приза" },
  "loyalty-campaigns-prices": { az: "Kim neçəyə satır", ru: "Кто почём продаёт" },
  "loyalty-campaigns-rules": { az: "Nəticələr və qaydaların dəyişməsi", ru: "Результаты и изменение правил" },
  "loyalty-card": { az: "Müştəri kartı necə alır", ru: "Как клиент получает карту" },
  "contract-from-word": { az: "Hazır müqavilə Word faylından", ru: "Свой договор из Word" },
  "contract-signing": { az: "İmza", ru: "Подпись" },
  "contract-documents": { az: "Sənədlər və pul", ru: "Документы и деньги" },
  "contract-changes": { az: "İmzadan sonra dəyişikliklər", ru: "Изменения после подписи" },
  "contract-ending": { az: "Uzadılma və müqavilənin sonu", ru: "Продление и конец договора" },
  "contract-template-word": { az: "Word faylından şablon", ru: "Шаблон из Word" },
  "intake-forms": { az: "Qəbul formaları", ru: "Формы заявок" },
  "contract-approval-rules": { az: "Razılaşdırma qaydaları", ru: "Правила согласования" },
  tickets: { az: "Müraciətlər: kim cavab gözləyir", ru: "Обращения: кто ждёт ответа" },
  "ticket-detail": { az: "Müraciətin kartı: cavab və həll", ru: "Карточка обращения: ответ и решение" },
  complaints: { az: "Şikayətlər: ən təhlükəlisi birinci", ru: "Жалобы: самая опасная первой" },
  "knowledge-base": { az: "Bilik bazası və müştəri portalı", ru: "База знаний и портал клиента" },
  "skill-routing": { az: "Kim nəyə baxır", ru: "Кто чем занимается" },
  "sla-policies": { az: "Müştəriyə nə vaxt cavab veririk", ru: "Когда мы отвечаем клиенту" },
  quotes: { az: "Kommersiya təklifləri", ru: "Коммерческие предложения" },
  deals: { az: "Sövdələşmələr", ru: "Сделки" },
  "deal-detail": { az: "Sövdələşmənin səhifəsi", ru: "Страница сделки" },
  pipelines: { az: "Satış mərhələləri", ru: "Воронки" },
  "custom-fields": { az: "Xüsusi sahələr", ru: "Пользовательские поля" },
  "deal-naming": { az: "Sövdələşmənin kodu və adı", ru: "Код и название сделки" },
  sequences: { az: "Satış ssenariləri", ru: "Сценарии продаж" },
  signatures: { az: "İmzalar", ru: "Подписи" },
  "signatures-everyone": { az: "Şablon və hərəyə öz nüsxəsi", ru: "Шаблон и каждому свой экземпляр" },
  requests: { az: "Sorğular", ru: "Заявки" },
  "all-modules": { az: "Bütün modullar", ru: "Все модули" },
  "settings-roles": { az: "Rollar və giriş", ru: "Роли и доступ" },
  davinci: { az: "Da Vinci", ru: "Da Vinci" },
  "mcp-connect-company": { az: "MCP Connect: Claude ilə şirkət işi", ru: "MCP Connect: работа компании через Claude" },
  "record-discussion": { az: "Müzakirə", ru: "Обсуждение" },
  "voip-insights": { az: "Söhbət analitikası", ru: "AI-аналитика звонков" },
  "inbox-ai-agent": { az: "AI agent: qiymət sualları", ru: "AI agent: вопросы о цене" },
  "inbox-ai-memory": { az: "AI müştərini xatırlayır", ru: "ИИ помнит клиента" },
  "inbox-unanswered-alert": { az: "Cavabsız müştəri xəbərdarlığı", ru: "Оповещение о клиенте без ответа" },
  "inbox-silent-customers": { az: "Susan müştərilər", ru: "Молчащие клиенты" },
  events: { az: "Tədbir qurmaq və qonaq çağırmaq", ru: "Создать мероприятие и позвать гостей" },
  "events-registration": { az: "Qonaq necə yazılır", ru: "Как записывается гость" },
  "events-report": { az: "Kim gəldi və nə qazandıq", ru: "Кто пришёл и что это принесло" },
  contacts: { az: "Müştərilərin siyahısı", ru: "Список клиентов" },
  "social-monitoring": { az: "Panel: brendiniz haqqında nə yazırlar", ru: "Панель: что пишут о вашем бренде" },
  "social-monitoring-findings": { az: "Tapıntılar: yazıya qərar vermək", ru: "Находки: что делать с записью" },
  "social-monitoring-brands": { az: "Brendlər: kimi və harada axtarırıq", ru: "Бренды: кого и где ищем" },
  "social-monitoring-report": { az: "Hesabat: PDF və həftəlik məktub", ru: "Отчёт: PDF и письмо раз в неделю" },
  "social-monitoring-settings": { az: "Parametrlər: kimə xəbər getsin", ru: "Настройки: кому сообщать" },
  analytics: { az: "Şirkətin göstəriciləri", ru: "Показатели компании" },
  "kpi-arena": { az: "KPI Arena", ru: "KPI-арена" },
  reports: { az: "Satış hesabatı", ru: "Отчёт по продажам" },
  "report-builder": { az: "Hesabatı addımlarla qurmaq", ru: "Собрать отчёт по шагам" },
  "report-builder-table": { az: "Hesabatı saxlamaq və cədvəl qurmaq", ru: "Сохранить отчёт и собрать таблицу" },
  "contact-card": { az: "Müştərinin kartı", ru: "Карточка клиента" },
  leads: { az: "Lidlər lövhəsi", ru: "Доска лидов" },
  "lead-card": { az: "Lidin kartı: zəngdən sövdələşməyə", ru: "Карточка лида: от звонка до сделки" },
  surveys: { az: "Sorğu yaratmaq", ru: "Создать опрос" },
  "surveys-send": { az: "Sorğunu müştərilərə göndərmək", ru: "Отправить опрос клиентам" },
  "survey-answers": { az: "Cavabları oxumaq və zəng etmək", ru: "Читать ответы и звонить недовольным" },
  "inbox-materials": { az: "Materiallar", ru: "Материалы" },
  "voip-insights-call": { az: "Zəngin kartı", ru: "Карточка звонка" },
  "voip-insights-people": { az: "Operatorlar və keyfiyyət siyahısı", ru: "Операторы и чек-лист" },
  "personnel-start": { az: "Haradan başlamalı", ru: "С чего начать" },
  "personnel-time": { az: "Time: əməkdaşın telefonu", ru: "Time: телефон сотрудника" },
  "personnel-door": { az: "Girişdə QR", ru: "QR на входе" },
  "personnel-shifts": { az: "Növbələr", ru: "Смены" },
  "personnel-company": { az: "Şirkət məlumatları", ru: "Данные компании" },
  "personnel-leave": { az: "Məzuniyyətlər", ru: "Отпуска" },
  "personnel-dossier": { az: "Şəxsi iş", ru: "Личное дело" },
  "personnel-kabinet": { az: "Kabinetim", ru: "Кабинет сотрудника" },
  "personnel-documents": { az: "Sənədlər", ru: "Документы" },
  "personnel-announcements": { az: "Elanlar və ad günləri", ru: "Объявления и дни рождения" },
  "personnel-today": { az: "Bu gün", ru: "Сегодня" },
  "personnel-timesheet": { az: "Tabel", ru: "Табель" },
  "personnel-people": { az: "Əməkdaşlar", ru: "Сотрудники" },
  "personnel-files": { az: "Şəxsi işlər", ru: "Личные дела" },
  "personnel-hiring": { az: "Vakansiyalar", ru: "Вакансии" },
  "personnel-positions": { az: "Vəzifələr və maaş", ru: "Должности и оклад" },
  "personnel-explanations": { az: "İzahatlar", ru: "Объяснительные" },
  "personnel-analytics": { az: "Analitika: şirkətin insanları", ru: "Аналитика: люди компании" },
  "personnel-reports": { az: "Hesabatlar", ru: "Отчёты" },
  "personnel-settings": { az: "Parametrlər", ru: "Настройки" },
  "personnel-certificates": { az: "Arayışlar", ru: "Справки" },
  "personnel-payroll": { az: "Əmək haqqı", ru: "Зарплата" },
  "personnel-property": { az: "Əmlak", ru: "Имущество" },
  "personnel-leaving": { az: "İşdən çıxma", ru: "Увольнение" },
  "loyalty-builder": { az: "Loyallıq konstruktoru", ru: "Конструктор лояльности" },
  "loyalty-dashboard": { az: "Loyallıq paneli", ru: "Панель лояльности" },
  "loyalty-tiers": { az: "Loyallıq səviyyələri", ru: "Уровни лояльности" },
  "loyalty-earn-rules": { az: "Xallar nəyə görə verilir", ru: "За что дают баллы" },
  "loyalty-promo-codes": { az: "Promo kodlar", ru: "Промокоды" },
  "loyalty-pos": { az: "Loyallıq kassası", ru: "Касса лояльности" },
  invoices: { az: "Müştəriyə hesab yazmaq", ru: "Счёт клиенту" },
  warehouse: { az: "Anbar necə işləyir", ru: "Как работает «Склад»" },
  "warehouse-start": { az: "Anbar uçotuna başlayırıq", ru: "Начинаем складской учёт" },
  "warehouse-receipts": { az: "Malı qəbul edirik", ru: "Принимаем товар" },
  "warehouse-sales": { az: "Malı satırıq", ru: "Продаём товар" },
  "invoice-shipment": { az: "Hesabdan yükləməyə", ru: "От счёта к отгрузке" },
  "warehouse-transfers": { az: "Anbardan anbara", ru: "Со склада на склад" },
  "warehouse-stocktaking": { az: "Sayım: çatmayan və artıq mal", ru: "Инвентаризация: недостача и излишек" },
  "warehouse-own-use": { az: "Öz ehtiyacımız və silinmə", ru: "Свои нужды и списание" },
  "warehouse-documents": { az: "Sənədlər: tapmaq və düzəltmək", ru: "Документы: найти и исправить" },
  "warehouse-reports": { az: "Qalıqlar və hesabatlar", ru: "Остатки и отчёты" },
  "warehouse-nomenclature": { az: "Nomenklatura", ru: "Номенклатура" },
  "warehouse-directories": { az: "Anbarlar və şirkətlər", ru: "Склады и компании" },
  accounting: { az: "Mühasibat uçotu: haradan başlamaq", ru: "Бухгалтерия: с чего начать" },
  "accounting-policy": { az: "Uçot siyasəti və vergilər", ru: "Учётная политика и налоги" },
  "accounting-chart": { az: "Hesablar planı", ru: "План счетов" },
  "accounting-eqaime": { az: "E-qaimə nömrələri", ru: "Номера e-qaimə" },
  "accounting-start": { az: "Köhnə proqramdan keçid: başlanğıc qalıqlar", ru: "Переход с прежней программы: остатки на начало" },
  "accounting-opening-currency": { az: "Valyutada başlanğıc qalıqlar", ru: "Остатки на начало в валюте" },
  "accounting-bank": { az: "Pul gəldi, pul getdi", ru: "Деньги пришли, деньги ушли" },
  "accounting-statement": { az: "Bank çıxarışını yüklə", ru: "Загрузить выписку банка" },
  "accounting-debts": { az: "Debitor və kreditor borcları", ru: "Дебиторская и кредиторская задолженность" },
  "accounting-vat": { az: "Ayın ƏDV-si", ru: "НДС за месяц" },
  "accounting-entries": { az: "Sənəd uçotda nə yazıb?", ru: "Что документ записал в учёт?" },
  "accounting-reports": { az: "Hesabatlar: sualı seçin", ru: "Отчёты: выберите вопрос" },
  "accounting-receive": { az: "Malı e-qaimə ilə qəbul edirik", ru: "Принимаем товар по e-qaimə" },
  "accounting-returns": { az: "Mal geri qayıdıb, qiymət dəyişib", ru: "Товар вернули, цена изменилась" },
  "accounting-month": { az: "Ayı bağlayırıq", ru: "Закрываем месяц" },
  "accounting-month-open": { az: "Bağlı ayda səhv tapdıq", ru: "Нашли ошибку в закрытом месяце" },
  "accounting-compare": { az: "Ayı köhnə proqramla tutuşdururuq", ru: "Сверяем месяц с прежней программой" },
  "accounting-express": { az: "Ekspress-yoxlama: uçotda hər şey qaydasındadırmı?", ru: "Экспресс-проверка: всё ли в порядке в учёте?" },
  "accounting-people": { az: "Kim nə edir: hüquqlar", ru: "Кто что делает: права" },
  "warehouse-supply": { az: "Minimum qalıqlar", ru: "Минимальные остатки" },
  "warehouse-labels": { az: "Ştrixkodlar və etiketlər", ru: "Штрихкоды и этикетки" },
  "warehouse-reserved": { az: "Malı müştəri üçün saxlayırıq", ru: "Откладываем товар для клиента" },
  "warehouse-prices": { az: "Qiymətlər: topdan və pərakəndə", ru: "Цены: опт и розница" },
  "warehouse-production": { az: "İstehsaldan anbara", ru: "Из цеха на склад" },
  "warehouse-output-cost": { az: "Hər məhsul neçəyə başa gəlib?", ru: "Во что обошлось каждое изделие?" },
  "personnel-wages": { az: "Maaş uçotda", ru: "Зарплата в учёте" },
  "accounting-assets": { az: "Əsas vəsaitlər və köhnəlmə", ru: "Основные средства и износ" },
  "accounting-accountable": { az: "Əməkdaşlarda pul", ru: "Деньги у сотрудников" },
  "accounting-currency": { az: "Valyuta", ru: "Валюта" },
  "accounting-landed": { az: "Gömrük və daşınma malın qiymətində", ru: "Таможня и доставка в цене товара" },
  "accounting-profit": { az: "Mənfəət və vergi", ru: "Прибыль и налог" },
  "accounting-forms": { az: "Balans və mənfəət", ru: "Баланс и прибыль" },
  "accounting-vat-deposit": { az: "Bir ödəniş, iki hesab: ƏDV depoziti", ru: "Один платёж, два счёта: депозит НДС" },
  "accounting-no-vat": { az: "ƏDV ödəməyən şirkət", ru: "Компания, которая НДС не платит" },
  finance: { az: "Maliyyə paneli", ru: "Панель финансов" },
  "finance-cycle-client": { az: "Qısa icmal: hesabdan pula qədər", ru: "Коротко: от счёта до денег" },
  "finance-cycle-supplier": { az: "Təchizatçı: hesabdan ödənişə qədər", ru: "Поставщик: от счёта до оплаты" },
  "finance-receivables": { az: "Debitor borcları", ru: "Дебиторская задолженность" },
  "finance-bills": { az: "Kreditor borcları", ru: "Кредиторская задолженность" },
  "finance-payment-orders": { az: "Rəhbərin razılığı", ru: "Согласие руководителя" },
  "finance-bank": { az: "Bank çıxarışı", ru: "Выписка банка" },
  "finance-bank-many": { az: "Bir köçürmə, bir neçə hesab", ru: "Один перевод за несколько счетов" },
  "finance-funds": { az: "Məqsədli fondlar", ru: "Целевые фонды" },
  "finance-e-qaime": { az: "E-qaimə: cavab, ödəniş, yoxlama", ru: "E-qaimə: ответ, оплата, проверка" },
  "finance-e-qaime-send": { az: "Hesabdan e-qaimə göndərmək", ru: "Отправить e-qaimə из счёта" },
  // «Təchizat» by the names of its menu (owner 2026-12-29: «Procurement · Suppliers» on an Azerbaijani screen).
  "procurement-panel": { az: "Panel: günə nədən başlamaq", ru: "Панель: с чего начать день" },
  "procurement-budgets": { az: "Şöbələrin büdcəsi", ru: "Бюджеты отделов" },
  "procurement-info": { az: "Almazdan əvvəl sual verin", ru: "Спросите до закупки" },
  "procurement-tenders": { az: "Tender: qiymətlər qapalı zərfdə", ru: "Тендер: цены в закрытых конвертах" },
  "procurement-auctions": { az: "Auksion: qiymət gözünüzün qabağında düşür", ru: "Аукцион: цена падает на глазах" },
  "procurement-supplier-card": { az: "Təchizatçının kartı", ru: "Карточка поставщика" },
  "procurement": { az: "Satınalma sorğuları", ru: "Заявки на закупку" },
  "procurement-orders": { az: "Təchizatçı sifarişləri", ru: "Заказы поставщикам" },
  "procurement-reports": { az: "Təchizat hesabatları", ru: "Отчёты по закупкам" },
  "procurement-settings": { az: "Təsdiq limitləri", ru: "Лимиты согласования" },
  "procurement-suppliers": { az: "Təchizatçılar", ru: "Поставщики" },
  "finance-e-qaime-auto": { az: "Qaimələr özü yenilənir", ru: "Накладные обновляются сами" },
  "finance-e-qaime-install": { az: "Genişlənməni quraşdırmaq: addım-addım", ru: "Установить расширение: шаг за шагом" },
  "finance-whatsapp": { az: "WhatsApp ilə ödəniş xatırlatmaları", ru: "Напоминания об оплате в WhatsApp" },
  "finance-settings": { az: "Maliyyə parametrləri", ru: "Настройки финансов" },
  "finance-recurring": { az: "Hər ay eyni hesab", ru: "Один и тот же счёт каждый месяц" },
  "finance-reconcile": { az: "Müştərilərlə üzləşmə", ru: "Сверка с клиентами" },
}

export function formatHelpVideoTitle(slug: string, locale: HelpVideoLocale = "en") {
  const local = locale === "en" ? undefined : HELP_VIDEO_TITLES_LOCAL[slug]?.[locale]
  if (local) return local
  const override = HELP_VIDEO_TITLE_OVERRIDES[slug]
  if (override) return override

  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}
