import { describe, expect, it } from "vitest"
import {
  formatHelpVideoTitle,
  getHelpVideoAsset,
  getHelpVideoDurationSeconds,
  getHelpVideoForHelp,
  getHelpVideoForPath,
  getHelpVideoForSlug,
  getHelpVideoPlaylist,
  isHelpVideoBlockedByVoiceover,
  resolveHelpVideoRouteEntry,
  type HelpVideoLocale,
} from "@/content/help/video-assets"
import { HELP_VIDEO_AVAILABILITY } from "@/content/help/video-availability.generated"
import { collectAvailability, mp4DurationSeconds } from "../../scripts/help-video/sync-video-availability.mjs"

const LOCALES: readonly HelpVideoLocale[] = ["az", "en", "ru"]

describe("help video availability", () => {
  it("keeps the generated manifest in sync with the recorded assets", () => {
    // Guards the whole feature: recording a new guide without re-running
    // `npm run help-video:sync` would leave the card hidden, and deleting an
    // asset without syncing would bring back the 404 → "not uploaded yet" card.
    expect(HELP_VIDEO_AVAILABILITY).toEqual(collectAvailability())
  })

  it("opens the loyalty builder on how a customer gets the card, and every loyalty page on its own film", () => {
    const films = (path: string, locale: HelpVideoLocale) => {
      const screen = getHelpVideoForPath(path, locale)!
      return getHelpVideoPlaylist(screen, locale, screen).map((film) => film.slug)
    }
    // Filmed anew in the three languages on 2026-12-23; tiers, rules and promo codes had no film before.
    for (const locale of LOCALES) {
      expect(films("/loyalty/builder", locale)).toEqual(["loyalty-card", "loyalty-builder"])
      expect(films("/loyalty/pos", locale)).toEqual(["loyalty-pos", "loyalty-card"])
      for (const page of ["dashboard", "tiers", "earn-rules", "promo-codes"]) expect(getHelpVideoForPath(`/loyalty/${page}`, locale)?.slug).toBe(`loyalty-${page}`)
    }
    expect(formatHelpVideoTitle("loyalty-card", "az")).toBe("Müştəri kartı necə alır")
  })

  it("offers a video only for sections that actually have one", () => {
    for (const locale of LOCALES) {
      expect(getHelpVideoForPath("/deals", locale)?.slug).toBe("deals")
      expect(getHelpVideoForPath("/deals/abc123", locale)?.slug).toBe("deal-detail")
      expect(getHelpVideoForPath("/ai/actions", locale)?.slug).toBe("ai-actions")
      expect(getHelpVideoForPath("/inbox/automation", locale)?.slug).toBe("inbox-automation")
      expect(getHelpVideoForPath("/leads", locale)?.slug).toBe("leads")
      expect(getHelpVideoForPath("/quotes", locale)?.slug).toBe("quotes")
      expect(getHelpVideoForPath("/sequences", locale)?.slug).toBe("sequences")
      expect(getHelpVideoForPath("/forecast", locale)?.slug).toBe("forecast")
      expect(getHelpVideoForPath("/forecast/snapshots", locale)?.slug).toBe("forecast-snapshots")
      expect(getHelpVideoForPath("/forecast/waterfall", locale)?.slug).toBe("forecast-waterfall")
      expect(getHelpVideoForPath("/forecast/velocity", locale)?.slug).toBe("forecast-velocity")
      expect(getHelpVideoForPath("/settings/pipelines", locale)?.slug).toBe("pipelines")
      expect(getHelpVideoForPath("/settings/quotas", locale)?.slug).toBe("quotas")
      expect(getHelpVideoForPath("/settings/territories", locale)?.slug).toBe("territories")
      expect(getHelpVideoForPath("/settings/web-to-lead", locale)?.slug).toBe("web-to-lead")
      expect(getHelpVideoForPath("/boards", locale)?.slug).toBe("boards")
      // Boards since 2026-12-03: the list, one board (and its configuration), «Mənim işlərim», the teams.
      expect(getHelpVideoForPath("/boards/cmubq9n8t002hkprvdiia2a8i", locale)?.slug).toBe("board-view")
      expect(getHelpVideoForPath("/boards/cmubq9n8t002hkprvdiia2a8i/settings", locale)?.slug).toBe("board-view")
      expect(getHelpVideoForPath("/boards/mine", locale)?.slug).toBe("boards-mine")
      for (const path of ["/boards/my-time", "/boards/time"]) expect(getHelpVideoForPath(path, locale)?.slug).toBe("boards-my-time")
      expect(getHelpVideoForPath("/boards/teams", locale)?.slug).toBe("boards-teams")
      expect(getHelpVideoForPath("/boards/team/cmx6msa81002nkpn6mqkeyuev", locale)?.slug).toBe("boards-teams")
      // Contracts: the list, the wizard, one contract (and its documents), the templates and one template's sheet, the
      // deadlines, «Bizim rekvizitlər» — in every language since 2026-12-03 (re-filmed in az 2026-12-07).
      expect(getHelpVideoForPath("/contracts", locale)?.slug).toBe("contracts")
      expect(getHelpVideoForPath("/contracts/new", locale)?.slug).toBe("contract-new")
      expect(getHelpVideoForPath("/contracts/cmx7fnozm00fxkpeweuraqvia", locale)?.slug).toBe("contract-detail")
      expect(getHelpVideoForPath("/contracts/cmx7fnozm00fxkpeweuraqvia/documents/doc-1", locale)?.slug).toBe("contract-detail")
      expect(getHelpVideoForPath("/contracts/templates", locale)?.slug).toBe("contract-templates")
      expect(getHelpVideoForPath("/contracts/templates/new", locale)?.slug).toBe("contract-templates")
      expect(getHelpVideoForPath("/contracts/templates/cmxcbhg8h001zkp9yckhn8dmc", locale)?.slug).toBe("contract-templates")
      expect(getHelpVideoForPath("/contracts/milestones", locale)?.slug).toBe("contract-milestones")
      expect(getHelpVideoForPath("/contracts/requisites", locale)?.slug).toBe("contract-requisites")
      // Prod walk 2026-12-04: the counterparties and «Bizim rekvizitlər» showed the contract card's film, «/contracts/*»
      // answering for them. Their own routes own their sub-pages too. Since 2026-12-07 every screen of the module has
      // its own film in az, since 2026-12-08 in ru and en as well.
      expect(getHelpVideoForPath("/contracts/counterparties", locale)?.slug).toBe("contract-counterparties")
      expect(getHelpVideoForPath("/contracts/counterparties/company/cmx8w06mi00dhkpqmajyhw7c6", locale)?.slug).toBe("contract-counterparties")
      expect(getHelpVideoForPath("/contracts/counterparties/person/cmx8w06mi00dhkpqmajyhw7c6", locale)?.slug).toBe("contract-counterparties")
      expect(getHelpVideoForPath("/contracts/lifecycle", locale)?.slug).toBe("contract-lifecycle")
      expect(getHelpVideoForPath("/contracts/analytics", locale)?.slug).toBe("contract-analytics")
      expect(getHelpVideoForPath("/contracts/request", locale)?.slug).toBe("contract-request")
      expect(getHelpVideoForPath("/settings/intake-forms", locale)?.slug).toBe("intake-forms")
      expect(getHelpVideoForPath("/settings/approval-rules", locale)?.slug).toBe("contract-approval-rules")
      expect(getHelpVideoForPath("/settings/approval-delegates", locale)?.slug).toBe("contract-approval-rules")
      // A screen recorded only in az stays silent in ru and en instead of playing a parent's film.
      const azOnly = (path: string, slug: string) =>
        expect(getHelpVideoForPath(path, locale)?.slug ?? null).toBe(locale === "az" ? slug : null)
      azOnly("/meetings/services", "meetings-services")
      expect(getHelpVideoForSlug("contracts-milestones", locale)?.slug).toBe("contract-milestones")
      expect(getHelpVideoForPath("/settings/sales-forecast", locale)?.slug).toBe("sales-forecast-settings")
      expect(getHelpVideoForPath("/settings/lead-rules", locale)?.slug).toBe("lead-rules")
    }
  })

  it("shows no card on registered sections whose guide was never recorded", () => {
    // The regression this suite exists for: the registry lists every section,
    // so an unrecorded one used to render a card whose <video> 404'd into
    // "Video hələ yüklənməyib". (/leads was the reported case; it has a guide
    // since 2026-07-29, so the assertion moved to still-unrecorded sections.)
    // /contracts has its film since 2026-12-03 and its analytics screen since 2026-12-07 (az).
    for (const path of ["/campaign-roi", "/mtm/map", "/pricing", "/companies"]) {
      expect(resolveHelpVideoRouteEntry(path)).not.toBeNull() // still registered…
      expect(getHelpVideoForPath(path, "az")).toBeNull() // …but not offered
      expect(getHelpVideoForPath(path, "en")).toBeNull()
      expect(getHelpVideoForPath(path, "ru")).toBeNull()
    }
  })

  it("never offers a parent's film on a screen that has its own address", () => {
    // Shipped and seen on 2026-11-10: the meetings section became four screens,
    // three of them unrecorded at the time, and every one of them opened the
    // four-minute tour of /meetings — with a first-visit prompt inviting the
    // person to watch it. Splitting the section was precisely about not doing
    // that.
    //
    // The three have their own films since 2026-11-11, so the rule is checked
    // on the rule and not on today's recordings: with that screen's own entry
    // ruled out, the answer is silence, never the parent's film.
    for (const path of ["/meetings/services", "/meetings/whatsapp", "/meetings/team"]) {
      const own = resolveHelpVideoRouteEntry(path)
      expect(own?.routes).toContain(path)
      expect(own?.slug).not.toBe("meetings")
      expect(resolveHelpVideoRouteEntry(path, (entry) => entry.slug !== own!.slug)).toBeNull()
      for (const locale of LOCALES) expect(getHelpVideoForPath(path, locale)?.slug ?? own!.slug).toBe(own!.slug)
    }
    // The day screen keeps its own film, which is what /meetings is for.
    expect(getHelpVideoForPath("/meetings", "az")?.slug).toBe("meetings")
  })

  it("hides the help-drawer video button for unrecorded sections", () => {
    expect(getHelpVideoForSlug("ai-actions", "en")?.slug).toBe("ai-actions")
    expect(getHelpVideoForSlug("campaign-roi", "en")).toBeNull()
    expect(getHelpVideoForSlug("crm-dashboard", "en")).toBeNull()
  })

  it("refuses to build asset URLs for a locale that was never recorded", () => {
    const entry = resolveHelpVideoRouteEntry("/meetings/services")!

    expect(() => getHelpVideoAsset(entry, "az")).not.toThrow()
    expect(() => getHelpVideoAsset(entry, "en")).toThrow(/no recorded asset/)
  })

  it("does not auto-open the dashboard video on dashboard routes", () => {
    expect(getHelpVideoForPath("/dashboard", "en")).toBeNull()
  })
})

