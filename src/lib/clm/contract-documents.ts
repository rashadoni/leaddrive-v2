/**
 * Documents that follow a contract (owner 2026-11-25, mock «Протокол цены и акт»):
 *
 *   price_protocol — «Qiymət razılaşdırma protokolu», annex Əlavə №N: the goods
 *                    and services with their agreed prices and the period they
 *                    hold. The contract's invoices take their lines and prices
 *                    from it, and a different price is shown, not passed silently.
 *   acceptance_act — «Təhvil-təslim aktı» №N, made from an invoice: what was
 *                    actually handed over and accepted.
 *
 * Prices are without VAT and a document has one VAT rate (a fraction), the
 * way invoices count it (src/lib/invoice-calculations.ts), so a protocol and an
 * invoice compare line by line.
 *
 * Pure: the routes load and write; this numbers, sums, picks and words.
 */

export const DOCUMENT_KINDS = ["price_protocol", "acceptance_act", "amendment"] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
export const DOCUMENT_STATUSES = ["draft", "in_signing", "signed", "cancelled"] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]
export type DocLang = "az" | "ru" | "en"

export interface DocumentLine {
  productId: string | null
  name: string
  unit: string | null
  /** A protocol fixes prices; its quantity may be null. */
  quantity: number | null
  unitPrice: number
  /** A protocol in sections: one-time or monthly (src/lib/clm/payment-schedule.ts); null — no sections. */
  section?: "one_time" | "monthly" | null
}

/**
 * A protocol in sections, as its text and PDF lay it out (src/lib/clm/payment-schedule.ts
 * `protocolLayout`): each section its lines and its own totals, then the payment order.
 */
