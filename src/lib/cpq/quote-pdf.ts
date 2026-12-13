/**
 * S6 CPQ — slice-3 piece-2: Quote PDF renderer.
 *
 * Pure helper that takes a Quote + its line items + optional Deal +
 * Organization snapshot, returns a PDF as `Uint8Array` ready to stream
 * back from the route. Mirrors the offers `/api/v1/offers/[id]/pdf`
 * jsPDF pattern but factored as a reusable function so the route stays
 * a thin orchestrator and the renderer is unit-testable.
 *
 * Tenant branding: reads `Organization.branding` (JSON: primaryColor,
 * companyName, favicon) + `Organization.logo` (separate column).
 * Falls back to the org `name` when companyName is absent, and to a
 * neutral grey accent when primaryColor is unset.
 *
 * Language (2026-11-19): the PDF goes to the customer, so it speaks the
 * organization's language — az / ru / en, the words in `WORDS` — chosen by
 * `quotePdfLanguage`. Until then every label was English («QUOTE», «FROM»,
 * «Subtotal», «DRAFT») on an Azerbaijani tenant's offer.
 *
 * Table (2026-11-19): the currency is named once, in the money column
 * headers («Qiymət, AZN»), not after every number, and every numeric column
 * is as wide as its longest value (`layoutQuoteTable`), with a fixed gap to
 * its neighbour. Before, columns sat at fixed offsets 20 mm apart, so a
 * quantity of 24 and «180.00 AZN» printed as «24 180.00 AZN» — one number.
 * The item column takes what is left and wraps long names.
 *
 * Rejection reason: NOT included in the customer-facing PDF — it's an
 * internal audit field stored under bound-AAD encryption. The route
 * layer would never decrypt it just to ship in a buyer's email.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { locales } from "@/i18n/routing"
import type { Prisma } from "@prisma/client"
import { BLOCK_KEYS, blockOf, optionalLineFigures, quoteBlocks, type BlockFigures } from "@/lib/cpq/blocks"
import { readPriceTiers, tierRanges, type BillingPeriod } from "@/lib/products/offer"

export interface QuotePdfInput {
  /** az / ru / en; anything else falls back to az. See `quotePdfLanguage`. */
  lang?: string | null
  quote: {
    quoteNumber: string
    version: number
    status: string
    validUntil: Date | null
    currency: string
    subtotal: Prisma.Decimal | string
    discountAmount: Prisma.Decimal | string
    discountPct: Prisma.Decimal | string | null
    totalAmount: Prisma.Decimal | string
    monthlyDiscountPct?: Prisma.Decimal | string | null
    yearlyDiscountPct?: Prisma.Decimal | string | null
    optionalDiscountPct?: Prisma.Decimal | string | null
    vatPct?: Prisma.Decimal | string | null
    termMonths?: number | null
    trialDays?: number | null
    showTermTotal?: boolean | null
    notes: string | null
    customerName: string | null
    createdAt: Date
    sentAt: Date | null
    acceptedAt: Date | null
    deal: { name: string; company?: { name: string } | null } | null
    /** Who the quote is for when no deal stands behind it (src/lib/cpq/quote-customer.ts). */
    company?: { name: string } | null
    contact?: { fullName: string } | null
    /** Who made the quote: the customer's contact at the seller. */
    creator?: { name: string | null; email: string | null } | null
    lineItems: Array<{
      productName: string
      description: string | null
      quantity: Prisma.Decimal | string
      unitPrice: Prisma.Decimal | string
      lineDiscountAmount: Prisma.Decimal | string
      lineDiscountPct: Prisma.Decimal | string | null
      lineTotal: Prisma.Decimal | string
      sortOrder: number
      billingPeriod?: string | null
      unit?: string | null
      optional?: boolean | null
      priceOnRequest?: boolean | null
      priceTiers?: unknown
    }>
  }
  organization: {
    name: string
    logo: string | null
    branding: Prisma.JsonValue
    /** `settings.invoice` holds «Наши реквизиты» — the seller's name, VÖEN, address, phone and e-mail. */
    settings?: Prisma.JsonValue
  }
}

interface SellerRequisites {
  name?: string
  voen?: string
  address?: string
  phone?: string
  email?: string
}

/** «Наши реквизиты» (settings.invoice), the same fields the invoices and the contracts print. */
function readRequisites(settings: Prisma.JsonValue | undefined): SellerRequisites {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return {}
  const invoice = (settings as Record<string, unknown>).invoice
  if (!invoice || typeof invoice !== "object" || Array.isArray(invoice)) return {}
  const text = (key: string) => {
    const value = (invoice as Record<string, unknown>)[key]
    return typeof value === "string" && value.trim() ? value.trim() : undefined
  }
  return { name: text("companyName"), voen: text("companyVoen"), address: text("companyAddress"), phone: text("companyPhone"), email: text("companyEmail") }
}

interface BrandingShape {
  primaryColor?: string
  companyName?: string
  favicon?: string
}

/**
 * Parse `Organization.branding` defensively — schema is `Json` so
 * unexpected shapes shouldn't crash the renderer.
 */
