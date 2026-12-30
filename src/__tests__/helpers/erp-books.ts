import { readdirSync, readFileSync } from "node:fs"

/**
 * The books of «Склад» and «Бухгалтерия» as production has them. `prisma db push` makes the tables of a test database from the schema alone — without the
 * checks, triggers, functions and policies, which live in the migrations. So a test drops these tables and lets the migrations make them again.
 *
 * One list for every test: a card that adds a table adds it here, and its migration is taken by its name (`…_erp_…`), so no test stays behind on an older base.
 */
export const ERP_BOOK_TABLES = [
  "erp_express_runs", "erp_express_settings",
  "erp_month_signatures", "erp_client_accounts", "erp_goods_tolerances", "erp_month_figures", "erp_vat_filings",
  "acc_pinned_entries", "acc_pinned_months", "erp_change_ban_log", "erp_change_bans", "erp_month_balances",
  "erp_refunds_due", "erp_form_figures", "erp_profit_notes", "erp_profit_settings", "erp_landed_lines", "erp_currency_rates", "erp_people", "erp_report_lines", "erp_asset_terms", "erp_assets", "erp_wage_months", "erp_item_supply", "erp_reservations", "erp_reservation_lines", "erp_reservation_takes", "erp_price_kinds", "erp_price_changes", "erp_prices", "erp_price_looks", "erp_customer_prices",
  "erp_unfinished_work", "erp_month_runs", "erp_month_operations",
  "erp_vat_decisions", "erp_trial_steps", "erp_opening_checks", "erp_report_settings",
  "erp_payment_lines", "erp_vat_offset_lines", "erp_opening_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
  "acc_entries", "erp_operation_lines", "wh_value_balances", "wh_value_entries", "erp_supplier_items", "erp_vat_events", "erp_settlements", "erp_facts", "erp_contracts",
  "erp_account_rules", "erp_eqaime_entries", "erp_posting_receipts", "wh_balances", "wh_stock_moves", "erp_postings",
  "erp_document_lines", "erp_documents", "erp_document_counters", "erp_accounting_parameters",
  "erp_posting_settings", "erp_cost_items", "erp_other_income_expenses", "erp_warehouse_responsibles", "erp_warehouses",
  "erp_counterparty_folders", "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders",
  "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts",
]

const FIRST = "20270302090000_erp_legal_entities"
const NAMES = readdirSync("prisma/migrations").filter((name) => /^\d{14}_erp_/.test(name) && name >= FIRST).sort()

/** Their SQL in order, each in a transaction of its own, as `prisma migrate deploy` runs them. `before` — up to that one, without it; `from` — it and everything after. */
export function erpMigrations({ before, from }: { before?: string; from?: string } = {}): string {
  return NAMES.filter((name) => (!before || name < before) && (!from || name >= from)).map((name) => `BEGIN;\n${readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")}\nCOMMIT;`).join("\n")
}
