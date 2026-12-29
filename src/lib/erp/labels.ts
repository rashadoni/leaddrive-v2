/** Labels of goods (ERP card 047e, rules B-616, B-618): the paper, how many of each, what stands on one. Pure: the page and the PDF ask the same. */
export const LABEL_PAPERS = ["58x40", "40x25", "a4"] as const
export type LabelPaper = (typeof LABEL_PAPERS)[number]
export const isLabelPaper = (value: unknown): value is LabelPaper => LABEL_PAPERS.includes(value as LabelPaper)
/** One label in millimetres; a tape has one a page, a sheet of A4 — three in a row, eight rows. */
export const LABEL_SIZE: Record<LabelPaper, { width: number; height: number; columns: number; rows: number }> = {
  "58x40": { width: 58, height: 40, columns: 1, rows: 1 }, "40x25": { width: 40, height: 25, columns: 1, rows: 1 }, a4: { width: 70, height: 37, columns: 3, rows: 8 },
}
/** So many at one press: a tape has as many. */
export const LABELS_AT_ONCE = 1000

export interface LabelRow {
  itemId: string; name: string; unit: string
  /** null — it has none yet: one of the company's own is given to it when the labels are printed. */
  code: string | null
  /** The sale price of the catalogue, «26.90»; null — there is none, or this person does not see it. */
  price: string | null
  count: number
}
/** As many labels as pieces came; of what is weighed or measured — one for each begun unit. */
export function labelsFor(quantity: string): number {
  const [whole, part = ""] = quantity.split(".")
  const number = Math.max(0, Number(whole) + (/[1-9]/.test(part) && !quantity.startsWith("-") ? 1 : 0))
  return Number.isFinite(number) ? Math.min(number, LABELS_AT_ONCE) : 0
}
/** A number typed for one item; null — it is not one. */
export function readCount(text: string): number | null {
  const clean = text.replace(/\s/g, "")
  return clean === "" ? 0 : /^\d{1,4}$/.test(clean) && Number(clean) <= LABELS_AT_ONCE ? Number(clean) : null
}