describe("a screen's films (2026-12-07: the contract card is short films; «Müzakirə» joined them 2026-12-20)", () => {
  it("lists the screen's own film first, then its others, from the screen or from any of them", () => {
    const card = ["contract-detail", "contract-signing", "contract-documents", "contract-changes", "contract-ending", "record-discussion"]
    for (const slug of card.slice(0, -1)) expect(getHelpVideoPlaylist(getHelpVideoForSlug(slug, "az")!, "az").map((film) => film.slug)).toEqual(card)
    // «Müzakirə» is a panel of two cards: opened by itself it is the deal card's, on a contract's card the contract's.
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("record-discussion", "az")!, "az").map((film) => film.slug)).toEqual(["deal-detail", "record-discussion"])
    const onContract = getHelpVideoForPath("/contracts/cmx7fnozm00fxkpeweuraqvia", "az")!
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("record-discussion", "az")!, "az", onContract).map((film) => film.slug)).toEqual(card)
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-new", "az")!, "az").map((film) => film.slug)).toEqual(["contract-new", "contract-new-person", "contract-from-word"])
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-templates", "az")!, "az").map((film) => film.slug)).toEqual(["contract-templates", "contract-template-word"])
  })
  it("plays the same list in every language it was recorded in, and a film of no list is a list of one", () => {
    const card = ["contract-detail", "contract-signing", "contract-documents", "contract-changes", "contract-ending", "record-discussion"]
    for (const locale of ["ru", "en"] as const) {
      expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-detail", locale)!, locale).map((film) => film.slug)).toEqual(card)
    }
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-milestones", "az")!, "az").map((film) => film.slug)).toEqual(["contract-milestones"])
  })
  it("the contracts list plays the module's whole path, and a film of it keeps its own screen's list elsewhere", () => {
    // Owner 2026-12-08: walking the left menu he never reached «Yeni müqavilə» or «İmza» — they play on the wizard and
    // on a contract's card, which the menu does not open. The list's card now holds the whole path.
    const path = ["contracts", "contract-new", "contract-new-person", "contract-from-word", "contract-detail", "contract-signing", "contract-documents", "contract-changes", "contract-ending"]
    for (const locale of LOCALES) {
      const list = getHelpVideoForPath("/contracts", locale)!
      expect(getHelpVideoPlaylist(list, locale, list).map((film) => film.slug)).toEqual(path)
      // a film of the path opened on the list stays in the path…
      expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-signing", locale)!, locale, list).map((film) => film.slug)).toEqual(path)
    }
    // …and on its own screen, or with no screen at all, it is its screen's again — never the guest of the path
    const card = getHelpVideoForPath("/contracts/cmx7fnozm00fxkpeweuraqvia", "az")!
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-signing", "az")!, "az", card).map((film) => film.slug)).toEqual(["contract-detail", "contract-signing", "contract-documents", "contract-changes", "contract-ending", "record-discussion"])
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-from-word", "az")!, "az").map((film) => film.slug)).toEqual(["contract-new", "contract-new-person", "contract-from-word"])
    const wizard = getHelpVideoForPath("/contracts/new", "az")!
    expect(getHelpVideoPlaylist(wizard, "az", wizard).map((film) => film.slug)).toEqual(["contract-new", "contract-new-person", "contract-from-word"])
  })
  it("the finance panel plays a customer's way in short and then every screen; the screens with an address play their own film", () => {
    // Owner 2026-12-15: «подробные видео гайды и про сами разделы… и примеры с взаимодействиями — полные циклы». Owner
    // 2026-12-29: «видео в этом разделе как бы повторяются… по функциям» — the supplier's way showed nothing of its own.
    const path = ["finance", "finance-cycle-client", "invoices", "finance-receivables", "finance-recurring", "finance-reconcile", "finance-whatsapp", "finance-bills", "finance-payment-orders", "finance-bank", "finance-bank-many", "finance-expenses", "finance-funds", "finance-e-qaime", "finance-e-qaime-install", "finance-e-qaime-auto", "finance-forecast", "finance-what-if", "finance-letter", "finance-settings"]
    for (const locale of LOCALES) {
      const overview = getHelpVideoForPath("/finance", locale)!
      expect(getHelpVideoPlaylist(overview, locale, overview).map((film) => film.slug)).toEqual(path)
      for (const film of path) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(film, locale)!, locale), `${film}.${locale}`).toBeGreaterThan(25)
    }
    // Each of these opens with its own film, and the rest of the invoices' films stand beside it.
    for (const [at, slug] of Object.entries({ "/invoices/recurring": "finance-recurring", "/invoices/recurring/c-1": "finance-recurring", "/invoices/reconcile/act-1": "finance-reconcile", "/invoices/whatsapp": "finance-whatsapp" })) expect(getHelpVideoForPath(at, "az")?.slug, at).toBe(slug)
    for (const [at, slugs] of Object.entries({ "/finance/e-qaime/send": ["finance-e-qaime-send"], "/invoices": ["invoices", "finance-receivables", "finance-recurring", "finance-reconcile", "finance-whatsapp"], "/invoices/whatsapp": ["invoices", "finance-receivables", "finance-recurring", "finance-reconcile", "finance-whatsapp"], "/invoices/reconcile/act-1": ["invoices", "finance-receivables", "finance-recurring", "finance-reconcile", "finance-whatsapp"], "/finance/funds": ["finance-funds"], "/finance/funds/new": ["finance-funds"], "/finance/e-qaime": ["finance-e-qaime", "finance-e-qaime-install", "finance-e-qaime-auto"], "/finance/e-qaime/cmxqaime0001": ["finance-e-qaime", "finance-e-qaime-install", "finance-e-qaime-auto"], "/finance/settings": ["finance-settings"], "/finance/pay": ["finance-bills", "finance-payment-orders"], "/finance/pay/bill-1": ["finance-bills", "finance-payment-orders"], "/finance/bank": ["finance-bank", "finance-bank-many", "finance-expenses"] })) {
      expect(getHelpVideoPlaylist(getHelpVideoForPath(at, "az")!, "az").map((film) => film.slug), at).toEqual(slugs)
    }
    expect(formatHelpVideoTitle("finance-cycle-client", "az")).toBe("Qısa icmal: hesabdan pula qədər")
    expect(formatHelpVideoTitle("finance-bank", "ru")).toBe("Выписка банка")
  })
  it("the owner's money: every lesson plays on the screen it is about, in all three languages", () => {
    // Owner 2026-12-28: «Публикуй все… встанут на свои экраны на трёх языках».
    const films = {
      "/finance/forecast": ["finance-forecast", "finance-what-if", "finance-letter"],
      "/finance/forecast/letter": ["finance-letter"],
      "/quotes": ["quotes", "finance-discount"],
      "/quotes/cmxquote0001": ["quotes", "finance-discount"],
      "/reports/products": ["warehouse-profit"],
    }
    for (const locale of LOCALES) {
      for (const [at, slugs] of Object.entries(films)) {
        const screen = getHelpVideoForPath(at, locale)
        expect(screen?.slug, `${at} ${locale}`).toBe(slugs[0])
        const list = getHelpVideoPlaylist(screen!, locale, screen).map((film) => film.slug)
        if (slugs.length > 1) expect(list, `${at} ${locale}`).toEqual(slugs)
      }
    }
    expect(formatHelpVideoTitle("finance-forecast", "az")).toBe("Pul axını proqnozu")
    expect(formatHelpVideoTitle("finance-discount", "ru")).toBe("Цена скидки")
    expect(formatHelpVideoTitle("warehouse-profit", "en")).toBe("Profit by Product")
  })
  it("«Söhbət analitikası»: the queue, a call's card and the operators are one list, opened from either screen", () => {
    // Filmed in az, ru and en on 2026-12-22. The section's address plays the queue's film first; a call's own page plays
    // the card's first; «Operatorlar» and «Keyfiyyət siyahısı» are tabs of the section's address, so their film has no route.
    const films = (path: string, locale: HelpVideoLocale) => {
      const entry = getHelpVideoForPath(path, locale)
      return entry ? getHelpVideoPlaylist(entry, locale).map((film) => film.slug) : null
    }
    for (const locale of ["az", "ru", "en"] as const) {
      expect(films("/voip/insights", locale), locale).toEqual(["voip-insights", "voip-insights-call", "voip-insights-people"])
      expect(films("/voip/insights/cmxcall0001", locale), locale).toEqual(["voip-insights-call", "voip-insights", "voip-insights-people"])
      expect(getHelpVideoForSlug("voip-insights-people", locale)?.routes, locale).toEqual([])
    }
    expect(resolveHelpVideoRouteEntry("/voip/insights")?.slug).toBe("voip-insights")
    expect(resolveHelpVideoRouteEntry("/voip/insights/cmxcall0001")?.slug).toBe("voip-insights-call")
    // Named as the menu names the section, and as the tabs name themselves.
    expect(formatHelpVideoTitle("voip-insights", "az")).toBe("Söhbət analitikası")
    expect(formatHelpVideoTitle("voip-insights", "ru")).toBe("AI-аналитика звонков")
    expect(formatHelpVideoTitle("voip-insights-call", "az")).toBe("Zəngin kartı")
    expect(formatHelpVideoTitle("voip-insights-call", "ru")).toBe("Карточка звонка")
    expect(formatHelpVideoTitle("voip-insights-people", "az")).toBe("Operatorlar və keyfiyyət siyahısı")
    expect(formatHelpVideoTitle("voip-insights-people", "ru")).toBe("Операторы и чек-лист")
    // In English the page is headed «Conversation Intelligence», and the film is named as its page.
    expect(formatHelpVideoTitle("voip-insights", "en")).toBe("Conversation Intelligence")
    expect(formatHelpVideoTitle("voip-insights-call", "en")).toBe("A Call's Card")
    expect(formatHelpVideoTitle("voip-insights-people", "en")).toBe("Operators & the Quality Checklist")
    for (const slug of ["voip-insights", "voip-insights-call", "voip-insights-people"]) {
      for (const locale of ["az", "ru", "en"] as const) {
        expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(60)
      }
    }
  })

  it("«Kampaniyalar»: six films of one screen, in the order of the work", () => {
    // Filmed in az, last on 2026-12-23. The list, a campaign and its tabs share one address, so the other five have no route.
    const slugs = ["loyalty-campaigns", "loyalty-campaigns-shopper", "loyalty-campaigns-receipts", "loyalty-campaigns-prizes", "loyalty-campaigns-prices", "loyalty-campaigns-rules"]
    const entry = getHelpVideoForPath("/loyalty/campaigns", "az")!
    expect(getHelpVideoPlaylist(entry, "az").map((film) => film.slug)).toEqual(slugs)
    for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, "az")!, "az"), slug).toBeGreaterThan(30)
    // Not recorded in ru and en yet: the screen stays silent there.
    for (const locale of ["ru", "en"] as const) expect(getHelpVideoForPath("/loyalty/campaigns", locale)).toBeNull()
    expect(formatHelpVideoTitle("loyalty-campaigns-prizes", "az")).toBe("Hədiyyəni təhvil vermək")
  })

  it("«Склад» and «Бухгалтерия»: the panel plays the whole path, every document and directory its own film", () => {
    const films = (path: string, locale: HelpVideoLocale) => {
      const screen = getHelpVideoForPath(path, locale)!
      return getHelpVideoPlaylist(screen, locale, screen).map((film) => film.slug)
    }
    for (const locale of LOCALES) {
      expect(films("/warehouse", locale)).toEqual([
        "warehouse", "warehouse-start", "warehouse-receipts", "accounting-receive", "warehouse-labels", "warehouse-sales", "warehouse-reserved",
        "invoice-shipment", "accounting-returns", "warehouse-transfers", "warehouse-stocktaking", "warehouse-own-use", "warehouse-production",
        "warehouse-output-cost", "warehouse-supply", "warehouse-prices", "warehouse-documents", "warehouse-reports", "warehouse-nomenclature",
        "warehouse-directories",
      ])
      // The way a company goes: the balances, the work, the month, and the rules and the accounts it goes by at the end.
      expect(films("/accounting", locale)).toEqual([
        "accounting", "accounting-start", "accounting-opening-currency", "accounting-receive", "accounting-landed", "accounting-bank", "accounting-statement",
        "accounting-accountable", "accounting-currency", "accounting-debts", "accounting-returns", "accounting-entries", "accounting-assets",
        "personnel-wages", "accounting-reports", "accounting-eqaime", "accounting-vat", "accounting-vat-deposit", "accounting-month",
        "warehouse-output-cost", "accounting-month-open", "accounting-compare", "accounting-profit", "accounting-forms", "accounting-express", "accounting-people",
        "accounting-policy", "accounting-no-vat", "accounting-chart",
      ])
      for (const film of films("/accounting", locale)) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(film, locale)!, locale), `${film}.${locale}`).toBeGreaterThan(25)
      for (const [path, slug] of [
        ["/warehouse/opening-stock/new", "warehouse-start"],
        ["/warehouse/receipts/cm1", "warehouse-receipts"],
        ["/warehouse/sales/new", "warehouse-sales"],
        ["/warehouse/transfers", "warehouse-transfers"],
        ["/warehouse/surpluses/new", "warehouse-stocktaking"],
        ["/warehouse/write-offs", "warehouse-own-use"],
        ["/warehouse/documents", "warehouse-documents"],
        ["/warehouse/reports/turnover", "warehouse-reports"],
        ["/warehouse/nomenclature/cm1", "warehouse-nomenclature"],
        ["/warehouse/counterparties", "warehouse-directories"],
        ["/accounting/settings/taxes", "accounting-policy"],
        ["/accounting/settings/chart", "accounting-chart"],
        ["/accounting/eqaime", "accounting-eqaime"],
        ["/warehouse/eqaime/cm1", "accounting-receive"],
        ["/warehouse/returns/new", "accounting-returns"],
        ["/accounting/settings/opening/check", "accounting-start"],
        ["/accounting/settings/access", "accounting-people"],
        ["/accounting/cash", "accounting-bank"],
        ["/accounting/bank/statement", "accounting-statement"],
        ["/accounting/reports/debts", "accounting-debts"],
        ["/accounting/reports/turnover", "accounting-reports"],
        ["/accounting/reports/express", "accounting-express"],
        ["/accounting/operations/new", "accounting-entries"],
        ["/accounting/vat/writeoff", "accounting-vat"],
        ["/accounting/month", "accounting-month"],
        ["/accounting/month/open", "accounting-month-open"],
        ["/accounting/month/compare", "accounting-compare"],
        ["/warehouse/supply", "warehouse-supply"],
        ["/warehouse/labels", "warehouse-labels"],
        ["/warehouse/reserved", "warehouse-reserved"],
        ["/warehouse/prices", "warehouse-prices"],
        ["/warehouse/production/new", "warehouse-production"],
        ["/accounting/month/output", "warehouse-output-cost"],
        ["/accounting/wages", "personnel-wages"],
        ["/accounting/assets/cm1", "accounting-assets"],
        ["/accounting/accountable/cm1", "accounting-accountable"],
        ["/accounting/currency", "accounting-currency"],
        ["/accounting/landed/new", "accounting-landed"],
        ["/accounting/profit", "accounting-profit"],
        ["/accounting/reports/forms", "accounting-forms"],
        ["/invoices", "invoices"],
      ]) expect(getHelpVideoForPath(path, locale)?.slug, path).toBe(slug)
    }
    expect(formatHelpVideoTitle("warehouse-stocktaking", "ru")).toBe("Инвентаризация: недостача и излишек")
    // The deposit account and the company without VAT have no screens of their own: their films stand beside the payment, the VAT and the policy.
    for (const [path, film] of [["/accounting/settings/opening", "accounting-opening-currency"], ["/accounting/bank", "accounting-vat-deposit"], ["/accounting/vat", "accounting-vat-deposit"], ["/accounting/settings/policy", "accounting-no-vat"]] as const) {
      for (const locale of LOCALES) expect(films(path, locale), `${path} ${locale}`).toContain(film)
    }
  })

  it("«Tədbirlər» and «Sorğular»: three films each, in every language", () => {
    // Filmed on 2026-12-24, the first films these screens have. A card starts with the film about itself.
    const lists = {
      "/events": ["events", "events-registration", "events-report"],
      "/events/cmx7fnozm00fxkpeweuraqvia": ["events-registration", "events-report", "events"],
      "/surveys": ["surveys", "surveys-send", "survey-answers"],
      "/surveys/cmx7fnozm00fxkpeweuraqvia": ["survey-answers", "surveys", "surveys-send"],
    }
    for (const locale of ["az", "ru", "en"] as const) {
      for (const [path, slugs] of Object.entries(lists)) {
        expect(getHelpVideoPlaylist(getHelpVideoForPath(path, locale)!, locale).map((film) => film.slug), `${path} ${locale}`).toEqual(slugs)
        for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(25)
      }
    }
    expect(formatHelpVideoTitle("events-registration", "az")).toBe("Qonaq necə yazılır")
    expect(formatHelpVideoTitle("surveys-send", "ru")).toBe("Отправить опрос клиентам")
  })

  it("clients and leads: a film for each list and one for each card, in every language", () => {
    // Filmed on 2026-12-24, the day both cards were rebuilt. The card's film is offered next to the list's and back.
    const lists = {
      "/contacts": ["contacts", "contact-card"],
      "/contacts/segments": ["contacts", "contact-card"],
      "/contacts/cmx7fnozm00fxkpeweuraqvia": ["contact-card", "contacts"],
      "/leads": ["leads", "lead-card"],
      "/leads/cmx7fnozm00fxkpeweuraqvia": ["lead-card", "leads"],
    }
    for (const locale of ["az", "ru", "en"] as const) {
      for (const [path, slugs] of Object.entries(lists)) {
        expect(getHelpVideoPlaylist(getHelpVideoForPath(path, locale)!, locale).map((film) => film.slug), `${path} ${locale}`).toEqual(slugs)
        for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(20)
      }
    }
    expect(formatHelpVideoTitle("contact-card", "az")).toBe("Müştərinin kartı")
  })

  it("«Sosial Monitorinq»: one address, five films, in every language", () => {
    // Filmed on 2026-12-26 and 27 over a made-up maker of tea and sweets.
    const slugs = ["social-monitoring", "social-monitoring-findings", "social-monitoring-brands", "social-monitoring-report", "social-monitoring-settings"]
    for (const locale of ["az", "ru", "en"] as const) {
      expect(getHelpVideoPlaylist(getHelpVideoForPath("/social-monitoring", locale)!, locale).map((film) => film.slug)).toEqual(slugs)
      for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(20)
    }
  })

  it("Service Desk: «Müraciətlər» plays the whole path, every screen its own film, in every language", () => {
    // Filmed on 2026-12-28 over a made-up company, the day after the screens were redone.
    const slugs = ["tickets", "ticket-detail", "complaints", "sla-policies", "skill-routing", "knowledge-base"]
    const own = {
      "/tickets/cmx7fnozm00fxkpeweuraqvia": "ticket-detail",
      "/complaints": "complaints",
      "/settings/sla-policies": "sla-policies",
      "/support/skill-routing": "skill-routing",
      "/knowledge-base": "knowledge-base",
    }
    for (const locale of LOCALES) {
      const list = (path: string) => getHelpVideoPlaylist(getHelpVideoForPath(path, locale)!, locale).map((film) => film.slug)
      expect(list("/tickets")).toEqual(slugs)
      for (const [path, slug] of Object.entries(own)) expect(list(path), path).toEqual([slug])
      for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(20)
    }
    expect(formatHelpVideoTitle("sla-policies", "ru")).toBe("Когда мы отвечаем клиенту")
  })

  it("«Analytics»: the first screen plays the whole path, in every language", () => {
    // Filmed on 2026-12-25 over a made-up furniture workshop.
    const lists = {
      "/reports": ["analytics", "reports", "report-builder", "report-builder-table", "kpi-arena"],
      "/leaderboard": ["kpi-arena"],
      "/reports/sales": ["reports"],
      "/reports/builder": ["report-builder", "report-builder-table"],
    }
    for (const locale of ["az", "ru", "en"] as const) {
      for (const [path, slugs] of Object.entries(lists)) {
        expect(getHelpVideoPlaylist(getHelpVideoForPath(path, locale)!, locale).map((film) => film.slug), `${path} ${locale}`).toEqual(slugs)
        for (const slug of slugs) expect(getHelpVideoDurationSeconds(getHelpVideoForSlug(slug, locale)!, locale), `${slug}.${locale}`).toBeGreaterThan(20)
      }
    }
    expect(formatHelpVideoTitle("analytics", "az")).toBe("Şirkətin göstəriciləri")
    expect(formatHelpVideoTitle("report-builder", "ru")).toBe("Собрать отчёт по шагам")
  })

  it("«AI agent»: the page plays its own film in az, and nothing in a language it is not recorded in", () => {
    // Filmed on 2026-12-22. /inbox/ai-training redirects to the page, so it needs no route of its own.
    expect(getHelpVideoForPath("/inbox/ai-agent", "az")?.slug).toBe("inbox-ai-agent")
    expect(getHelpVideoForPath("/inbox/ai-agent", "ru")).toBeNull()
    expect(getHelpVideoForPath("/inbox/ai-agent", "en")).toBeNull()
    expect(formatHelpVideoTitle("inbox-ai-agent", "az")).toBe("AI agent: qiymət sualları")
    expect(formatHelpVideoTitle("inbox-ai-agent", "ru")).toBe("AI agent: вопросы о цене")
    expect(getHelpVideoDurationSeconds(getHelpVideoForSlug("inbox-ai-agent", "az")!, "az")).toBeGreaterThan(60)
  })

  it("MCP Connect: alone on its settings page, last in the dashboard's list; an English screen offers no other language", () => {
    for (const locale of ["az", "ru"] as const) {
      const film = getHelpVideoForPath("/settings/mcp-connect", locale)!
      expect(film.slug).toBe("mcp-connect-company")
      expect(getHelpVideoDurationSeconds(film, locale)).toBeGreaterThan(180)
      expect(getHelpVideoPlaylist(film, locale, film).map((one) => one.slug)).toEqual(["mcp-connect-company"])
      expect(getHelpVideoPlaylist(getHelpVideoForHelp("crm-dashboard", locale)!, locale, null).map((one) => one.slug)).toEqual(["all-modules", "davinci", "mcp-connect-company"])
    }
    expect(getHelpVideoForPath("/settings/mcp-connect", "en")).toBeNull()
    expect(getHelpVideoPlaylist(getHelpVideoForHelp("crm-dashboard", "en")!, "en", null).map((one) => one.slug)).toEqual(["all-modules", "davinci"])
  })

  it("help opens the screen's own film where there is one, and nothing where neither it nor its list is recorded", () => {
    expect(getHelpVideoForHelp("contract-detail", "az")?.slug).toBe("contract-detail")
    expect(getHelpVideoForHelp("campaign-roi", "en")).toBeNull()
    expect(getHelpVideoForHelp("no-such-screen", "az")).toBeNull()
  })

  it("a film of a list has no address of its own: the card's route plays the card's film", () => {
    for (const slug of ["contract-signing", "contract-documents", "contract-changes", "contract-ending", "contract-new-person", "contract-from-word", "contract-template-word"]) {
      expect(getHelpVideoForSlug(slug, "az")?.routes).toEqual([])
    }
    expect(getHelpVideoForPath("/contracts/cmx7fnozm00fxkpeweuraqvia", "az")?.slug).toBe("contract-detail")
  })
})