function readBranding(branding: Prisma.JsonValue): BrandingShape {
  if (!branding || typeof branding !== "object" || Array.isArray(branding)) return {}
  const b = branding as Record<string, unknown>
  return {
    primaryColor: typeof b.primaryColor === "string" ? b.primaryColor : undefined,
    companyName: typeof b.companyName === "string" ? b.companyName : undefined,
    favicon: typeof b.favicon === "string" ? b.favicon : undefined,
  }
}

/**
 * #RRGGBB → [r, g, b] tuple for jsPDF setTextColor / setFillColor.
 * Returns `null` if parse fails; caller falls back to a neutral colour.
 */
function parseHexColor(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}


export type QuotePdfLang = "az" | "ru" | "en"

const WORDS: Record<QuotePdfLang, {
  title: string
  version: (n: number) => string
  from: string
  to: string
  deal: string
  issued: string
  sent: string
  validUntil: string
  no: string
  item: string
  qty: string
  price: string
  discount: string
  amount: string
  subtotal: string
  total: string
  notes: string
  generated: string
  page: string
  /** Printed only once the quote is decided — a draft is the customer's copy as much as a sent one. */
  status: Record<string, string>
  voen: string
  manager: string
  /** Block titles and their totals (src/lib/cpq/blocks.ts). */
  block: Record<BillingPeriod, string>
  blockTotal: Record<BillingPeriod, string>
  forMonths: (months: number) => string
  optionalTitle: string
  notInTotal: string
  /** Under the options: the block's discount has no sum of its own — it is inside each option's amount. */
  optionalDiscount: (pct: string) => string
  onRequest: string
  vat: (pct: string) => string
  trial: (days: number) => string
  priceScale: string
  /** VAT added on top (owner 2026-12-09: «если цена без ндс пусть пишет что без ндс, если с ндс — что с ндс»). */
  vatNote: (pct: string) => string
  /** No VAT: a private person, or a seller that charges none (2026-12-13: not «VAT inside»). */
  vatIncludedNote: string
  unit: string
}> = {
  az: {
    title: "KOMMERSİYA TƏKLİFİ",
    version: (n) => `versiya ${n}`,
    from: "TƏKLİF EDƏN",
    to: "MÜŞTƏRİ",
    deal: "Sövdələşmə",
    issued: "Tarix",
    sent: "Göndərilib",
    validUntil: "Etibarlılıq müddəti",
    no: "№",
    item: "Mal / xidmət",
    qty: "Miqdar",
    price: "Qiymət",
    discount: "Endirim",
    amount: "Məbləğ",
    subtotal: "Ara cəm",
    total: "CƏMİ",
    notes: "QEYD",
    generated: "Hazırlanıb",
    page: "səhifə",
    voen: "VÖEN",
    manager: "Menecer",
    status: { draft: "QARALAMA", sent: "GÖNDƏRİLİB", viewed: "BAXILIB", accepted: "QƏBUL EDİLİB", rejected: "RƏDD EDİLİB", expired: "MÜDDƏTİ BİTİB" },
    block: { month: "Hər ay", year: "Hər il", once: "Bir dəfə" },
    blockTotal: { month: "Aylıq cəmi", year: "İllik cəmi", once: "Birdəfəlik cəmi" },
    forMonths: (months) => `${months} ay üçün`,
    optionalTitle: "İstəyinizə görə",
    notInTotal: "yekuna daxil deyil",
    optionalDiscount: (pct) => `Endirim ${pct}% — məbləğlərdə nəzərə alınıb`,
    onRequest: "razılaşma ilə",
    vat: (pct) => `ƏDV ${pct}%`,
    trial: (days) => `İlk ${days} gün pulsuzdur.`,
    priceScale: "Miqdara görə qiymət",
    unit: "Vahid",
    vatNote: (pct) => `Qiymətlər ƏDV-siz göstərilib. ƏDV ${pct}% ayrıca sətirdə hesablanıb və cəmə daxildir.`,
    vatIncludedNote: "ƏDV tətbiq edilmir.",
  },
  ru: {
    title: "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ",
    version: (n) => `версия ${n}`,
    from: "ПОСТАВЩИК",
    to: "КЛИЕНТ",
    deal: "Сделка",
    issued: "Дата",
    sent: "Отправлено",
    validUntil: "Действует до",
    no: "№",
    item: "Товар / услуга",
    qty: "Кол-во",
    price: "Цена",
    discount: "Скидка",
    amount: "Сумма",
    subtotal: "Подытог",
    total: "ИТОГО",
    notes: "ПРИМЕЧАНИЕ",
    generated: "Сформировано",
    page: "стр.",
    voen: "VÖEN",
    manager: "Менеджер",
    status: { draft: "ЧЕРНОВИК", sent: "ОТПРАВЛЕНО", viewed: "ПРОСМОТРЕНО", accepted: "ПРИНЯТО", rejected: "ОТКЛОНЕНО", expired: "ИСТЁК СРОК" },
    block: { month: "Каждый месяц", year: "Каждый год", once: "Один раз" },
    blockTotal: { month: "Итого в месяц", year: "Итого в год", once: "Итого один раз" },
    forMonths: (months) => `За ${months} мес.`,
    optionalTitle: "По вашему желанию",
    notInTotal: "в итог не входит",
    optionalDiscount: (pct) => `Скидка ${pct}% — учтена в суммах`,
    onRequest: "по договорённости",
    vat: (pct) => `НДС ${pct}%`,
    trial: (days) => `Первые ${days} дн. — бесплатно.`,
    priceScale: "Цена по количеству",
    unit: "Ед.",
    vatNote: (pct) => `Цены указаны без НДС. НДС ${pct}% начислен отдельной строкой и входит в итог.`,
    vatIncludedNote: "НДС не начисляется.",
  },
  en: {
    title: "QUOTE",
    version: (n) => `v${n}`,
    from: "FROM",
    to: "FOR",
    deal: "Deal",
    issued: "Issued",
    sent: "Sent",
    validUntil: "Valid until",
    no: "No.",
    item: "Item",
    qty: "Qty",
    price: "Price",
    discount: "Discount",
    amount: "Amount",
    subtotal: "Subtotal",
    total: "TOTAL",
    notes: "NOTES",
    generated: "Generated",
    page: "page",
    voen: "TIN",
    manager: "Manager",
    status: { draft: "DRAFT", sent: "SENT", viewed: "VIEWED", accepted: "ACCEPTED", rejected: "REJECTED", expired: "EXPIRED" },
    block: { month: "Every month", year: "Every year", once: "One-time" },
    blockTotal: { month: "Total per month", year: "Total per year", once: "One-time total" },
    forMonths: (months) => `For ${months} months`,
    optionalTitle: "Optional",
    notInTotal: "not included in the total",
    optionalDiscount: (pct) => `Discount ${pct}% — included in the amounts`,
    onRequest: "by agreement",
    vat: (pct) => `VAT ${pct}%`,
    trial: (days) => `The first ${days} days are free.`,
    priceScale: "Price by quantity",
    unit: "Unit",
    vatNote: (pct) => `Prices exclude VAT. ${pct}% VAT is added on its own line and included in the total.`,
    vatIncludedNote: "VAT is not charged.",
  },
}