export interface DocumentLayout {
  /** `discountPct` — the section's own discount (8 = 8 %), a row under its lines; 0 or absent — none. */
  groups: Array<{ title: string; lines: DocumentLine[]; totalLabel: string; discountPct?: number }>
  terms: string[]
  /** An amendment (src/lib/clm/contract-amendment.ts): its body is these paragraphs, no table. */
  paragraphs?: string[]
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function lineAmount(line: Pick<DocumentLine, "quantity" | "unitPrice">): number {
  return line.quantity === null ? 0 : round2(line.quantity * line.unitPrice)
}

export function documentTotals(lines: Pick<DocumentLine, "quantity" | "unitPrice">[], vatRate: number) {
  const subtotal = round2(lines.reduce((sum, line) => sum + lineAmount(line), 0))
  const vatAmount = round2(subtotal * vatRate)
  return { subtotal, vatAmount, totalAmount: round2(subtotal + vatAmount) }
}

/**
 * A section's money under its own discount (owner 2026-12-08, «Договор из разовой и ежемесячной части»): the lines'
 * sum, the discount — a percent of that sum, to the cent, half up, as a quote's block counts it
 * (src/lib/cpq/blocks.ts) — what is left without VAT, the VAT on it and the total. Without a discount it is
 * `documentTotals` to the cent: every protocol written before reads as it did.
 */
export function discountedTotals(lines: Pick<DocumentLine, "quantity" | "unitPrice">[], vatRate: number, discountPct = 0) {
  const gross = round2(lines.reduce((sum, line) => sum + lineAmount(line), 0))
  const pct = Number.isFinite(discountPct) ? Math.min(100, Math.max(0, discountPct)) : 0
  const grossCents = Math.round(gross * 100)
  const offCents = Math.min(grossCents, Math.round((grossCents * Math.round(pct * 100)) / 10_000))
  const subtotal = (grossCents - offCents) / 100
  const vatAmount = round2(subtotal * vatRate)
  return { gross, discount: offCents / 100, discountPct: offCents > 0 ? pct : 0, subtotal, vatAmount, totalAmount: round2(subtotal + vatAmount) }
}

/**
 * The rows under a section's lines, as the text and the PDF print them: with a discount — the sum, «Endirim 8 %»,
 * what is left without VAT, the VAT and the section's total; without one — as before, without VAT, VAT, total.
 */
export function totalRows(
  lines: Pick<DocumentLine, "quantity" | "unitPrice">[],
  vatRate: number,
  discountPct: number | undefined,
  w: Pick<DocumentWords, "gross" | "discount" | "subtotal" | "vat">,
  totalLabel: string,
): Array<{ label: string; amount: number; bold: boolean }> {
  const t = discountedTotals(lines, vatRate, discountPct ?? 0)
  const discount = t.discount > 0
    ? [
        { label: w.gross, amount: t.gross, bold: false },
        { label: `${w.discount} ${String(t.discountPct).replace(".", ",")} %`, amount: -t.discount, bold: false },
      ]
    : []
  return [
    ...discount,
    { label: w.subtotal, amount: t.subtotal, bold: false },
    { label: w.vat, amount: t.vatAmount, bold: false },
    { label: totalLabel, amount: t.totalAmount, bold: true },
  ].filter((row) => row.label)
}

/** The next number of this kind in this contract: Əlavə №1, №2…; Akt №1, №2… */
export function nextNumber(existing: number[]): number {
  return existing.reduce((max, n) => Math.max(max, n), 0) + 1
}

/**
 * A deal's product lines as protocol lines: the price after the line's
 * discount, since that is the price agreed. A line without a price keeps 0
 * for a person to set.
 */
export function linesFromDeal(
  items: Array<{ productId: string | null; name: string; quantity: unknown; unitPrice: unknown; discountPct?: unknown; product?: { unit: string | null } | null }>,
): DocumentLine[] {
  return items.map((item) => {
    const price = toNumber(item.unitPrice) ?? 0
    const discount = toNumber(item.discountPct) ?? 0
    return {
      productId: item.productId,
      name: item.name,
      unit: item.product?.unit ?? null,
      quantity: toNumber(item.quantity),
      unitPrice: discount ? round2(price * (1 - discount / 100)) : price,
    }
  })
}

/** An invoice's lines as act lines: the same goods, the same quantities, the same prices. */
export function linesFromInvoice(
  items: Array<{ productId: string | null; name: string; quantity: unknown; unitPrice: unknown; discount?: unknown }>,
  /** The invoice's own discount, an amount — a protocol section's (src/lib/clm/protocol-invoice.ts). */
  invoiceDiscount = 0,
): DocumentLine[] {
  const lines: DocumentLine[] = items.map((item) => {
    const discount = toNumber(item.discount) ?? 0
    const price = toNumber(item.unitPrice) ?? 0
    return {
      productId: item.productId,
      name: item.name,
      unit: null,
      quantity: toNumber(item.quantity) ?? 1,
      // A line discount is part of the price the act confirms.
      unitPrice: discount ? round2(price * (1 - discount / 100)) : price,
    }
  })
  // So is the invoice's own: shared over the lines in proportion to their sums, in cents, the last line taking what
  // is left, so the act's lines come to what the invoice charged (as an accepted quote's block discount does,
  // src/lib/cpq/quote-to-protocol.ts). A price keeps four decimals, as a protocol line's does.
  const off = Math.round(invoiceDiscount * 100)
  const sums = lines.map((line) => Math.round(lineAmount(line) * 100))
  const gross = sums.reduce((a, b) => a + b, 0)
  if (!(off > 0) || gross <= 0) return lines
  const net = Math.max(0, gross - off)
  let left = net
  return lines.map((line, index) => {
    const share = index === lines.length - 1 ? left : Math.round((sums[index] * net) / gross)
    left -= share
    const quantity = line.quantity && line.quantity > 0 ? line.quantity : 1
    return { ...line, unitPrice: Math.round((share / 100 / quantity) * 10_000) / 10_000 }
  })
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(typeof value === "object" ? String(value) : value)
  return Number.isFinite(n) ? n : null
}

export interface ProtocolRow {
  id: string
  number: number
  status: string
  validFrom: Date | null
  validTo: Date | null
  documentDate: Date
}

/**
 * The protocol whose prices hold on `at`: the latest signed one whose period
 * covers the day; failing that, the latest draft — its prices are what the
 * parties are about to agree, and the screen says it is not signed yet.
 * Cancelled ones never count.
 */
export function activeProtocol<T extends ProtocolRow>(protocols: T[], at: Date): { protocol: T; signed: boolean } | null {
  const day = at.getTime()
  const covers = (p: T) => (!p.validFrom || p.validFrom.getTime() <= day) && (!p.validTo || p.validTo.getTime() >= day - 86_399_999)
  const byNumber = [...protocols].sort((a, b) => b.number - a.number)
  const signed = byNumber.find((p) => p.status === "signed" && covers(p))
  if (signed) return { protocol: signed, signed: true }
  const draft = byNumber.find((p) => p.status === "draft" || p.status === "in_signing")
  return draft ? { protocol: draft, signed: false } : null
}

const normalName = (name: string) => name.toLocaleLowerCase("az").replace(/\s+/g, " ").trim()

export interface PriceDeviation {
  itemIndex: number
  name: string
  invoicePrice: number
  protocolPrice: number
}

/**
 * Invoice lines whose price is not the protocol's. A line is the protocol's by
 * its product, else by its name; a line the protocol does not name is not a
 * deviation (an extra service, a one-off) — it is just not in the protocol.
 */
export function priceDeviations(
  items: Array<{ productId: string | null; name: string; unitPrice: unknown }>,
  protocolLines: Array<Pick<DocumentLine, "productId" | "name" | "unitPrice">>,
): PriceDeviation[] {
  const byProduct = new Map(protocolLines.filter((l) => l.productId).map((l) => [l.productId as string, l]))
  const byName = new Map(protocolLines.map((l) => [normalName(l.name), l]))
  const out: PriceDeviation[] = []
  items.forEach((item, itemIndex) => {
    const match = (item.productId && byProduct.get(item.productId)) || byName.get(normalName(item.name))
    const price = toNumber(item.unitPrice)
    if (!match || price === null) return
    if (Math.abs(price - match.unitPrice) > 0.005) out.push({ itemIndex, name: item.name, invoicePrice: price, protocolPrice: match.unitPrice })
  })
  return out
}

// ─── Words ──────────────────────────────────────────────────────────────────

export interface DocumentWords {
  title: string
  subtitle: string
  intro: string
  closing: string
  columns: { no: string; name: string; unit: string; quantity: string; price: string; amount: string }
  subtotal: string
  /** The lines' sum before a section's discount, and the discount's own word. */
  gross: string
  discount: string
  vat: string
  total: string
  validity: string
  sideA: string
  sideB: string
  director: string
  signature: string
  city: string
}

export interface DocumentFacts {
  kind: DocumentKind
  number: number
  documentDate: Date
  validFrom: Date | null
  validTo: Date | null
  contractNumber: string
  /** The day the contract was signed, else made. */
  contractDate: Date
  contractTitle: string
  our: { name: string; director: string | null }
  counterparty: { name: string; director: string | null }
  /** The invoice an act closes. */
  invoiceNumber: string | null
  vatRate: number
  /** A purchase: the supplier's prices are named with every tax inside, so no VAT row stands under them. */
  taxesInside?: boolean
}

export function docDate(date: Date): string {
  return date.toISOString().slice(0, 10).split("-").reverse().join(".")
}

const vatPercent = (rate: number) => `${round2(rate * 100)}%`

const TAXES_INSIDE: Record<DocLang, string> = {
  az: "Qiymətlərə qanunvericiliklə nəzərdə tutulmuş bütün vergilər daxildir. Protokol müqavilənin ayrılmaz hissəsidir və Tərəflərin imzaladığı andan qüvvəyə minir.",
  ru: "В цены включены все налоги, предусмотренные законодательством. Протокол является неотъемлемой частью договора и вступает в силу с момента подписания Сторонами.",
  en: "Prices include every tax required by law. This protocol is an integral part of the agreement and enters into force when signed by the Parties.",
}
export function documentWords(facts: DocumentFacts, lang: DocLang): DocumentWords {
  const words = plainWords(facts, lang)
  return facts.taxesInside && facts.kind === "price_protocol" ? { ...words, closing: TAXES_INSIDE[lang], subtotal: "", vat: "" } : words
}
function plainWords(facts: DocumentFacts, lang: DocLang): DocumentWords {
  const d = docDate(facts.documentDate)
  const cd = docDate(facts.contractDate)
  const period = facts.validFrom || facts.validTo ? `${facts.validFrom ? docDate(facts.validFrom) : "…"} — ${facts.validTo ? docDate(facts.validTo) : "…"}` : ""
  const vat = vatPercent(facts.vatRate)
  if (facts.kind === "amendment") return amendmentWords(facts, lang, d, cd)
  if (lang === "ru") {
    const protocol = facts.kind === "price_protocol"
    return {
      title: protocol ? "ПРОТОКОЛ СОГЛАСОВАНИЯ ЦЕН" : `АКТ ПРИЁМА-ПЕРЕДАЧИ № ${facts.number}`,
      subtitle: protocol
        ? `Приложение № ${facts.number} к договору № ${facts.contractNumber} от ${cd}`
        : `к договору № ${facts.contractNumber} от ${cd}${facts.invoiceNumber ? `, счёт-фактура № ${facts.invoiceNumber}` : ""}`,
      intro: protocol
        ? `«${facts.our.name}» и «${facts.counterparty.name}» согласовали цены на следующие товары (услуги) по договору № ${facts.contractNumber} «${facts.contractTitle}» от ${cd}:`
        : `С одной стороны «${facts.our.name}», с другой стороны «${facts.counterparty.name}» составили настоящий акт о том, что по договору № ${facts.contractNumber} «${facts.contractTitle}» от ${cd} переданы и приняты следующие товары (услуги):`,
      closing: protocol
        ? "Цены указаны без НДС. Протокол является неотъемлемой частью договора и вступает в силу с момента подписания Сторонами."
        : "Стороны не имеют претензий друг к другу по качеству, количеству и срокам. Акт является неотъемлемой частью договора.",
      columns: { no: "№", name: "Товар / услуга", unit: "Ед.", quantity: "Кол-во", price: "Цена", amount: "Сумма" },
      subtotal: "Итого без НДС",
      gross: "Сумма",
      discount: "Скидка",
      vat: `НДС ${vat}`,
      total: "Всего",
      validity: period ? `Цены действуют: ${period}` : "",
      sideA: "Сторона 1",
      sideB: "Сторона 2",
      director: "Директор",
      signature: "Подпись",
      city: `г. Баку, ${d}`,
    }
  }
  if (lang === "en") {
    const protocol = facts.kind === "price_protocol"
    return {
      title: protocol ? "PRICE AGREEMENT PROTOCOL" : `ACCEPTANCE ACT No. ${facts.number}`,
      subtitle: protocol
        ? `Appendix No. ${facts.number} to agreement No. ${facts.contractNumber} dated ${cd}`
        : `to agreement No. ${facts.contractNumber} dated ${cd}${facts.invoiceNumber ? `, invoice No. ${facts.invoiceNumber}` : ""}`,
      intro: protocol
        ? `«${facts.our.name}» and «${facts.counterparty.name}» have agreed the prices of the following goods (services) under agreement No. ${facts.contractNumber} «${facts.contractTitle}» dated ${cd}:`
        : `«${facts.our.name}» on one hand and «${facts.counterparty.name}» on the other have drawn up this act confirming that under agreement No. ${facts.contractNumber} «${facts.contractTitle}» dated ${cd} the following goods (services) were delivered and accepted:`,
      closing: protocol
        ? "Prices exclude VAT. This protocol is an integral part of the agreement and enters into force when signed by the Parties."
        : "The Parties have no claims against each other as to quality, quantity or timing. This act is an integral part of the agreement.",
      columns: { no: "No.", name: "Goods / service", unit: "Unit", quantity: "Qty", price: "Price", amount: "Amount" },
      subtotal: "Subtotal excl. VAT",
      gross: "Amount",
      discount: "Discount",
      vat: `VAT ${vat}`,
      total: "Total",
      validity: period ? `Prices hold: ${period}` : "",
      sideA: "Party 1",
      sideB: "Party 2",
      director: "Director",
      signature: "Signature",
      city: `Baku, ${d}`,
    }
  }
  const protocol = facts.kind === "price_protocol"
  return {
    title: protocol ? "QİYMƏT RAZILAŞDIRMA PROTOKOLU" : `TƏHVİL-TƏSLİM AKTI № ${facts.number}`,
    subtitle: protocol
      ? `${cd} tarixli ${facts.contractNumber} nömrəli müqaviləyə Əlavə № ${facts.number}`
      : `${cd} tarixli ${facts.contractNumber} nömrəli müqavilə üzrə${facts.invoiceNumber ? `, ${facts.invoiceNumber} nömrəli hesab-faktura` : ""}`,
    intro: protocol
      ? `«${facts.our.name}» və «${facts.counterparty.name}» ${cd} tarixli ${facts.contractNumber} nömrəli «${facts.contractTitle}» müqaviləsi üzrə aşağıdakı malların (xidmətlərin) qiymətlərini razılaşdırmışlar:`
      : `Bir tərəfdən «${facts.our.name}», digər tərəfdən «${facts.counterparty.name}» arasında bağlanılmış ${cd} tarixli ${facts.contractNumber} nömrəli «${facts.contractTitle}» müqaviləsinə əsasən aşağıdakı mallar (xidmətlər) təhvil verilmiş və qəbul edilmişdir:`,
    closing: protocol
      ? "Qiymətlər ƏDV-siz göstərilib. Protokol müqavilənin ayrılmaz hissəsidir və Tərəflərin imzaladığı andan qüvvəyə minir."
      : "Tərəflərin bir-birinə qarşı keyfiyyət, miqdar və müddət üzrə iddiaları yoxdur. Akt müqavilənin ayrılmaz hissəsidir.",
    columns: { no: "№", name: "Mal / xidmət", unit: "Vahid", quantity: "Miqdar", price: "Qiymət", amount: "Məbləğ" },
    subtotal: "Cəmi ƏDV-siz",
    gross: "Cəm",
    discount: "Endirim",
    vat: `ƏDV ${vat}`,
    total: "Yekun",
    validity: period ? `Qiymətlər qüvvədədir: ${period}` : "",
    sideA: "Tərəf 1",
    sideB: "Tərəf 2",
    director: "Direktor",
    signature: "İmza",
    city: `Bakı şəhəri, ${d}`,
  }
}

/** An amendment's heading and closing; its body is paragraphs (contract-amendment.ts), so the table words stay as an act's. */
function amendmentWords(facts: DocumentFacts, lang: DocLang, d: string, cd: string): DocumentWords {
  const base = documentWords({ ...facts, kind: "acceptance_act", invoiceNumber: null }, lang)
  if (lang === "ru") {
    return {
      ...base,
      title: `ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № ${facts.number}`,
      subtitle: `к договору № ${facts.contractNumber} от ${cd}`,
      intro: `«${facts.our.name}» и «${facts.counterparty.name}» договорились внести в договор № ${facts.contractNumber} «${facts.contractTitle}» от ${cd} следующие изменения:`,
      closing: "Настоящее соглашение является неотъемлемой частью договора и вступает в силу с момента подписания Сторонами.",
      validity: "",
      city: `г. Баку, ${d}`,
    }
  }
  if (lang === "en") {
    return {
      ...base,
      title: `SUPPLEMENTARY AGREEMENT No. ${facts.number}`,
      subtitle: `to agreement No. ${facts.contractNumber} dated ${cd}`,
      intro: `«${facts.our.name}» and «${facts.counterparty.name}» have agreed the following changes to agreement No. ${facts.contractNumber} «${facts.contractTitle}» dated ${cd}:`,
      closing: "This supplementary agreement is an integral part of the agreement and enters into force when signed by the Parties.",
      validity: "",
      city: `Baku, ${d}`,
    }
  }
  return {
    ...base,
    title: `ƏLAVƏ RAZILAŞMA № ${facts.number}`,
    subtitle: `${cd} tarixli ${facts.contractNumber} nömrəli müqaviləyə`,
    intro: `«${facts.our.name}» və «${facts.counterparty.name}» ${cd} tarixli ${facts.contractNumber} nömrəli «${facts.contractTitle}» müqaviləsinə aşağıdakı dəyişiklikləri razılaşdırmışlar:`,
    closing: "Bu Razılaşma müqavilənin ayrılmaz hissəsidir və Tərəflərin imzaladığı andan qüvvəyə minir.",
    validity: "",
    city: `Bakı şəhəri, ${d}`,
  }
}

/**
 * A number a person typed into a protocol's or an act's cell, written the way people write sums (owner 2026-12-09:
 * Əlavə №2 would not save, the shares read «NaN,undefined AZN»): spaces between thousands — even the narrow ones
 * this page itself prints (`moneyText`) — and a comma or a point before the decimals. With both marks the later one
 * is the decimal one («1.200,50», «1,200.50»); one mark repeated groups thousands («1.200.000»). Empty — null;
 * anything else that is not a number — NaN, and the cell says so.
 */
export function typedNumber(text: string): number | null {
  const bare = text.replace(/[\s'’]/g, "")
  if (bare === "") return null
  if (!/^[\d.,]+$/.test(bare)) return Number.NaN
  const comma = bare.lastIndexOf(",")
  const point = bare.lastIndexOf(".")
  let normal = bare
  if (comma >= 0 && point >= 0) {
    const decimal = comma > point ? "," : "."
    const group = decimal === "," ? "." : ","
    normal = bare.split(group).join("").replace(decimal, ".")
  } else {
    const mark = comma >= 0 ? "," : point >= 0 ? "." : null
    if (mark) normal = bare.split(mark).length > 2 ? bare.split(mark).join("") : bare.replace(mark, ".")
  }
  const value = Number(normal)
  return Number.isFinite(value) ? value : Number.NaN
}

/** `38 700,00` — grouped by spaces, a comma before the cents, as AZ and RU documents write sums. Not a number — «—». */
export function moneyText(amount: number): string {
  if (!Number.isFinite(amount)) return "—"
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".")
  return `${amount < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

/** `400` / `2,5` — a quantity without trailing zeros. */
export function quantityText(quantity: number | null): string {
  if (quantity === null) return "—"
  return String(Math.round(quantity * 10000) / 10000).replace(".", ",")
}

/**
 * The document as text — what the signing page shows and what is frozen and
 * hashed when the document goes for signing. Built from the same words and
 * numbers as the PDF, so the two say the same thing.
 */
export function documentSigningText(facts: DocumentFacts, lines: DocumentLine[], currency: string, lang: DocLang, layout?: DocumentLayout | null): string {
  const w = documentWords(facts, lang)
  const row = (line: DocumentLine, i: number) => {
    const qty = line.quantity === null ? "" : ` — ${quantityText(line.quantity)}${line.unit ? ` ${line.unit}` : ""}`
    const amount = line.quantity === null ? "" : ` = ${moneyText(lineAmount(line))} ${currency}`
    return `${i + 1}. ${line.name}${qty} × ${moneyText(line.unitPrice)} ${currency}${line.quantity === null && line.unit ? ` / ${line.unit}` : ""}${amount}`
  }
  const sumsOf = (group: DocumentLine[], totalLabel: string, discountPct?: number) => {
    if (!group.some((l) => l.quantity !== null)) return ""
    return totalRows(group, facts.vatRate, discountPct, w, totalLabel)
      .map((r) => `${r.label}: ${moneyText(r.amount)} ${currency}`)
      .join("\n")
  }
  // A protocol in sections: each section under its title with its own totals, numbered on.
  // An amendment: its paragraphs, no table.
  let numbered = 0
  const groups = layout && layout.groups.length > 0 ? layout.groups : null
  const rows = layout?.paragraphs
    ? layout.paragraphs.join("\n\n")
    : groups
    ? groups
        .map((group) => [group.title, ...group.lines.map((line) => row(line, numbered++)), sumsOf(group.lines, group.totalLabel, group.discountPct)].filter(Boolean).join("\n"))
        .join("\n\n")
    : lines.map(row).join("\n")
  const sums = groups || layout?.paragraphs ? "" : sumsOf(lines, w.total)
  const side = (label: string, party: { name: string; director: string | null }) => [label, party.name, party.director ? `${w.director}: ${party.director}` : ""].filter(Boolean).join("\n")
  return [
    `${w.title}\n${w.subtitle}`,
    [w.city, w.validity].filter(Boolean).join(" · "),
    w.intro,
    rows,
    sums,
    ...(layout?.terms ?? []),
    w.closing,
    side(w.sideA, facts.our),
    side(w.sideB, facts.counterparty),
  ]
    .filter((block) => block.trim().length > 0)
    .join("\n\n")
}
