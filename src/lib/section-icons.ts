/**
 * The picture of every section in «Все модули» (owner 2027-01-01, on a module's
 * sections listed as bare text: «почему эту часть меню сделал без виджетов»; mock
 * `docs/mockups/menu-section-tiles` — «Давай»).
 *
 * Key — the entry's `tKey`, value — a file under `/public/icons`. A drawing the CRM
 * already uses for the same thing is reused, so the bank is one picture in the menu
 * and inside «Бухгалтерия»; what had none was drawn into `icons/sections`.
 * A new menu entry needs a line here: until it has one it carries its module's
 * picture, and `lib-module-wall.test.ts` is red.
 */
export const SECTION_ICONS: Readonly<Record<string, string>> = {
  // CRM
  companies: "warehouse/organization", contacts: "warehouse/party", identityMergeQueue: "sections/merge",
  dashboard: "sections/panel", notifications: "sections/bell", customerInsights: "sections/person-chart",
  // Sales
  leads: "sections/magnet", aiScoring: "sections/gauge", webToLead: "hiring/site", leadRules: "sections/split",
  deals: "sections/deal", sequences: "sections/steps", quotes: "sections/quote", pharmacyPhoneOrders: "warehouse/sale",
  products: "warehouse/documents", pipelines: "sections/stages", dealNaming: "sections/name-tag", salesFields: "sections/fields",
  forecast: "sections/trend", forecastSnapshots: "sections/history", pipelineWaterfall: "sections/waterfall",
  dealVelocity: "documents/waiting", quotas: "cards/want", territories: "sections/territory",
  // Contracts
  contracts: "documents/contract", contractRequestsNav: "kabinet/ask", counterpartiesNav: "warehouse/party",
  intakeFormsNav: "documents/handover", approvalRulesNav: "sections/split", approvalDelegatesNav: "documents/acting",
  contractMilestonesNav: "documents/deadline", contractLifecycle: "sections/cycle", contractAnalyticsNav: "modules/reports",
  contractTemplatesNav: "documents/template", ourRequisitesNav: "file/id-card",
  // Meetings
  bookingWorkspace: "kabinet/tabel", bookingClients: "warehouse/party", bookingServices: "documents/instruction",
  bookingWhatsApp: "documents/whatsapp", bookingTeam: "kabinet/team",
  // Omni-Channel
  inbox: "sections/inbox", inboxCommentsNav: "sections/comment", inboxAnalyticsNav: "modules/reports",
  snippets: "sections/quick-reply", webChatNav: "hiring/site", aiAgentNav: "sections/robot",
  chatbotRulesNav: "sections/auto-reply", inboxMaterialsNav: "kabinet/docs", businessHoursNav: "kabinet/clock",
  // Support
  tickets: "sections/ticket", agentDesktop: "sections/headset", complaints: "documents/reprimand", knowledgeBase: "documents/template",
  ticketCategoriesNav: "accounting/other", macros: "modules/energy", portalUsersNav: "kabinet/account",
  skillRouting: "sections/split", agentCalendar: "kabinet/tabel", supportAiNav: "sections/robot",
  entitlements: "sections/shield", slaPoliciesNav: "kabinet/clock", escalationRules: "sections/bell", entitlementTemplatesNav: "documents/instruction",
  // Calls
  voipCalls: "hiring/call", conversationInsights: "hiring/talk", voip: "modules/settings", callTaskSettings: "file/check",
  // Social monitoring
  socialMonitoringOverview: "sections/panel", socialMonitoringFindings: "sections/search", socialMonitoringClients: "sections/flag",
  socialMonitoringReports: "modules/reports", socialMonitoringSettings: "modules/settings",
  // Marketing
  campaigns: "file/send", segments: "kabinet/team", journeys: "sections/steps", surveys: "cards/mood", events: "modules/meetings",
  // Loyalty
  loyaltyProgram: "sections/trend", loyaltyPos: "accounting/cash", loyaltyCampaigns: "hiring/qr", loyaltyBuilder: "sections/card",
  loyaltyEarnRules: "sections/coins", loyaltyTiers: "documents/thanks", loyaltyPromoCodes: "sections/coupon",
  // Finance
  finance: "sections/panel", financeBank: "accounting/bank", setAside: "sections/piggy", cashForecast: "sections/trend",
  invoices: "accounting/fee", wePay: "accounting/pay", eqaime: "warehouse/eqaime", financeSettingsNav: "modules/settings",
  // Purchasing
  procurementPanel: "sections/panel", procurementRequests: "sections/cart", procurementInfo: "documents/question",
  procurementTenders: "documents/sealed", procurementOrders: "accounting/carriage", procurementSuppliers: "warehouse/party",
  procurementSettings: "kabinet/approvals", procurementBudgets: "sections/piggy", procurementReports: "modules/reports",
  // Production
  manufacturingOrders: "documents/handover", manufacturingMyWork: "accounting/spent-repair", manufacturingSpecs: "sections/layers",
  manufacturingReports: "modules/reports",
  // Warehouse
  warehousePanel: "sections/panel", warehouseEqaime: "warehouse/eqaime", warehouseReceipts: "warehouse/receive", warehouseSales: "warehouse/sale",
  warehouseReturns: "warehouse/reversal", warehouseProduction: "warehouse/production", warehouseRequisitions: "warehouse/own",
  warehouseTransfers: "warehouse/transfer", warehouseSupply: "warehouse/low", warehouseReserved: "warehouse/reserve",
  warehousePrices: "warehouse/price", warehouseLabels: "warehouse/label", warehouseStocktakings: "warehouse/count",
  warehouseSurpluses: "warehouse/surplus", warehouseWriteoffs: "warehouse/writeoff", warehouseOpeningStock: "warehouse/opening",
  warehouseStockReport: "warehouse/stock", warehouseTurnoverReport: "warehouse/turnover", warehouseMovementReport: "accounting/swap",
  warehouseNegativeReport: "warehouse/negative", warehouseCheckReport: "sections/balance", warehouseNomenclature: "warehouse/documents",
  warehouseWarehouses: "accounting/asset-building", warehouseCounterparties: "warehouse/party",
  // Accounting
  accountingPanel: "sections/panel", accountingContracts: "documents/contract", accountingBank: "accounting/bank", accountingCash: "accounting/cash",
  accountingVat: "warehouse/vat", accountingWages: "kabinet/pay", accountingAccountable: "accounting/accountable",
  accountingCurrency: "accounting/currency", accountingLanded: "accounting/customs", accountingAssets: "accounting/asset-machine",
  accountingProfit: "accounting/profit", accountingMonth: "accounting/term", accountingOperations: "warehouse/manual",
  accountingSettings: "modules/settings", accountingReports: "modules/reports", accountingEqaime: "warehouse/eqaime",
  // Cash desk
  posTill: "warehouse/scan", posShift: "accounting/cash",
  // Boards and projects
  boards: "modules/boards", boardsMyTime: "kabinet/clock", taskTemplates: "file/check", projects: "modules/projects",
  // Route & Field
  mtmDashboard: "sections/panel", mtmMap: "sections/map-pin", mtmRoutes: "modules/field", mtmCalendar: "kabinet/tabel",
  mtmVisits: "sections/visit", mtmTasks: "documents/handover", mtmCustomers: "warehouse/organization", mtmContacts: "warehouse/party",
  mtmRequests: "kabinet/ask", mtmProducts: "modules/media", mtmPromotions: "documents/bonus", mtmPlanograms: "warehouse/stock",
  mtmMerch: "accounting/asset-building", mtmAgents: "modules/personnel", mtmOperations: "hiring/talk", mtmAlerts: "warehouse/negative",
  mtmPhotos: "file/camera", mtmAccess: "sections/key", mtmSettings: "modules/settings", mtmAnalytics: "sections/trend",
  mtmReports: "modules/reports", mtmLeaderboard: "modules/kpi", mtmActivity: "sections/history",
  // Personnel
  personnelToday: "kabinet/clock", personnelTimesheet: "kabinet/tabel", personnelLeave: "documents/leave", personnelExplanations: "documents/question",
  personnelPeople: "kabinet/team", personnelPositions: "sections/org-tree", personnelHiring: "documents/hire", personnelPayroll: "kabinet/pay",
  personnelDocuments: "kabinet/sign", personnelProperty: "documents/property", personnelAnnouncements: "kabinet/news",
  personnelAnalytics: "sections/trend", personnelReports: "modules/reports", personnelCompany: "file/id-card", personnelSettings: "modules/settings",
  // Signatures and requests
  requests: "kabinet/approvals", signatures: "kabinet/sign",
  // Analytics
  reports: "sections/trend", productProfit: "accounting/profit", reportBuilder: "modules/reports",
  aiCenter: "modules/davinci", aiActions: "modules/advisor", kpiArena: "modules/kpi", kpiArenaConfig: "modules/settings",
  // HRM
  workforceToday: "kabinet/clock", workforceRequests: "kabinet/approvals", workforceCalendar: "kabinet/tabel", workforceExceptions: "warehouse/negative",
  workforceConfiguration: "modules/settings", workforceTimesheet: "documents/deadline", workforceReports: "modules/reports",
  workforceSiteTransitions: "accounting/swap", workforceEvidence: "sections/history",
  // Industry clouds
  healthPatients: "modules/health", healthEncounters: "modules/meetings", healthCarePlans: "documents/handover", healthProviders: "modules/personnel",
  insurancePolicyholders: "warehouse/party", insurancePolicies: "sections/shield", insuranceClaims: "documents/reprimand", insuranceBeneficiaries: "file/family",
  publicSectorCitizens: "warehouse/party", publicSectorCases: "kabinet/docs", publicSectorLicenses: "documents/certificate", publicSectorGrants: "sections/coins",
  mediaSubscribers: "warehouse/party", mediaContent: "modules/media", mediaAdCampaigns: "modules/marketing",
  energyCustomers: "warehouse/party", energyMetering: "sections/gauge", energyOutages: "warehouse/negative", energyServiceCalls: "accounting/spent-repair",
  // Settings of the organization
  organizationSettings: "warehouse/organization", setupHelper: "modules/advisor", billingSettings: "accounting/spent-debt", marketplace: "modules/module",
  users: "warehouse/party", rolesSettings: "modules/personnel", fieldPermissions: "sections/lock", securitySettings: "sections/shield",
  auditLogSettings: "sections/history", channelsNav: "modules/omni", smtp: "documents/mail", integrations: "sections/plug", apiKeys: "sections/key",
  mcpConnect: "modules/davinci", customDomainsSettings: "sections/globe", aiAutomation: "sections/robot", aiKeys: "sections/ai-key",
  workflows: "sections/steps", workflowTemplates: "documents/instruction", customFieldsSettings: "sections/fields",
  notificationSettings: "sections/bell", dashboardSettings: "sections/panel",
}

/** The file of a section's picture, or null for an entry nobody has drawn yet. */
export function sectionIconSrc(tKey: string): string | null {
  const file = SECTION_ICONS[tKey]
  return file ? `/icons/${file}.svg` : null
}
