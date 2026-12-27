/**
 * What the cards of warehouses and companies and the accountant's panel say (the owner's mock-up docs/mockups/erp-ux).
 * Only reading: the directories are written by their own stores.
 */
import type { StockValuation } from "@/lib/erp/accounting-settings"

export interface PlaceCard {
  id: string; code: string; name: string; comment: string
  /** Who is in charge today, and from which day; null — nobody, or from the beginning. */
  responsible: string | null; since: string | null
  items: number; negative: number
  /** What the goods are: the folders of «Номенклатура», the largest first; "" — goods outside any folder. */
  folders: { id: string; name: string; count: number }[]
  /** The day of the last written count, and the count that is under way. */
  counted: string | null; counting: string | null
}
export interface PlaceCards { places: PlaceCard[]; mainId: string | null; mayWrite: boolean }

export const PARTNER_VIEWS = ["dealt", "suppliers", "buyers", "all"] as const
export type PartnerView = (typeof PARTNER_VIEWS)[number]
export const isPartnerView = (text: string): text is PartnerView => (PARTNER_VIEWS as readonly string[]).includes(text)
export interface PartnerCard {
  id: string; name: string; voen: string
  /** What there has been with it: they sell to us, they buy from us. */
  sells: boolean; buys: boolean
  last: { kind: "receipt" | "sale"; id: string; date: string; count: number; total: string; items: string[] } | null
}
export interface PartnerCards { partners: PartnerCard[]; counts: Record<PartnerView, number>; more: boolean; today: string; mayWrite: boolean }

export interface AccountingSummary {
  today: string
  /** Posted receipts and sales without the number of the e-qaimə; the late ones; those of the last thirty days that have it. */
  eqaime: { missing: number; late: number; withNumber: number }
  /** The month so far, with VAT; `vat` — of the sales. */
  month: { bought: string; sold: string; vat: string; documents: number }
  /** «НДС за месяц» (card 039): the latest month that waits, or the last one that is over. */
  vatMonth?: { month: string; waits: boolean; legalEntityId: string } | null
  /** What we owe our suppliers, and how many documents wait for an account (card 024). */
  debt: { total: string; invoices: number }
  waiting: number
  /** What our money makes by the books: in the bank, and in the cash desk (card 033). */
  money: { bank: string; cash: string }
  /** Receipts whose e-qaimə the supplier took back after the goods had come (card 024a). */
  cancelled: { count: number; first: { documentId: string; number: string; serial: string; supplier: string }[] }
  rules: {
    organization: { count: number; name: string; ready: boolean }
    valuation: StockValuation; vatPayer: boolean; accounts: number
    /** «Учёт себестоимости товаров ведётся с» (rule B-112); null — the documents carry quantities only. */
    costFrom: string | null
    /** «Ввод остатков» of goods is posted. */
    opening: boolean
  }
}