function asLang(value: unknown): QuotePdfLang | null {
  return typeof value === "string" && (locales as readonly string[]).includes(value) ? (value as QuotePdfLang) : null
}

/**
 * The language of the quote PDF:
 *   `?lang=` on the request → the organization's «Язык общения с клиентами»
 *   (`settings.language`, older `settings.locale` — the rule of
 *   `organizationLocale`) → the language the person's CRM is open in
 *   (`x-locale`) → az.
 * The organization's setting goes before the person's own screen: the PDF is
 * for the customer, as the tenant's e-mails and WhatsApp notices are.
 */
export function quotePdfLanguage(input: { query?: string | null; organizationSettings?: unknown; uiLocale?: string | null }): QuotePdfLang {
  const settings = input.organizationSettings && typeof input.organizationSettings === "object" && !Array.isArray(input.organizationSettings)
    ? (input.organizationSettings as Record<string, unknown>)
    : {}
  return asLang(input.query) ?? asLang(settings.language) ?? asLang(settings.locale) ?? asLang(input.uiLocale) ?? "az"
}

function toNumber(value: Prisma.Decimal | string | number): number {
  return typeof value === "number" ? value : Number(value.toString())
}

/**
 * Numbers as the CRM screens write them in the PDF's language (owner 2026-12-05: «2,442.60» in the PDF,
 * «2 442,60» on the screen): az and ru group by a space and mark the decimals with a comma; en keeps
 * «2,442.60». Set once per document by `generateQuotePdf`.
 */
let numberStyle: QuotePdfLang = "en"

function localNumber(n: number, options: Intl.NumberFormatOptions): string {
  const en = n.toLocaleString("en-US", options)
  if (numberStyle === "en") return en
  return en.replace(/[,.]/g, (mark) => (mark === "," ? " " : ","))
}

function fmtNumber(value: Prisma.Decimal | string | number): string {
  const n = toNumber(value)
  if (!Number.isFinite(n)) return String(value)
  return localNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtMoney(value: Prisma.Decimal | string | number, currency: string): string {
  return `${fmtNumber(value)} ${currency}`
}

function fmtQty(value: Prisma.Decimal | string): string {
  const n = toNumber(value)
  if (!Number.isFinite(n)) return String(value)
  // Whole quantities stay whole («24», not «24.00»).
  return localNumber(n, { maximumFractionDigits: 4 })
}

/** dd.mm.yyyy — the way the order PDF and Azerbaijani paperwork write dates. */
function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10).split("-").reverse().join(".")
}

/**
 * Resolve the PDF buyer lines. Precedence:
 *   typed customerName (trimmed, non-empty) → the quote's own company and person (the company, then the
 *   person it is addressed to; a private person alone) → linked deal's company →
 *   `<Deal>: <name>` → "—". Manual name fully overrides the lines below it.
 * Pure + exported so the precedence is unit-testable without rendering a PDF.
 */
