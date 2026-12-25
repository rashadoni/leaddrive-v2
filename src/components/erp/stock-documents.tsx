"use client"

/**
 * The stock documents on their pages: «Поступление (акты, накладные)» (ERP card 015) and «Реализация (акты, накладные)»
 * (016) with the heads, the lines and the lists of the program; «Оприходование товаров», «Списание товаров»,
 * «Требование-накладная» and «Ввод остатков» of goods (017); «Перемещение товаров» and «Инвентаризация товаров» (018).
 */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { DocumentForm, DocumentList, type AccountColumn, type HeadField, type ListColumn } from "@/components/erp/document-frame"
import { DocumentPage } from "@/components/erp/document-page"
import { STEP_KINDS } from "@/components/erp/document-steps"
import { DOCUMENT_PAGES, type DocumentKind } from "@/lib/erp/documents"

/** The head of each kind, in the program's order (rules B-402, E-01, B-412, B-421, B-431, B-444, B-454, B-461); the marks of E-08 stand at the foot. */
export const HEADS: Record<DocumentKind, readonly HeadField[]> = {
  receipt: ["operation", "incoming", "counterparty", "contract", "warehouse", "settlement", "original"],
  sale: ["operation", "incoming", "counterparty", "contract", "invoice", "warehouse", "bank", "settlement", "signed"],
  transfer: ["warehouse", "toWarehouse"],
  surplus: ["warehouse", "inventory", "priceKind", "basis"],
  writeoff: ["warehouse", "inventory", "basis"],
  requisition: ["warehouse", "costAccounts"],
  opening: [],
  stocktaking: ["warehouse", "responsible"],
}
/** «Счет учета» and its neighbour of a line (rules B-403, B-413): empty until the accounts come. */
const ACCOUNTS: Record<DocumentKind, readonly AccountColumn[]> = {
  receipt: ["account", "vatAccount"], sale: ["account", "incomeAccount"], transfer: ["senderAccount", "recipientAccount"],
  surplus: ["account"], writeoff: ["account"], requisition: ["account"], opening: ["account"],
  stocktaking: ["countPrice", "factAmount", "accountedAmount", "account"],
}
/** «Реализация»'s list (rule B-411). */
const SALE_COLUMNS: readonly ListColumn[] = ["date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation", "organization", "comment"]
/** «Поступление»'s list (rules B-401, E-02). */
const RECEIPT_COLUMNS: readonly ListColumn[] = [
  "date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation", "organization", "incomingDate", "incomingNumber", "comment",
]

/** «Требование-накладная»'s list (rule B-461); «Списание» is the same: neither has a sum. */
const QUANTITY_COLUMNS: readonly ListColumn[] = ["date", "number", "warehouse", "organization", "comment"]
const SURPLUS_COLUMNS: readonly ListColumn[] = ["date", "number", "warehouse", "total", "organization", "comment"]
/** Rules B-421, B-431. */
const TRANSFER_COLUMNS: readonly ListColumn[] = ["date", "number", "sender", "recipient", "organization", "comment"]
const STOCKTAKING_COLUMNS: readonly ListColumn[] = ["date", "number", "warehouse", "responsible", "organization", "comment"]
/** «Ввод остатков» names its warehouses in the lines. */
const OPENING_LIST_COLUMNS: readonly ListColumn[] = ["date", "number", "organization", "total", "author", "comment"]

export function StockDocumentPage({ kind, id }: { kind: DocumentKind; id: string }) {
  const t = useTranslations("erpDocuments")
  const page = DOCUMENT_PAGES[kind]
  const Page = STEP_KINDS.includes(kind) ? DocumentPage : DocumentForm
  return (
    <Page key={id} kind={kind} id={id === "new" ? null : id} title={t(`kinds.${kind}`)} back={{ href: page, label: t(`lists.${kind}` as never) }}
      pathOf={(one) => `${page}/${one}`} fields={HEADS[kind]} accounts={ACCOUNTS[kind]} />
  )
}

/** The list of a kind; the page puts «Организация:» over it (rule A-04). */
function KindList({ kind, columns, filter }: { kind: DocumentKind; columns: readonly ListColumn[]; filter?: ReactNode }) {
  const t = useTranslations("erpDocuments")
  return <DocumentList kind={kind} title={t(`lists.${kind}` as never)} back={{ href: "/warehouse", label: t("panel") }} pathOf={(one) => `${DOCUMENT_PAGES[kind]}/${one}`} columns={columns} filter={filter} />
}
export const ReceiptList = ({ filter }: { filter?: ReactNode }) => <KindList kind="receipt" columns={RECEIPT_COLUMNS} filter={filter} />
export const SaleList = ({ filter }: { filter?: ReactNode }) => <KindList kind="sale" columns={SALE_COLUMNS} filter={filter} />
export const SurplusList = ({ filter }: { filter?: ReactNode }) => <KindList kind="surplus" columns={SURPLUS_COLUMNS} filter={filter} />
export const WriteoffList = ({ filter }: { filter?: ReactNode }) => <KindList kind="writeoff" columns={QUANTITY_COLUMNS} filter={filter} />
export const RequisitionList = ({ filter }: { filter?: ReactNode }) => <KindList kind="requisition" columns={QUANTITY_COLUMNS} filter={filter} />
export const OpeningList = ({ filter }: { filter?: ReactNode }) => <KindList kind="opening" columns={OPENING_LIST_COLUMNS} filter={filter} />
export const TransferList = ({ filter }: { filter?: ReactNode }) => <KindList kind="transfer" columns={TRANSFER_COLUMNS} filter={filter} />
export const StocktakingList = ({ filter }: { filter?: ReactNode }) => <KindList kind="stocktaking" columns={STOCKTAKING_COLUMNS} filter={filter} />
