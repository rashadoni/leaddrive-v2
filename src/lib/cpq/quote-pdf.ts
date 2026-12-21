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
 * Look and page breaks (2026-12-21, owner on KP-2026-006: «что за ужасное оформление… чтоб таких
 * косяков не было с переходом страниц»): what the customer pays stands at the top, under the two
 * parties; a line's description runs the whole width of the table instead of the narrow item column;
 * and nothing is left alone at a page's edge — a block's title and its table header go with their
 * first row, a short row is never cut, a long one keeps at least two lines on each side, a block's
 * total stays with its last row and the note's title with its text (`QUOTE_ROW_SPLITS_ABOVE`).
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
  /** Over the rest of a long line that goes on over the page. */
  continued: string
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
    continued: "davamı",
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
    continued: "продолжение",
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
    continued: "continued",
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

type RGB = [number, number, number]

const INK: RGB = [29, 26, 24]
const MUTED: RGB = [112, 106, 100]
const SOFT: RGB = [150, 144, 138]
const HAIR: RGB = [226, 222, 216]
const PAPER: RGB = [247, 245, 242]
const HEAD_FILL: RGB = [240, 237, 233]
const HEAD_INK: RGB = [84, 79, 74]

/** A row taller than this (mm) may go on over the page; a shorter one moves to the next page whole. */
export const QUOTE_ROW_SPLITS_ABOVE = 50
/** The lowest a line of the document may stand, mm from the top of an A4 page; the footer is below. */
export const QUOTE_PAGE_BOTTOM = 277

const BULLET = /^[•·\-–—*]\s+(.+)$/