export function resolveBuyerName(
  quote: {
    customerName?: string | null
    company?: { name?: string | null } | null
    contact?: { fullName?: string | null } | null
    deal?: { name?: string | null; company?: { name?: string | null } | null } | null
  },
  dealLabel = "Deal",
): string[] {
  const manualName = quote.customerName?.trim()
  if (manualName) return [manualName]
  const own = [quote.company?.name?.trim(), quote.contact?.fullName?.trim()].filter((line): line is string => Boolean(line))
  if (own.length > 0) return own
  const lines: string[] = []
  if (quote.deal?.company?.name) lines.push(quote.deal.company.name)
  if (quote.deal?.name) lines.push(`${dealLabel}: ${quote.deal.name}`)
  return lines.length > 0 ? lines : ["—"]
}

export type QuoteTableColumnKey = "unit" | "qty" | "price" | "discount" | "total"

export interface QuoteTableLayout {
  fontSize: number
  no: { left: number; width: number }
  item: { left: number; width: number }
  /** Right-aligned numeric columns, left to right; `right` is the alignment edge. */
  columns: Array<{ key: QuoteTableColumnKey; header: string; right: number; width: number }>
}

/** Space between two numeric columns, mm — never less, whatever the numbers. */
export const QUOTE_COLUMN_GAP = 5
const TABLE_PAD = 2
const ITEM_MIN_WIDTH = 55

/**
 * Column geometry of the line-items table. Each numeric column is exactly as
 * wide as its widest cell (header included, at the weight it is printed in),
 * and columns are laid right to left with `QUOTE_COLUMN_GAP` between them, so
 * two neighbouring numbers cannot touch. The item column gets the rest; if
 * that is under `ITEM_MIN_WIDTH`, the table steps down a point size (9 → 7).
 */
export function layoutQuoteTable(
  doc: jsPDF,
  font: string,
  input: {
    left: number
    right: number
    rowCount: number
    noHeader: string
    columns: Array<{ key: QuoteTableColumnKey; header: string; values: string[]; boldValues?: boolean }>
  },
): QuoteTableLayout {
  const measure = (text: string, bold: boolean, size: number) => {
    doc.setFont(font, bold ? "bold" : "normal")
    doc.setFontSize(size)
    return doc.getTextWidth(text)
  }
  let layout: QuoteTableLayout | null = null
  for (const size of [9, 8, 7]) {
    const noWidth = Math.max(measure(input.noHeader, true, size), measure(String(Math.max(1, input.rowCount)), false, size))
    const widths = input.columns.map((col) =>
      Math.max(measure(col.header, true, size), ...col.values.map((v) => measure(v, !!col.boldValues, size))),
    )
    let cursor = input.right - TABLE_PAD
    const placed: QuoteTableLayout["columns"] = []
    for (let i = input.columns.length - 1; i >= 0; i -= 1) {
      placed.unshift({ key: input.columns[i].key, header: input.columns[i].header, right: cursor, width: widths[i] })
      cursor -= widths[i] + QUOTE_COLUMN_GAP
    }
    const noLeft = input.left + TABLE_PAD
    const itemLeft = noLeft + noWidth + 3
    layout = {
      fontSize: size,
      no: { left: noLeft, width: noWidth },
      item: { left: itemLeft, width: cursor - itemLeft },
      columns: placed,
    }
    if (layout.item.width >= ITEM_MIN_WIDTH) break
  }
  doc.setFont(font, "normal")
  return layout!
}

