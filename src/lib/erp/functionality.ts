/**
 * «Функциональность» (ERP card 008): which parts of the books work. Read-only in the first
 * version — `on` works, `later` is named so nobody looks for it, and nothing here is a switch.
 */
export interface FunctionalityArea { id: string; on: readonly string[]; later: readonly string[] }
export const FUNCTIONALITY: readonly FunctionalityArea[] = [
  {
    id: "settlements", on: ["settlements"],
    later: ["currency", "import", "accountable", "payouts", "withholding", "debtCorrection", "supplierBills", "debtExtras", "corrections"],
  },
  {
    id: "warehouse", on: ["warehouse"],
    later: ["variants", "extraCosts", "regrading", "orderWarehouse", "priceTypes", "reserve", "retail", "shortage", "secondValuation", "valuationByWarehouse", "stockReports"],
  },
  {
    id: "money", on: ["bankAndCash", "cashFlowItems"],
    later: ["paymentOrders", "cards", "severalCashDesks", "cashControl"],
  },
  {
    id: "accounting", on: [],
    later: ["results", "simplifiedTax", "chartVariants", "policyExtras", "accountEditing", "openingExtras", "typicalOperations", "groupPosting", "extraReports", "exchange"],
  },
]