export function generateQuotePdf(input: QuotePdfInput): Uint8Array {
  const { quote, organization } = input
  const lang = quotePdfLanguage({ query: input.lang })
  const w = WORDS[lang]
  numberStyle = lang
  const branding = readBranding(organization.branding)
  const requisites = readRequisites(organization.settings)
  const accent: RGB = parseHexColor(branding.primaryColor) ?? INK
  // Words on the accent: dark on a light brand colour, white on a dark one.
  const onAccent: RGB = accent[0] * 0.299 + accent[1] * 0.587 + accent[2] * 0.114 > 165 ? INK : [255, 255, 255]
  const onAccentSoft: RGB = [0, 1, 2].map((i) => Math.round(onAccent[i] * 0.72 + accent[i] * 0.28)) as RGB
  const sellerName = requisites.name ?? branding.companyName ?? organization.name
  const currency = quote.currency

  const doc = new jsPDF({ unit: "mm", format: "a4" })
  // Unicode font so Azerbaijani (ə/İ/ş/ğ) and Cyrillic render instead of mangling under Helvetica.
  const FONT = registerUnicodeFont(doc)
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 16
  const right = pageWidth - margin
  const contentWidth = pageWidth - margin * 2
  const pageTop = 22
  const bottomLimit = QUOTE_PAGE_BOTTOM
  let y = 0

  const setText = (size: number, bold = false, color: RGB = INK) => {
    doc.setFont(FONT, bold ? "bold" : "normal")
    doc.setFontSize(size)
    doc.setTextColor(color[0], color[1], color[2])
  }
  /** Wraps in the font `setText` chose last. */
  const wrap = (text: string, width: number) => doc.splitTextToSize(text, width) as string[]
  const fill = (color: RGB) => doc.setFillColor(color[0], color[1], color[2])
  const hairline = (at: number) => {
    doc.setDrawColor(HAIR[0], HAIR[1], HAIR[2])
    doc.setLineWidth(0.2)
    doc.line(margin, at, right, at)
  }
  const newPage = () => {
    doc.addPage()
    y = pageTop
  }

  // ── Title, number, dates ────────────────────────────────────────
  setText(11, true)
  const numberText = `${quote.quoteNumber}${quote.version > 1 ? ` · ${w.version(quote.version)}` : ""}`
  doc.text(numberText, right, 18.5, { align: "right" })
  const numberWidth = doc.getTextWidth(numberText)
  // Draft, sent and viewed are the CRM's own bookkeeping: the customer's copy says nothing of them.
  const decided = quote.status === "accepted" || quote.status === "rejected" || quote.status === "expired"
  const statusText = decided ? (w.status[quote.status] ?? quote.status.toUpperCase()) : ""
  setText(9, true, accent)
  if (statusText) doc.text(statusText, right, 24, { align: "right" })
  const statusWidth = doc.getTextWidth(statusText)

  // Title — shrinks rather than run into the number block on the right.
  setText(20, true)
  const titleRoom = contentWidth - Math.max(numberWidth, statusWidth) - 8
  let titleSize = 20
  while (titleSize > 12 && doc.getTextWidth(w.title) > titleRoom) {
    titleSize -= 1
    doc.setFontSize(titleSize)
  }
  doc.text(w.title, margin, 22)

  y = 30
  setText(9, false, MUTED)
  let dateX = margin
  for (const [label, date] of [[w.issued, quote.createdAt], [w.sent, quote.sentAt]] as const) {
    if (!date) continue
    const text = `${label}: ${fmtDate(date)}`
    doc.text(text, dateX, y)
    dateX += doc.getTextWidth(text) + 8
  }
  if (quote.validUntil) {
    setText(9, true)
    doc.text(`${w.validUntil}: ${fmtDate(quote.validUntil)}`, right, y, { align: "right" })
  }
  y += 5.5

  // ── Seller / buyer, a card each ─────────────────────────────────
  const gap = 6
  const colWidth = (contentWidth - gap) / 2
  const col2 = margin + colWidth + gap
  const pad = 4.5
  const inner = colWidth - pad * 2
  setText(11, true)
  const sellerLines = wrap(sellerName, inner)
  const buyer = resolveBuyerName(quote, w.deal)
  const buyerHead = wrap(buyer[0], inner)
  setText(9.5)
  const buyerRest = buyer.slice(1).flatMap((line) => wrap(line, inner))
  // Under the seller's name: its requisites and the person to talk to (owner 2026-12-05: the PDF named the
  // company and nothing else — no VÖEN, no phone, nobody to call).
  const manager = [quote.creator?.name?.trim(), quote.creator?.email?.trim()].filter(Boolean).join(", ")
  const details = [
    requisites.voen ? `${w.voen} ${requisites.voen}` : null,
    requisites.address ?? null,
    [requisites.phone, requisites.email].filter(Boolean).join(" · ") || null,
    manager ? `${w.manager}: ${manager}` : null,
  ].filter((line): line is string => Boolean(line))
  setText(8.5)
  const detailLines = details.flatMap((line) => wrap(line, inner))
  const sellerBody = (sellerLines.length - 1) * 5.2 + (detailLines.length > 0 ? 4.9 + (detailLines.length - 1) * 4.1 : 0)
  const buyerBody = (buyerHead.length - 1) * 5.2 + (buyerRest.length > 0 ? 5 + (buyerRest.length - 1) * 4.6 : 0)
  const cardTop = y
  const cardHeight = pad + 2.4 + 6 + Math.max(sellerBody, buyerBody) + pad - 0.6
  fill(PAPER)
  doc.roundedRect(margin, cardTop, colWidth, cardHeight, 2, 2, "F")
  doc.roundedRect(col2, cardTop, colWidth, cardHeight, 2, 2, "F")
  setText(7.5, true, SOFT)
  doc.text(w.from, margin + pad, cardTop + pad + 2.4)
  doc.text(w.to, col2 + pad, cardTop + pad + 2.4)
  const nameTop = cardTop + pad + 2.4 + 6
  setText(11, true)
  sellerLines.forEach((line, i) => doc.text(line, margin + pad, nameTop + i * 5.2))
  buyerHead.forEach((line, i) => doc.text(line, col2 + pad, nameTop + i * 5.2))
  setText(8.5, false, MUTED)
  detailLines.forEach((line, i) => doc.text(line, margin + pad, nameTop + (sellerLines.length - 1) * 5.2 + 4.9 + i * 4.1))
  setText(9.5, false, MUTED)
  buyerRest.forEach((line, i) => doc.text(line, col2 + pad, nameTop + (buyerHead.length - 1) * 5.2 + 5 + i * 4.6))
  y = cardTop + cardHeight + gap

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
  // A quote that is one one-time block with nothing optional prints one table and one total —
  // no block title over the only block, no sums at the top.
  const plain = !blocks.hasRecurring && optionalLines.length === 0

  // ── What the totals do not say by themselves ────────────────────
  const remarks: string[] = []
  if (quote.trialDays && quote.trialDays > 0) remarks.push(w.trial(quote.trialDays))
  remarks.push(blocks.vatPct > 0 ? w.vatNote(String(blocks.vatPct)) : w.vatIncludedNote)

  // ── What the customer pays, side by side — never added into one sum ──
  // It stands at the top: the price is the first thing the customer looks for.
  if (!plain) {
    const boxes: Array<{ label: string; value: string; term?: boolean }> = []
    for (const key of BLOCK_KEYS) {
      if (blocks[key].lineCount > 0) boxes.push({ label: w.block[key], value: fmtMoney(blocks[key].total, currency) })
    }
    // The sum over the term only when the seller ticked it on this quote (owner 2026-12-11: «годовая сумма пугает»,
    // then «чтоб при желании можно указывать»). 12 months when the quote names no term, as the quote counts it.
    if (quote.showTermTotal && blocks.hasRecurring) boxes.push({ label: w.forMonths(blocks.countedMonths), value: fmtMoney(blocks.contractValue, currency), term: true })
    const boxHeight = boxes.length > 0 ? 20 : 0
    const boxWidth = boxes.length === 1 ? colWidth : (contentWidth - gap * (boxes.length - 1)) / Math.max(1, boxes.length)
    boxes.forEach((box, index) => {
      const x = margin + index * (boxWidth + gap)
      if (box.term) {
        // The term's sum is what the payments add up to, not one more payment: an outline, not a filled card.
        doc.setDrawColor(accent[0], accent[1], accent[2])
        doc.setLineWidth(0.5)
        doc.roundedRect(x + 0.25, y + 0.25, boxWidth - 0.5, boxHeight - 0.5, 2, 2, "S")
        doc.setLineWidth(0.2)
      } else {
        fill(accent)
        doc.roundedRect(x, y, boxWidth, boxHeight, 2, 2, "F")
      }
      setText(8.5, false, box.term ? MUTED : onAccentSoft)
      doc.text(box.label, x + pad, y + 6.8)
      setText(16, true, box.term ? INK : onAccent)
      let valueSize = 16
      while (valueSize > 9 && doc.getTextWidth(box.value) > boxWidth - pad * 2) {
        valueSize -= 1
        doc.setFontSize(valueSize)
      }
      doc.text(box.value, x + pad, y + 15)
    })
    setText(9, false, MUTED)
    if (boxes.length === 1) {
      // One sum: what it does not say stands beside it.
      const lines = remarks.flatMap((remark) => wrap(remark, colWidth - pad))
      const top = y + Math.max(5.5, (boxHeight - (lines.length - 1) * 4.4) / 2 + 1.2)
      lines.forEach((line, i) => doc.text(line, col2 + pad, top + i * 4.4))
      y = Math.max(y + boxHeight, top + (lines.length - 1) * 4.4 + 2)
    } else {
      y += boxHeight
      for (const line of remarks.flatMap((remark) => wrap(remark, contentWidth))) {
        y += boxes.length > 0 || line !== remarks[0] ? 5 : 3
        doc.text(line, margin, y)
      }
    }
    y += 11
  } else {
    y += 4
  }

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
    right,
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
  const MM = 0.3528 // one point
  const nameSize = size + 0.5
  const nameStep = nameSize * 1.2 * MM
  // One point under the table's size, but never under 7.5: a table that stepped down to fit its columns keeps a readable description.
  const descSize = Math.min(size, Math.max(7.5, size - 1))
  const descStep = descSize * 1.36 * MM
  // The description runs under the whole row, not under the name alone: the narrow item column
  // made a paragraph a ragged strip and left half the page empty beside it.
  const descWidth = right - TABLE_PAD - table.item.left
  const BULLET_INDENT = 3.2
  const HEADER_STEP = 9.2
  const ROW_FOOT = 3 // under a row's last baseline, to its hairline
  const ROW_GAP = 5.6 // from the hairline to the next row's first baseline

  const tableHeader = () => {
    fill(HEAD_FILL)
    doc.roundedRect(margin, y - 4.9, contentWidth, 7.4, 1, 1, "F")
    setText(size, true, HEAD_INK)
    doc.text(w.no, table.no.left, y)
    doc.text(w.item, table.item.left, y)
    for (const col of table.columns) doc.text(col.header, col.right, y, { align: "right" })
    y += HEADER_STEP
  }

  interface Under { text: string; bullet: boolean; step: number }
  interface Row { line: PdfLine; index: number; name: string[]; under: Under[]; height: number }

  /** The grey lines under a name: the description by its paragraphs and bullets, then the price scale of a stepped price. */
  const underLines = (line: PdfLine): Under[] => {
    setText(descSize)
    const out: Under[] = []
    const paragraphs = (line.description ?? "").split(/\r?\n/).map((part) => part.trim()).filter(Boolean)
    const tiers = line.priceOnRequest ? null : readPriceTiers(line.priceTiers)
    if (tiers && tiers.length > 1) {
      // ASCII only («1-5: 25.00; 6+: 20.00»), for the reason the discount's minus below is ASCII:
      // a glyph the font lacks prints the whole string letter by letter.
      const scale = tierRanges(tiers).map((r) => `${r.to === null ? `${r.from}+` : r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`}: ${fmtNumber(r.price)}`).join("; ")
      paragraphs.push(`${w.priceScale}: ${scale}`)
    }
    for (const paragraph of paragraphs) {
      const bullet = BULLET.exec(paragraph)
      const lines = wrap(bullet ? bullet[1] : paragraph, descWidth - (bullet ? BULLET_INDENT : 0))
      lines.forEach((text, i) => {
        // The first line under the name stands a little off it; a new paragraph a little off the last.
        const step = out.length === 0 ? descStep + 1.1 : descStep + (i === 0 ? 0.8 : 0)
        out.push({ text: bullet ? (i === 0 ? `• ${text}` : `  ${text}`) : text, bullet: Boolean(bullet), step })
      })
    }
    return out
  }

  const rowOf = (line: PdfLine, index: number): Row => {
    setText(nameSize, true)
    const name = wrap(line.productName, table.item.width)
    const under = underLines(line)
    const height = (name.length - 1) * nameStep + under.reduce((sum, item) => sum + item.step, 0) + ROW_FOOT + ROW_GAP
    return { line, index, name, under, height }
  }

  const drawHead = (row: Row) => {
    const { line } = row
    setText(size, false, SOFT)
    doc.text(String(row.index + 1), table.no.left, y)
    setText(nameSize, true)
    row.name.forEach((text, i) => doc.text(text, table.item.left, y + i * nameStep))
    if (line.priceOnRequest) {
      setText(size, false, MUTED)
      doc.text(w.onRequest, right - TABLE_PAD, y, { align: "right" })
      return
    }
    const cells: Record<QuoteTableColumnKey, string> = {
      unit: unitText(line),
      qty: fmtQty(line.quantity),
      price: fmtNumber(line.unitPrice),
      // A line without a discount leaves the cell empty: a column of «0,00» reads as a column of prices.
      discount: shownOf(line).discount > 0.0001 ? fmtNumber(shownOf(line).discount) : "",
      total: fmtNumber(shownOf(line).total),
    }
    for (const col of table.columns) {
      setText(size, col.key === "total", col.key === "unit" ? MUTED : INK)
      doc.text(cells[col.key], col.right, y, { align: "right" })
    }
  }

  const drawUnder = (item: Under, at: number) => {
    setText(descSize, false, MUTED)
    if (!item.bullet) {
      doc.text(item.text, table.item.left, at)
      return
    }
    // One run a line: the bullet is a part of the first line's text, the next lines hang under its words.
    const first = item.text.startsWith("• ")
    doc.text(first ? "•" : "", table.item.left, at)
    doc.text(item.text.slice(2), table.item.left + BULLET_INDENT, at)
  }

  /**
   * One row at `y`. `tail` is what must stand on the same page under the row's end (its block's
   * total): the row takes it along rather than leave it alone at the top of the next page.
   */
  const drawRow = (row: Row, tail: number) => {
    const close = (last: number) => {
      y = last + ROW_FOOT
      hairline(y)
      y += ROW_GAP
    }
    const whole = () => {
      drawHead(row)
      let at = y + (row.name.length - 1) * nameStep
      for (const item of row.under) {
        at += item.step
        drawUnder(item, at)
      }
      close(at)
    }
    const room = (height: number) => y + height - ROW_GAP + tail <= bottomLimit
    if (room(row.height)) return whole()
    if (row.height <= QUOTE_ROW_SPLITS_ABOVE) {
      // A short row is never cut in two.
      newPage()
      tableHeader()
      return whole()
    }
    // A long row goes on over the page: its name with at least three lines here …
    const head = (row.name.length - 1) * nameStep + row.under.slice(0, 3).reduce((sum, item) => sum + item.step, 0)
    if (y + head > bottomLimit) {
      newPage()
      tableHeader()
    }
    drawHead(row)
    let at = y + (row.name.length - 1) * nameStep
    row.under.forEach((item, i) => {
      const rest = row.under.slice(i).reduce((sum, next) => sum + next.step, 0) + ROW_FOOT + tail
      const left = row.under.length - i
      // … and at least two on the next one, the block's total with them.
      const lonely = left === 2 && at + rest > bottomLimit
      if (i > 0 && (at + item.step > bottomLimit || lonely)) {
        newPage()
        tableHeader()
        setText(descSize, true, MUTED)
        doc.text(`${wrap(row.line.productName, descWidth - 30)[0]} (${w.continued})`, table.item.left, y)
        at = y + 1.2
      }
      at += item.step
      drawUnder(item, at)
    })
    close(at)
  }

  /** The rows of one table; `tail` goes with the last of them. */
  const drawRows = (lines: PdfLine[], tail: number) => {
    const rows = lines.map(rowOf)
    // The table's header never stands without a row under it: with the whole first row, or with
    // the start of a long one.
    const first = rows[0]
    if (first) {
      const firstNeed = first.height > QUOTE_ROW_SPLITS_ABOVE
        ? (first.name.length - 1) * nameStep + first.under.slice(0, 3).reduce((sum, item) => sum + item.step, 0)
        : first.height - ROW_GAP + (rows.length === 1 ? tail : 0)
      if (y + HEADER_STEP + firstNeed > bottomLimit) newPage()
    }
    tableHeader()
    rows.forEach((row, i) => drawRow(row, i === rows.length - 1 ? tail : 0))
  }

  /** What a block's title needs under it on its page: the header and the first row (or its start). */
  const blockStart = (lines: PdfLine[], tail: number): number => {
    const first = lines[0] ? rowOf(lines[0], 0) : null
    if (!first) return HEADER_STEP
    const firstNeed = first.height > QUOTE_ROW_SPLITS_ABOVE
      ? (first.name.length - 1) * nameStep + first.under.slice(0, 3).reduce((sum, item) => sum + item.step, 0)
      : first.height - ROW_GAP + (lines.length === 1 ? tail : 0)
    return HEADER_STEP + firstNeed
  }

  const TITLE_STEP = 8.4
  const blockTitle = (title: string, aside: string | undefined, need: number) => {
    if (y + TITLE_STEP + need > bottomLimit) newPage()
    fill(accent)
    doc.rect(margin, y - 4.2, 1.3, 5.4, "F")
    setText(12.5, true)
    doc.text(title, margin + 3.8, y)
    if (aside) {
      setText(8.5, false, MUTED)
      doc.text(aside, right, y, { align: "right" })
    }
    y += TITLE_STEP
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

  const FIGURE_STEP = 5.4
  const STRONG_HEIGHT = 8.6
  const STRONG_GAP = 2.6 // between the last plain figure and the total's band
  /** The height of a block's figures under its last row, to their lowest ink. */
  const figuresHeight = (rows: number) => rows * FIGURE_STEP + (rows > 0 ? STRONG_GAP : 0) + STRONG_HEIGHT - 2.4

  /** Right-aligned label / value rows; the value column is as wide as its widest value. */
  const drawFigureRows = (rows: Array<{ label: string; value: string }>, strong: { label: string; value: string }) => {
    setText(9.5)
    const plainWidth = Math.max(0, ...rows.map((r) => doc.getTextWidth(r.value)))
    setText(11.5, true)
    const strongWidth = doc.getTextWidth(strong.value)
    const valueX = right - TABLE_PAD
    const labelX = valueX - Math.max(plainWidth, strongWidth, 28) - 8
    for (const row of rows) {
      setText(9.5, false, MUTED)
      doc.text(row.label, labelX, y, { align: "right" })
      setText(9.5)
      doc.text(row.value, valueX, y, { align: "right" })
      y += FIGURE_STEP
    }
    if (rows.length > 0) y += STRONG_GAP
    setText(9.5, false, MUTED)
    const labelWidth = doc.getTextWidth(strong.label)
    fill(PAPER)
    doc.roundedRect(labelX - labelWidth - 4, y - 5.6, right - (labelX - labelWidth - 4), STRONG_HEIGHT, 1.5, 1.5, "F")
    doc.text(strong.label, labelX, y, { align: "right" })
    setText(11.5, true)
    doc.text(strong.value, valueX, y, { align: "right" })
    y += STRONG_HEIGHT - 2.4
  }

  if (plain) {
    const rows = figureRows(blocks.once, true)
    const TOTAL_BAND = 9.5
    drawRows(linesOf("once"), rows.length * 6 + 2 + TOTAL_BAND)

    // ── Totals panel (right-aligned) ──────────────────────────────
    const totalValue = fmtMoney(blocks.once.total, currency)
    // The value column is as wide as its widest value, so a long total cannot
    // run into its label.
    setText(10)
    const plainWidth = Math.max(...rows.map((r) => doc.getTextWidth(r.value)))
    setText(12, true)
    const totalWidth = doc.getTextWidth(totalValue)
    const totalLabelWidth = doc.getTextWidth(w.total)
    const valueX = right - TABLE_PAD
    const labelX = valueX - Math.max(plainWidth, totalWidth, 30) - 8
    for (const row of rows) {
      setText(10, false, MUTED)
      doc.text(row.label, labelX, y, { align: "right" })
      setText(10)
      doc.text(row.value, valueX, y, { align: "right" })
      y += 6
    }
    y += 2
    // Total band — starts left of the right-aligned label by its own width,
    // so the whole label sits inside the band at any language and font.
    fill(accent)
    const bandLeft = labelX - totalLabelWidth - 6
    doc.roundedRect(bandLeft, y - 4.5, right - bandLeft, TOTAL_BAND, 1.5, 1.5, "F")
    setText(12, true, onAccent)
    doc.text(w.total, labelX, y + 1.8, { align: "right" })
    doc.text(totalValue, valueX, y + 1.8, { align: "right" })
    y += TOTAL_BAND + 3
    setText(9, false, MUTED)
    for (const line of remarks.flatMap((remark) => wrap(remark, contentWidth))) {
      if (y + 2 > bottomLimit) newPage()
      doc.text(line, margin, y)
      y += 4.5
    }
    y += 6
  } else {
    for (const key of BLOCK_KEYS) {
      const figures = blocks[key]
      if (figures.lineCount === 0) continue
      const rows = figureRows(figures, figures.discount > 0)
      const tail = figuresHeight(rows.length)
      blockTitle(w.block[key], undefined, blockStart(linesOf(key), tail))
      drawRows(linesOf(key), tail)
      drawFigureRows(rows, { label: w.blockTotal[key], value: fmtMoney(figures.total, currency) })
      y += 12
    }
    if (optionalLines.length > 0) {
      const discounted = optionalLines.some((line) => !line.priceOnRequest && optionalLineFigures(line.lineTotal, blocks.optionalDiscountPct).discount > 0)
      const tail = discounted ? 2 : 0
      blockTitle(w.optionalTitle, w.notInTotal, blockStart(optionalLines, tail))
      drawRows(optionalLines, tail)
      if (discounted) {
        setText(9, false, MUTED)
        doc.text(w.optionalDiscount(blocks.optionalDiscountPct.toFixed(2)), right - TABLE_PAD, y, { align: "right" })
        y += 5.5
      }
      y += 4
    }
  }

  // ── Notes, a card ───────────────────────────────────────────────
  if (quote.notes) {
    setText(9)
    const noteStep = 4.4
    let lines = quote.notes.split(/\r?\n/).flatMap((part) => (part.trim() ? wrap(part.trim(), contentWidth - pad * 2) : []))
    let titled = false
    while (lines.length > 0) {
      const titleRoom = titled ? 0 : 5.6
      const fits = Math.floor((bottomLimit - y - pad * 2 - titleRoom + 2) / noteStep)
      // Never the title alone, never one line alone on either side of a page.
      let take = Math.min(lines.length, fits)
      if (lines.length - take === 1) take -= 1
      if (take < Math.min(2, lines.length)) {
        newPage()
        continue
      }
      const height = pad + titleRoom + (take - 1) * noteStep + 3 + pad - 0.5
      fill(PAPER)
      doc.roundedRect(margin, y, contentWidth, height, 2, 2, "F")
      let at = y + pad + 2.4
      if (!titled) {
        setText(7.5, true, SOFT)
        doc.text(w.notes, margin + pad, at)
        at += titleRoom
        titled = true
      }
      setText(9, false, [66, 61, 57])
      lines.slice(0, take).forEach((line, i) => doc.text(line, margin + pad, at + i * noteStep))
      lines = lines.slice(take)
      y += height + 4
      if (lines.length > 0) newPage()
    }
  }

  // ── The accent line and the footer, on every page ───────────────
  const pages = doc.getNumberOfPages()
  setText(8, false, SOFT)
  // One line, clear of the page number on the right, however long the seller's name.
  const generated = wrap(`${w.generated} ${fmtDate(new Date())} · ${sellerName} · ${quote.quoteNumber}`, contentWidth - 30)[0]
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    fill(accent)
    doc.rect(0, 0, pageWidth, 3, "F")
    hairline(pageHeight - 14)
    setText(8, false, SOFT)
    doc.text(generated, margin, pageHeight - 8.5)
    doc.text(`${w.page} ${page} / ${pages}`, right, pageHeight - 8.5, { align: "right" })
  }

  return new Uint8Array(doc.output("arraybuffer"))
}