export function generateQuotePdf(input: QuotePdfInput): Uint8Array {
  const { quote, organization } = input
  const lang = quotePdfLanguage({ query: input.lang })
  const w = WORDS[lang]
  numberStyle = lang
  const branding = readBranding(organization.branding)
  const requisites = readRequisites(organization.settings)
  const accent = parseHexColor(branding.primaryColor) ?? [60, 60, 60] // neutral grey fallback
  const sellerName = requisites.name ?? branding.companyName ?? organization.name
  const currency = quote.currency

  const doc = new jsPDF({ unit: "mm", format: "a4" })
  // Unicode font so Azerbaijani (ə/İ/ş/ğ) and Cyrillic render instead of mangling under Helvetica.
  const FONT = registerUnicodeFont(doc)
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14
  const bottomLimit = pageHeight - 22
  let y = 18

  const newPage = () => {
    doc.addPage()
    y = 20
  }

  // ── Header band ─────────────────────────────────────────────────
  doc.setFillColor(accent[0], accent[1], accent[2])
  doc.rect(0, 0, pageWidth, 10, "F")

  // Quote number + version + status (right-aligned)
  doc.setFontSize(10)
  doc.setFont(FONT, "normal")
  doc.setTextColor(20, 20, 20)
  const numberText = `${quote.quoteNumber}${quote.version > 1 ? ` · ${w.version(quote.version)}` : ""}`
  doc.text(numberText, pageWidth - margin, y, { align: "right" })
  const numberWidth = doc.getTextWidth(numberText)
  doc.setTextColor(accent[0], accent[1], accent[2])
  doc.setFont(FONT, "bold")
  // Draft, sent and viewed are the CRM's own bookkeeping: the customer's copy says nothing of them.
  const decided = quote.status === "accepted" || quote.status === "rejected" || quote.status === "expired"
  const statusText = decided ? (w.status[quote.status] ?? quote.status.toUpperCase()) : ""
  if (statusText) doc.text(statusText, pageWidth - margin, y + 6, { align: "right" })
  const statusWidth = doc.getTextWidth(statusText)
  doc.setTextColor(20, 20, 20)

  // Title — shrinks rather than run into the number block on the right.
  doc.setFont(FONT, "bold")
  const titleRoom = pageWidth - margin * 2 - Math.max(numberWidth, statusWidth) - 8
  let titleSize = 20
  doc.setFontSize(titleSize)
  while (titleSize > 12 && doc.getTextWidth(w.title) > titleRoom) {
    titleSize -= 1
    doc.setFontSize(titleSize)
  }
  doc.text(w.title, margin, y + 4)

  y += 18

  // ── Seller / Buyer ──────────────────────────────────────────────
  doc.setFont(FONT, "bold")
  doc.setFontSize(9)
  doc.setTextColor(120, 120, 120)
  doc.text(w.from, margin, y)
  doc.text(w.to, pageWidth / 2 + 4, y)

  y += 5
  doc.setFont(FONT, "normal")
  doc.setFontSize(11)
  doc.setTextColor(20, 20, 20)

  // Each column spans to the page midpoint (seller) or the right margin
  // (buyer) with a 4 mm gap; long names wrap instead of overflowing.
  const colWidth = pageWidth / 2 - margin - 4
  const sellerLines = doc.splitTextToSize(sellerName, colWidth) as string[]
  sellerLines.forEach((ln, i) => doc.text(ln, margin, y + i * 5))
  const buyerLines = resolveBuyerName(quote, w.deal).flatMap((ln) => doc.splitTextToSize(ln, colWidth) as string[])
  buyerLines.forEach((line, i) => doc.text(line, pageWidth / 2 + 4, y + i * 5))
  // Under the seller's name: its requisites and the person to talk to (owner 2026-12-05: the PDF named the
  // company and nothing else — no VÖEN, no phone, nobody to call).
  const manager = [quote.creator?.name?.trim(), quote.creator?.email?.trim()].filter(Boolean).join(", ")
  const details = [
    requisites.voen ? `${w.voen} ${requisites.voen}` : null,
    requisites.address ?? null,
    [requisites.phone, requisites.email].filter(Boolean).join(" · ") || null,
    manager ? `${w.manager}: ${manager}` : null,
  ].filter((line): line is string => Boolean(line))
  doc.setFontSize(9)
  doc.setTextColor(90, 90, 90)
  const detailLines = details.flatMap((line) => doc.splitTextToSize(line, colWidth) as string[])
  const detailTop = y + sellerLines.length * 5
  detailLines.forEach((line, i) => doc.text(line, margin, detailTop + i * 4.2))
  doc.setFontSize(11)
  doc.setTextColor(20, 20, 20)
  y += Math.max(sellerLines.length * 5 + detailLines.length * 4.2, buyerLines.length * 5) + 6

  // ── Dates row ───────────────────────────────────────────────────
  doc.setFontSize(9)
  doc.setTextColor(120, 120, 120)
  let dateX = margin
  for (const [label, date] of [[w.issued, quote.createdAt], [w.sent, quote.sentAt]] as const) {
    if (!date) continue
    const text = `${label}: ${fmtDate(date)}`
    doc.text(text, dateX, y)
    dateX += doc.getTextWidth(text) + 8
  }
  if (quote.validUntil) {
    doc.setFont(FONT, "bold")
    doc.text(`${w.validUntil}: ${fmtDate(quote.validUntil)}`, pageWidth - margin, y, { align: "right" })
    doc.setFont(FONT, "normal")
  }
  y += 10

  // ── Lines, in blocks ────────────────────────────────────────────
  // What is paid every month, every year and once never share a sum; what is
  // only offered stands apart and is counted nowhere (src/lib/cpq/blocks.ts).
  type PdfLine = QuotePdfInput["quote"]["lineItems"][number]
  const sortedLines = [...quote.lineItems].sort((a, b) => a.sortOrder - b.sortOrder)
  const blocks = quoteBlocks({
    lines: sortedLines,
    discounts: {
      once: { amount: quote.discountAmount, pct: quote.discountPct },
      month: { pct: quote.monthlyDiscountPct },
      year: { pct: quote.yearlyDiscountPct },
      optional: { pct: quote.optionalDiscountPct },
    },
    vatPct: quote.vatPct,
    termMonths: quote.termMonths,
  })
  // An option under the optional block's discount prints what the customer is offered: its own
  // discount and the block's in the discount column, the offered sum in the amount column — so
  // quantity × price − discount = amount holds on every row, as in the editor and on the link.
  const shownOf = (line: PdfLine): { discount: number; total: number } => {
    const own = toNumber(line.lineDiscountAmount)
    if (line.priceOnRequest || blockOf(line) !== "optional") return { discount: own, total: toNumber(line.lineTotal) }
    const offered = optionalLineFigures(line.lineTotal, blocks.optionalDiscountPct)
    return { discount: Math.round((own + offered.discount) * 100) / 100, total: offered.net }
  }
  const linesOf = (key: BillingPeriod | "optional") => sortedLines.filter((line) => blockOf(line) === key)
  const optionalLines = linesOf("optional")
  // A quote that is one one-time block with nothing optional prints as it always did:
  // one table, one total — no block title over the only block.
  const plain = !blocks.hasRecurring && optionalLines.length === 0
  const pricedLines = sortedLines.filter((line) => !line.priceOnRequest)
  // What one price is for («kamera», «filial») gets a column of its own, as «Ед. изм.» does in
  // an invoice: «8 камера» beside a number is wrong in every language that declines its nouns.
  const unitText = (line: PdfLine) => line.unit?.trim() ?? ""
  const showUnit = pricedLines.some((line) => unitText(line) !== "")
  // The discount column only when some line has one — a column of zeros
  // takes room the item names need.
  const showDiscount = pricedLines.some((line) => shownOf(line).discount > 0.0001)
  const table = layoutQuoteTable(doc, FONT, {
    left: margin,
    right: pageWidth - margin,
    rowCount: sortedLines.length,
    noHeader: w.no,
    columns: [
      ...(showUnit ? [{ key: "unit" as const, header: w.unit, values: pricedLines.map(unitText) }] : []),
      { key: "qty", header: w.qty, values: pricedLines.map((l) => fmtQty(l.quantity)) },
      { key: "price", header: `${w.price}, ${currency}`, values: pricedLines.map((l) => fmtNumber(l.unitPrice)) },
      ...(showDiscount
        ? [{ key: "discount" as const, header: `${w.discount}, ${currency}`, values: pricedLines.map((l) => fmtNumber(shownOf(l).discount)) }]
        : []),
      { key: "total", header: `${w.amount}, ${currency}`, values: pricedLines.map((l) => fmtNumber(shownOf(l).total)), boldValues: true },
    ],
  })
  const size = table.fontSize
  // Matches `lineHeightFactor: 1.15` below (1 pt = 0.3528 mm).
  const lineHeight = size * 1.15 * 0.3528
  const descSize = size - 1
  const descLineHeight = descSize * 1.15 * 0.3528

  const tableHeader = () => {
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.rect(margin, y - 4.5, pageWidth - margin * 2, 7, "F")
    doc.setFont(FONT, "bold")
    doc.setFontSize(size)
    doc.setTextColor(255, 255, 255)
    doc.text(w.no, table.no.left, y)
    doc.text(w.item, table.item.left, y)
    for (const col of table.columns) doc.text(col.header, col.right, y, { align: "right" })
    doc.setTextColor(20, 20, 20)
    doc.setFont(FONT, "normal")
    y += 7.5
  }

  /** The grey lines under a name: the description, then the price scale of a stepped price. */
  const underLines = (line: PdfLine): string[] => {
    doc.setFontSize(descSize)
    const out = line.description ? (doc.splitTextToSize(line.description, table.item.width) as string[]) : []
    const tiers = line.priceOnRequest ? null : readPriceTiers(line.priceTiers)
    if (tiers && tiers.length > 1) {
      // ASCII only («1-5: 25.00; 6+: 20.00»), for the reason the discount's minus below is ASCII:
      // a glyph the font lacks prints the whole string letter by letter.
      const scale = tierRanges(tiers).map((r) => `${r.to === null ? `${r.from}+` : r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`}: ${fmtNumber(r.price)}`).join("; ")
      out.push(...(doc.splitTextToSize(`${w.priceScale}: ${scale}`, table.item.width) as string[]))
    }
    return out
  }

  const drawRows = (lines: PdfLine[], withHeader: boolean) => {
    if (withHeader) tableHeader()
    lines.forEach((line, index) => {
      doc.setFont(FONT, "normal")
      doc.setFontSize(size)
      const nameLines = doc.splitTextToSize(line.productName, table.item.width) as string[]
      const descLines = underLines(line)
      const rowHeight = nameLines.length * lineHeight + descLines.length * descLineHeight + 3
      if (y + rowHeight > bottomLimit) {
        newPage()
        if (withHeader) tableHeader()
      }
      doc.setFontSize(size)
      doc.setTextColor(20, 20, 20)
      doc.text(String(index + 1), table.no.left, y)
      doc.text(nameLines, table.item.left, y, { lineHeightFactor: 1.15 })
      if (line.priceOnRequest) {
        doc.text(w.onRequest, pageWidth - margin - 2, y, { align: "right" })
      } else {
        const cells: Record<QuoteTableColumnKey, string> = {
          unit: unitText(line),
          qty: fmtQty(line.quantity),
          price: fmtNumber(line.unitPrice),
          discount: fmtNumber(shownOf(line).discount),
          total: fmtNumber(shownOf(line).total),
        }
        for (const col of table.columns) {
          doc.setFont(FONT, col.key === "total" ? "bold" : "normal")
          doc.text(cells[col.key], col.right, y, { align: "right" })
        }
      }
      doc.setFont(FONT, "normal")
      if (descLines.length > 0) {
        doc.setFontSize(descSize)
        doc.setTextColor(120, 120, 120)
        doc.text(descLines, table.item.left, y + nameLines.length * lineHeight, { lineHeightFactor: 1.15 })
        doc.setTextColor(20, 20, 20)
      }
      y += rowHeight
      doc.setDrawColor(230)
      doc.line(margin, y - 3, pageWidth - margin, y - 3)
    })
  }

  const blockTitle = (title: string, aside?: string) => {
    if (y + 26 > bottomLimit) newPage()
    doc.setFont(FONT, "bold")
    doc.setFontSize(12)
    doc.setTextColor(20, 20, 20)
    doc.text(title, margin, y)
    if (aside) {
      doc.setFont(FONT, "normal")
      doc.setFontSize(9)
      doc.setTextColor(120, 120, 120)
      doc.text(aside, pageWidth - margin, y, { align: "right" })
      doc.setTextColor(20, 20, 20)
    }
    y += 7
  }

  // ASCII `-` (not U+2212): a font lacking the Unicode minus falls back to
  // per-character rendering («− 3 0 0 . 0 0 A Z N», caught in PROD smoke).
  const figureRows = (figures: BlockFigures, withSubtotal: boolean): Array<{ label: string; value: string }> => {
    const rows: Array<{ label: string; value: string }> = []
    if (withSubtotal) rows.push({ label: w.subtotal, value: fmtMoney(figures.gross, currency) })
    if (figures.discount > 0) {
      rows.push({ label: figures.discountPct ? `${w.discount} (${figures.discountPct.toFixed(2)}%)` : w.discount, value: `-${fmtMoney(figures.discount, currency)}` })
    }
    if (figures.vat > 0) rows.push({ label: w.vat(String(blocks.vatPct)), value: fmtMoney(figures.vat, currency) })
    return rows
  }

  /** Right-aligned label / value rows; the value column is as wide as its widest value. */
  const drawFigureRows = (rows: Array<{ label: string; value: string }>, strong: { label: string; value: string } | null) => {
    doc.setFont(FONT, "normal")
    doc.setFontSize(10)
    const plainWidth = Math.max(0, ...rows.map((r) => doc.getTextWidth(r.value)))
    doc.setFont(FONT, "bold")
    const strongWidth = strong ? doc.getTextWidth(strong.value) : 0
    const valueX = pageWidth - margin - 2
    const labelX = valueX - Math.max(plainWidth, strongWidth, 28) - 8
    doc.setFont(FONT, "normal")
    for (const row of rows) {
      doc.text(row.label, labelX, y, { align: "right" })
      doc.text(row.value, valueX, y, { align: "right" })
      y += 5.5
    }
    if (strong) {
      doc.setFont(FONT, "bold")
      doc.text(strong.label, labelX, y, { align: "right" })
      doc.text(strong.value, valueX, y, { align: "right" })
      doc.setFont(FONT, "normal")
      y += 5.5
    }
  }

  if (plain) {
    drawRows(linesOf("once"), true)
    y += 4

    // ── Totals panel (right-aligned) ──────────────────────────────
    if (y > bottomLimit - 30) newPage()
    const rows = figureRows(blocks.once, true)
    const totalValue = fmtMoney(blocks.once.total, currency)
    // The value column is as wide as its widest value, so a long total cannot
    // run into its label.
    doc.setFont(FONT, "normal")
    doc.setFontSize(10)
    const plainWidth = Math.max(...rows.map((r) => doc.getTextWidth(r.value)))
    doc.setFont(FONT, "bold")
    doc.setFontSize(12)
    const totalWidth = doc.getTextWidth(totalValue)
    const totalLabelWidth = doc.getTextWidth(w.total)
    const valueX = pageWidth - margin
    const labelX = valueX - Math.max(plainWidth, totalWidth, 30) - 8

    doc.setFont(FONT, "normal")
    doc.setFontSize(10)
    for (const row of rows) {
      doc.text(row.label, labelX, y, { align: "right" })
      doc.text(row.value, valueX, y, { align: "right" })
      y += 6
    }

    // Total band — starts left of the right-aligned label by its own width,
    // so the whole label sits inside the band at any language and font.
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.setFont(FONT, "bold")
    doc.setFontSize(12)
    const bandLeft = labelX - totalLabelWidth - 6
    doc.rect(bandLeft, y - 4, pageWidth - margin - bandLeft, 9, "F")
    doc.setTextColor(255, 255, 255)
    doc.text(w.total, labelX, y + 2, { align: "right" })
    doc.text(totalValue, valueX - 2, y + 2, { align: "right" })
    doc.setTextColor(20, 20, 20)
    doc.setFont(FONT, "normal")
    doc.setFontSize(10)
    y += 16
  } else {
    for (const key of BLOCK_KEYS) {
      const figures = blocks[key]
      if (figures.lineCount === 0) continue
      blockTitle(w.block[key])
      drawRows(linesOf(key), true)
      y += 2
      if (y + 20 > bottomLimit) newPage()
      drawFigureRows(figureRows(figures, figures.discount > 0), { label: w.blockTotal[key], value: fmtMoney(figures.total, currency) })
      y += 7
    }
    if (optionalLines.length > 0) {
      blockTitle(w.optionalTitle, w.notInTotal)
      drawRows(optionalLines, true)
      if (optionalLines.some((line) => !line.priceOnRequest && optionalLineFigures(line.lineTotal, blocks.optionalDiscountPct).discount > 0)) {
        y += 2
        if (y + 8 > bottomLimit) newPage()
        doc.setFont(FONT, "normal")
        doc.setFontSize(10)
        doc.text(w.optionalDiscount(blocks.optionalDiscountPct.toFixed(2)), pageWidth - margin - 2, y, { align: "right" })
        y += 5.5
      }
      y += 6
    }

    // ── What the customer pays, side by side — never added into one sum ──
    const boxes: Array<{ label: string; value: string; strong?: boolean }> = []
    if (blocks.once.lineCount > 0) boxes.push({ label: w.block.once, value: fmtMoney(blocks.once.total, currency) })
    if (blocks.month.lineCount > 0) boxes.push({ label: w.block.month, value: fmtMoney(blocks.month.total, currency) })
    if (blocks.year.lineCount > 0) boxes.push({ label: w.block.year, value: fmtMoney(blocks.year.total, currency) })
    // The sum over the term only when the seller ticked it on this quote (owner 2026-12-11: «годовая сумма пугает»,
    // then «чтоб при желании можно указывать»). 12 months when the quote names no term, as the quote counts it.
    if (quote.showTermTotal && blocks.hasRecurring) boxes.push({ label: w.forMonths(blocks.countedMonths), value: fmtMoney(blocks.contractValue, currency), strong: true })
    if (boxes.length > 0) {
      const boxHeight = 16
      if (y + boxHeight + 4 > bottomLimit) newPage()
      const gap = 4
      const boxWidth = (pageWidth - margin * 2 - gap * (boxes.length - 1)) / boxes.length
      boxes.forEach((box, index) => {
        const x = margin + index * (boxWidth + gap)
        if (box.strong) {
          doc.setDrawColor(accent[0], accent[1], accent[2])
          doc.setLineWidth(0.6)
        } else {
          doc.setDrawColor(200)
          doc.setLineWidth(0.2)
        }
        doc.roundedRect(x, y, boxWidth, boxHeight, 1.5, 1.5, "S")
        doc.setFont(FONT, "normal")
        doc.setFontSize(8)
        doc.setTextColor(120, 120, 120)
        doc.text(box.label, x + 3, y + 5.5)
        doc.setFont(FONT, "bold")
        doc.setTextColor(20, 20, 20)
        let valueSize = 12
        doc.setFontSize(valueSize)
        while (valueSize > 8 && doc.getTextWidth(box.value) > boxWidth - 6) {
          valueSize -= 1
          doc.setFontSize(valueSize)
        }
        doc.text(box.value, x + 3, y + 12)
      })
      doc.setLineWidth(0.2)
      doc.setFont(FONT, "normal")
      y += boxHeight + 8
    }
  }

  // ── What the totals do not say by themselves ────────────────────
  const remarks: string[] = []
  if (quote.trialDays && quote.trialDays > 0) remarks.push(w.trial(quote.trialDays))
  remarks.push(blocks.vatPct > 0 ? w.vatNote(String(blocks.vatPct)) : w.vatIncludedNote)
  if (remarks.length > 0) {
    doc.setFont(FONT, "normal")
    doc.setFontSize(9)
    doc.setTextColor(60, 60, 60)
    for (const remark of remarks) {
      for (const remarkLine of doc.splitTextToSize(remark, pageWidth - margin * 2) as string[]) {
        if (y > bottomLimit) newPage()
        doc.text(remarkLine, margin, y)
        y += 4.5
      }
    }
    doc.setTextColor(20, 20, 20)
    y += 4
  }

  // ── Notes ───────────────────────────────────────────────────────
  if (quote.notes) {
    doc.setFontSize(9)
    const noteLines = doc.splitTextToSize(quote.notes, pageWidth - margin * 2) as string[]
    if (y + 10 > bottomLimit) newPage()
    doc.setFont(FONT, "bold")
    doc.setTextColor(120, 120, 120)
    doc.text(w.notes, margin, y)
    y += 5
    doc.setFont(FONT, "normal")
    doc.setTextColor(60, 60, 60)
    for (const noteLine of noteLines) {
      if (y > bottomLimit) newPage()
      doc.text(noteLine, margin, y)
      y += 4
    }
  }

  // ── Footer on every page ────────────────────────────────────────
  const pages = doc.getNumberOfPages()
  doc.setFontSize(8)
  doc.setFont(FONT, "normal")
  // One line, clear of the page number on the right, however long the seller's name.
  const generated = (doc.splitTextToSize(`${w.generated} ${fmtDate(new Date())} · ${sellerName} · ${quote.quoteNumber}`, pageWidth - margin * 2 - 30) as string[])[0]
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    doc.setFontSize(8)
    doc.setTextColor(150, 150, 150)
    doc.setFont(FONT, "normal")
    doc.text(generated, margin, pageHeight - 8)
    doc.text(`${w.page} ${page} / ${pages}`, pageWidth - margin, pageHeight - 8, { align: "right" })
  }

  return new Uint8Array(doc.output("arraybuffer"))
}
