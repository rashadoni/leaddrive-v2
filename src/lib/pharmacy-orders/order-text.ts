import { readableProductName } from "./product-label"

/**
 * The order as the pharmacy reads it in WhatsApp (owner 2026-12-13: «после звонка ему приходит по ватсап
 * как текст… название продукта, количество, цена и итог»): after the call instead of the PDF, and again
 * after every correction the pharmacy writes. Written by code, never by a model: the names, the prices
 * and the sums are the order's own.
 */

export type OrderTextLanguage = "az" | "ru"

/** A number as Prisma's Decimal gives it; only what the text needs of it. */
type Amount = { toFixed(places: number): string }

export type OrderTextLine = { status: string; productName: string | null; spokenText: string; quantity: number; unit: string
  unitPrice: Amount | null; lineTotal: Amount | null }

const WORDS = {
  az: { noPrice: "qiyməti menecer bildirəcək", total: "Cəmi", more: (count: number) => `və daha ${count} mövqe` },
  ru: { noPrice: "цену сообщит менеджер", total: "Итого", more: (count: number) => `и ещё ${count} поз.` },
} as const

/** 1C keeps four decimals; a price is shown with two unless the other two say something. */
function priceText(price: Amount) {
  const exact = price.toFixed(4)
  return exact.endsWith("00") ? exact.slice(0, -2) : exact
}

/** The caller's words without the count they end with: the line writes it itself («Nurofen 3 qutu» — 3 qutu). */
function withoutCount(line: OrderTextLine) {
  const words = line.spokenText.replace(/\s+/gu, " ").trim()
  const tail = `${line.quantity} ${line.unit}`.toLocaleLowerCase("az")
  const short = words.toLocaleLowerCase("az").endsWith(` ${tail}`) ? words.slice(0, -tail.length).replace(/[\s,;—-]+$/u, "") : words
  return short || words
}

/**
 * One line: 1C's name of a found product, the pharmacy's own words for one the catalog does not have;
 * the quantity; the price of one and the line's sum. A line without a price says who will name it: it is
 * not in the total. Owner 2026-12-13 (TS-1017): no «yoxlanılır» — the manager's check is the manager's.
 */
export function orderLineText(line: OrderTextLine, language: OrderTextLanguage = "az", fit?: { noMaker?: boolean; nameMax?: number }): string {
  const found = line.status === "resolved" && line.productName ? readableProductName(line.productName) : null
  let name = found ? (fit?.noMaker ? withoutMaker(found) : found) : withoutCount(line)
  if (fit?.nameMax && name.length > fit.nameMax) name = `${name.slice(0, Math.max(1, fit.nameMax - 1)).trimEnd()}…`
  const sum = line.unitPrice && line.lineTotal ? ` × ${priceText(line.unitPrice)} = ${line.lineTotal.toFixed(2)} AZN` : ` (${WORDS[language].noPrice})`
  return `${name} — ${line.quantity} ${line.unit}${sum}`.replace(/\s+/gu, " ").trim()
}

/**
 * A 1C name without its maker and country — its last two brackets («Магнерот 500 мг № 50 (Таблетки) (Worwag Pharma
 * GmbH) (Германия)» — «Магнерот 500 мг № 50 (Таблетки)»). For a list that must fit one WhatsApp message; a name with
 * fewer than three brackets keeps them all (the form is one of them).
 */
export function withoutMaker(name: string): string {
  const groups = [...name.matchAll(/\([^()]*\)/gu)]
  if (groups.length < 3) return name
  return name.slice(0, groups[groups.length - 2].index).trim()
}

/** The whole list, a numbered line each, and the total under it. */
export function orderListText(order: { lines: readonly OrderTextLine[]; totalAmount: Amount }, language: OrderTextLanguage = "az"): string {
  const lines = order.lines.map((line, index) => `${index + 1}. ${orderLineText(line, language)}`)
  return [...lines, `${WORDS[language].total}: ${order.totalAmount.toFixed(2)} AZN`].join("\n")
}

/**
 * The list on one line, for a template's parameter (Meta takes no line break in one, and the body holds
 * 1024 characters with the template's own words). Whole lines only; what does not fit is counted, not
 * cut in the middle.
 */
export function orderListOneLine(lines: readonly OrderTextLine[], max: number): string {
  const items = lines.map((line, index) => `${index + 1}) ${orderLineText(line).slice(0, max - 40) || "—"}`)
  let text = ""
  for (const [index, item] of items.entries()) {
    const rest = items.length - index - 1
    const next = text ? `${text}; ${item}` : item
    const tail = rest ? `; ${WORDS.az.more(rest)}` : ""
    if (text && `${next}${tail}`.length > max) return `${text}; ${WORDS.az.more(items.length - index)}`
    text = next
  }
  return text || "—"
}

/**
 * What the pharmacy gets when its call is over, while WhatsApp still takes plain text from the company
 * (the pharmacy wrote to this number in the last day). Azerbaijani: every message of the line is.
 */
export function orderReceiptText(label: string, order: { lines: readonly OrderTextLine[]; totalAmount: Amount }): string {
  return [
    `Sifarişiniz ${label} qeydə alındı:`,
    "",
    orderListText(order),
    "",
    "Düzəliş lazımdırsa, bura yazın və ya səsli mesaj göndərin. Hər şey düzdürsə, cavab yazmağa ehtiyac yoxdur: menecer sifarişi təsdiqləyəcək.",
  ].join("\n")
}

/** The list after the pharmacy's correction, under the agent's own short sentence. */
export function correctedOrderText(sentence: string, label: string, order: { lines: readonly OrderTextLine[]; totalAmount: Amount },
  language: OrderTextLanguage): string {
  const head = language === "ru" ? `Заказ ${label} сейчас:` : `Sifariş ${label} indi belədir:`
  return [sentence.trim(), "", head, orderListText(order, language)].join("\n").trim()
}