describe("help video assets", () => {
  it("keeps help video titles readable for acronyms", () => {
    expect(formatHelpVideoTitle("campaign-roi")).toBe("Campaign ROI")
    expect(formatHelpVideoTitle("ai-scoring")).toBe("AI Scoring")
    expect(formatHelpVideoTitle("mtm-settings")).toBe("MTM Settings")
    expect(formatHelpVideoTitle("loyalty-pos")).toBe("Loyalty POS")
  })

  it("names the contracts films in the screen's language; others keep their English title", () => {
    expect(formatHelpVideoTitle("contract-detail", "az")).toBe("Müqavilə kartı")
    expect(formatHelpVideoTitle("contract-detail", "ru")).toBe("Карточка договора")
    expect(formatHelpVideoTitle("contract-detail", "en")).toBe("Contract Card")
    expect(formatHelpVideoTitle("contract-detail")).toBe("Contract Card")
    for (const slug of [
      "contracts", "contract-new", "contract-milestones", "contract-templates", "contract-new-person", "contract-signing",
      "contract-documents", "contract-changes", "contract-ending", "contract-template-word", "intake-forms",
      "contract-approval-rules",
    ]) {
      for (const locale of ["az", "ru"] as const) expect(formatHelpVideoTitle(slug, locale)).not.toBe(formatHelpVideoTitle(slug, "en"))
    }
    expect(formatHelpVideoTitle("campaign-roi", "az")).toBe("Campaign ROI")
  })

  it("plays the quotes film on a quote's own page and names it in the screen's language", () => {
    // The film walks from the list into one quote and on to its contract (re-filmed 2026-12-06): the quote's page
    // and its «Help» button (slug quote-detail) offer it, under the section's own name in az and ru.
    for (const locale of ["az", "ru", "en"] as const) {
      expect(getHelpVideoForPath("/quotes", locale)?.slug).toBe("quotes")
      expect(getHelpVideoForPath("/quotes/cmxquote123", locale)?.slug).toBe("quotes")
      expect(getHelpVideoForSlug("quote-detail", locale)?.slug).toBe("quotes")
    }
    expect(formatHelpVideoTitle("quotes", "az")).toBe("Kommersiya təklifləri")
    expect(formatHelpVideoTitle("quotes", "ru")).toBe("Коммерческие предложения")
    expect(formatHelpVideoTitle("quotes", "en")).toBe("Quotes")
  })

  it("plays the deals films after the Dynamics 365 changes in all three languages", () => {
    // Re-filmed 2026-12-07: the list (columns, grouping, filters, views), the deal's page (stage steps, own fields,
    // copy), the pipelines (stage steps); the own fields and the code-and-name rule got their first films.
    for (const locale of ["az", "ru", "en"] as const) {
      expect(getHelpVideoForPath("/settings/sales-fields", locale)?.slug).toBe("custom-fields")
      expect(getHelpVideoForPath("/settings/deal-naming", locale)?.slug).toBe("deal-naming")
    }
    expect(formatHelpVideoTitle("deal-naming", "az")).toBe("Sövdələşmənin kodu və adı")
    expect(formatHelpVideoTitle("custom-fields", "ru")).toBe("Пользовательские поля")
    expect(formatHelpVideoTitle("deal-detail", "ru")).toBe("Страница сделки")
    expect(formatHelpVideoTitle("deal-detail", "en")).toBe("Deal Page")
    expect(formatHelpVideoTitle("deal-naming", "en")).toBe("Deal Code and Name")
  })

  it("versions help video asset URLs so the CDN serves the re-recorded guides", () => {
    const entry = getHelpVideoForSlug("deals", "ru")

    expect(entry).not.toBeNull()
    expect(getHelpVideoAsset(entry!, "ru").videoSrc).toBe(
      "/api/help-videos/deals.ru.VOICE.mp4?v=20261231-procurement-reports-page",
    )
    expect(getHelpVideoAsset(entry!, "ru").posterSrc).toBe(
      "/api/help-videos/deals.ru.poster.jpg?v=20261231-procurement-reports-page",
    )
  })

  // az is voiced by Gemini Kore (re-recorded 2026-07-28), en/ru by Azure.
  it("registers the approved AI Advisor tutorial", () => {
    expect(getHelpVideoForPath("/ai/actions", "en")?.slug).toBe("ai-actions")
    expect(isHelpVideoBlockedByVoiceover("ai-actions")).toBe(false)
    expect(formatHelpVideoTitle("ai-actions")).toBe("AI Advisor")
  })

  it("registers the approved Azure-voiced WhatsApp Business Calling tutorial", () => {
    expect(
      getHelpVideoForPath("/settings/channels/connect/whatsapp-business-calls", "en")?.slug
    ).toBe("whatsapp-business-calls")
    expect(formatHelpVideoTitle("whatsapp-business-calls")).toBe("WhatsApp Business Calling")
  })

  it("registers training videos for relocated operational sections", () => {
    const cases = [
      ["/settings/channels", "channels"],
      ["/settings/channels/connect/whatsapp-business", "channels"],
      ["/settings/channels/connect/facebook", "channels"],
      ["/settings/channels/connect/instagram", "channels"],
      ["/settings/channels/connect/tiktok", "channels"],
      ["/settings/channels/connect/atl-sms?stage=connect&mode=new", "channels"],
      ["/settings/web-to-lead", "web-to-lead"],
      ["/settings/lead-rules", "lead-rules"],
      ["/settings/sales-forecast", "sales-forecast-settings"],
      ["/settings/escalation", "escalation"],
      ["/mtm", "mtm-overview"],
      ["/mtm/map", "mtm-map"],
      ["/mtm/routes", "mtm-routes"],
      ["/mtm/visits", "mtm-visits"],
      ["/mtm/tasks", "mtm-tasks"],
      ["/mtm/customers", "mtm-customers"],
      ["/mtm/photos", "mtm-photos"],
      ["/mtm/alerts", "mtm-alerts"],
      ["/mtm/agents", "mtm-agents"],
      ["/mtm/analytics", "mtm-analytics"],
      ["/mtm/leaderboard", "mtm-leaderboard"],
      ["/mtm/activity", "mtm-activity"],
      ["/mtm/reports", "mtm-reports"],
      ["/mtm/settings", "mtm-settings"],
    ] as const

    // Registry coverage only — these sections stay ready for a future
    // recording; the card appears the moment their assets ship.
    for (const [path, slug] of cases) {
      expect(resolveHelpVideoRouteEntry(path)?.slug).toBe(slug)
    }
  })

  it("registers training videos for every marketing and loyalty sidebar section", () => {
    const cases = [
      ["/cdp/insights", "cdp-insights"],
      ["/cdp/merge-queue", "cdp-merge-queue"],
      ["/campaigns", "campaigns"],
      ["/segments", "segments"],
      ["/loyalty/builder", "loyalty-card"],
      ["/loyalty/dashboard", "loyalty-dashboard"],
      ["/loyalty/tiers", "loyalty-tiers"],
      ["/loyalty/earn-rules", "loyalty-earn-rules"],
      ["/loyalty/promo-codes", "loyalty-promo-codes"],
      ["/loyalty/pos", "loyalty-pos"],
      ["/loyalty/campaigns", "loyalty-campaigns"],
      ["/email-templates", "email-templates"],
      ["/email-log", "email-log"],
      ["/attribution/models", "attribution-models"],
      ["/campaign-roi", "campaign-roi"],
      ["/ai-scoring", "ai-scoring"],
      ["/journeys", "journeys"],
      ["/events", "events"],
      ["/surveys", "surveys"],
      ["/accounts/engagement", "account-engagement"],
    ] as const

    for (const [path, slug] of cases) {
      expect(resolveHelpVideoRouteEntry(path)?.slug).toBe(slug)
    }
  })
})

