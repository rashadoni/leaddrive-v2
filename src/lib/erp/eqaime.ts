/**
 * «Наличие e-qaimə» (ERP card 019; rules E-03, E-04): the posted documents without the number of the e-qaimə and the day
 * it is due by the tax authority's rules. The number itself is given in the tax cabinet; the program keeps it.
 */

/**
 * What the document hands over: goods are invoiced the day they leave, services within five days, a return and a correction within three, an
 * advance before its money comes (card 040).
 */
export type Handed = "goods" | "services" | "return" | "advance"
export const EQAIME_DAYS: Record<Handed, number> = { goods: 0, services: 5, return: 3, advance: 0 }

/** «Срок»: the last day the e-qaimə of a document of this day may be given. */
export function eqaimeDue(handed: Handed, documentDate: string): string {
  const [year, month, day] = documentDate.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + EQAIME_DAYS[handed])).toISOString().slice(0, 10)
}
/** On its last day an e-qaimə is not late yet. */
export const isEqaimeLate = (due: string, today: string) => due < today
