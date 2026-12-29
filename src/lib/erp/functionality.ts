/**
 * «Функциональность» (ERP card 008): which parts of the books work, each with its page, and what is not there yet, named so that nobody looks for it. Nothing here is a switch.
 * A card that brings a part moves its word from `later` to `on` in the same change.
 */
export interface WorkingPart { id: string; href: string; /** The drawing: `<folder>/<name>`. */ picture: string }
export interface FunctionalityArea { id: string; on: readonly WorkingPart[]; later: readonly string[] }
const A = "/accounting", W = "/warehouse"
export const FUNCTIONALITY: readonly FunctionalityArea[] = [
  {
    id: "settlements",
    on: [
      { id: "settlements", href: `${A}/contracts`, picture: "warehouse/party" }, { id: "vat", href: `${A}/vat`, picture: "warehouse/vat" }, { id: "currency", href: `${A}/currency`, picture: "accounting/currency" },
      { id: "import", href: `${A}/landed`, picture: "accounting/customs" }, { id: "accountable", href: `${A}/accountable`, picture: "accounting/accountable" }, { id: "wages", href: `${A}/wages`, picture: "documents/salary" },
      { id: "debtCorrection", href: `${A}/adjustments`, picture: "accounting/swap" }, { id: "reconciliation", href: `${A}/reconciliations`, picture: "documents/handover" },
    ],
    later: ["loans", "withholding", "debtExtras", "saleCorrection"],
  },
  {
    id: "warehouse",
    on: [
      { id: "warehouse", href: W, picture: "modules/warehouse" }, { id: "returns", href: `${W}/returns`, picture: "accounting/refund" }, { id: "barcodes", href: `${W}/labels`, picture: "warehouse/scan" },
      { id: "reserve", href: `${W}/reserved`, picture: "warehouse/reserve" }, { id: "priceTypes", href: `${W}/prices`, picture: "warehouse/price" }, { id: "supply", href: `${W}/supply`, picture: "warehouse/low" },
      { id: "production", href: `${W}/production`, picture: "warehouse/production" },
    ],
    later: ["variants", "regrading", "orderWarehouse", "retail", "shortage", "secondValuation", "valuationByWarehouse"],
  },
  {
    id: "money",
    on: [
      { id: "bankAndCash", href: `${A}/bank`, picture: "accounting/bank" }, { id: "statement", href: `${A}/bank/statement`, picture: "documents/pdf" }, { id: "cashFlowItems", href: `${A}/settings/money`, picture: "accounting/pay" },
    ],
    later: ["paymentOrders", "cards", "severalCashDesks", "cashControl"],
  },
  {
    id: "accounting",
    on: [
      { id: "monthClose", href: `${A}/month`, picture: "documents/deadline" }, { id: "profit", href: `${A}/profit`, picture: "accounting/profit" }, { id: "results", href: `${A}/reports/forms`, picture: "warehouse/cost" }, { id: "assets", href: `${A}/assets`, picture: "accounting/asset-machine" },
      { id: "operations", href: `${A}/operations`, picture: "warehouse/manual" }, { id: "reports", href: `${A}/reports`, picture: "warehouse/turnover" },
    ],
    later: ["simplifiedTax", "chartVariants", "policyExtras", "accountEditing", "openingExtras", "typicalOperations", "extraReports", "exchange"],
  },
]
export const workingParts = (): WorkingPart[] => FUNCTIONALITY.flatMap((area) => area.on)