describe("the length of a film beside it in the list", () => {
  // An mp4 as the recorder writes it: ftyp, then moov holding mvhd (timescale, duration), then the media.
  function mp4(version: 0 | 1, timescale: number, duration: number) {
    const box = (type: string, body: Buffer) => {
      const head = Buffer.alloc(8)
      head.writeUInt32BE(8 + body.length)
      head.write(type, 4, "latin1")
      return Buffer.concat([head, body])
    }
    const mvhd = Buffer.alloc(version === 1 ? 32 : 20)
    mvhd[0] = version
    if (version === 1) {
      mvhd.writeUInt32BE(timescale, 20)
      mvhd.writeBigUInt64BE(BigInt(duration), 24)
    } else {
      mvhd.writeUInt32BE(timescale, 12)
      mvhd.writeUInt32BE(duration, 16)
    }
    return Buffer.concat([box("ftyp", Buffer.from("isom0000")), box("moov", box("mvhd", mvhd)), box("mdat", Buffer.alloc(16))])
  }

  it("reads whole seconds from the movie header, in both header versions", () => {
    expect(mp4DurationSeconds(mp4(0, 1000, 58947))).toBe(59)
    expect(mp4DurationSeconds(mp4(1, 90000, 92.8 * 90000))).toBe(93)
    expect(mp4DurationSeconds(Buffer.from("not an mp4 at all"))).toBeNull()
  })

  it("every film of the contracts path has its length in each language", () => {
    const path = getHelpVideoPlaylist(getHelpVideoForSlug("contracts", "az")!, "az")
    for (const locale of ["az", "ru", "en"] as const) {
      for (const film of path) expect(getHelpVideoDurationSeconds(film, locale), `${film.slug}.${locale}`).toBeGreaterThan(30)
    }
  })
})
