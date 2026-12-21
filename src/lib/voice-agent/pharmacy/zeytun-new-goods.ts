import { itemFormOfKind } from "./spoken-forms"

/**
 * What is new in the warehouse, on the phone line (calls 832c46fa, TS-1025, 2026-12-21: the pharmacy asked «Yeni
 * malların nə var?», «Yeni mal gəlib apteka?» and got a promotion each time — the line had nothing that answers it).
 * This answers the agent's request `new goods:`.
 *
 * New is a product Zeytun did not have before, not one that ran out and came back: of the 977 products the arrivals
 * list (zeytun-arrived-items.ts) held that day, 416 had only been away, and most of the rest had cards years old. 1C
 * numbers its product cards in order («SN000027669»), about 75 a week, and lists a product only while it is in stock,
 * so the newest cards in the snapshot are what has just been taken on. No list of its own, and a demo line's copy of
 * the catalog answers the same.
 */

/** The agent's request; what follows the colon is not read. */
export const NEW_GOODS_PREFIX = /^\s*new\s+goods?\s*:?/iu
/** A card this many numbers behind the newest one, about four weeks of them, is still new. */
export const NEW_GOODS_CARDS = 300

const cardNumber = (code: string) => { const digits = /^SN(\d{9})$/.exec(code.trim()); return digits ? Number(digits[1]) : null }

export type CardedItem = { externalId: string; itemCode: string; name: string; category: { name: string }; quantityAsReported: string }

/** Everyday goods, not medicine: 1C leaves their maker empty («(<>)»), or their kind is no form a medicine is taken in. */
const medicine = (item: CardedItem) => itemFormOfKind(item.category.name) !== null && !item.name.includes("(<>)")
  && !/(?<!\p{L})(?:вода|шампунь|мыло|паста)(?!\p{L})/iu.test(item.name)

export class ZeytunNewGoods {
  private readonly cards: { id: string; card: number; medicine: boolean }[] = []

  add(item: CardedItem): void {
    const card = cardNumber(item.itemCode)
    if (card !== null && Number(item.quantityAsReported) > 0) this.cards.push({ id: item.externalId, card, medicine: medicine(item) })
  }

  /** The products of the newest cards, medicines first, each part the newest first. */
  find(): string[] {
    const newest = this.cards.reduce((max, entry) => Math.max(max, entry.card), 0)
    return this.cards.filter((entry) => entry.card > newest - NEW_GOODS_CARDS)
      .sort((a, b) => Number(b.medicine) - Number(a.medicine) || b.card - a.card).map((entry) => entry.id)
  }
}
