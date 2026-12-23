"use client"

/**
 * The stock documents on their pages: «Поступление (акты, накладные)» (ERP card 015) and «Реализация (акты, накладные)»
 * (016) with the heads, the lines and the lists of the program; «Перемещение товаров» made «на основании» — written now,
 * posted by its own card.
 */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { DocumentForm, DocumentList, type AccountColumn, type HeadField, type ListColumn } from "@/components/erp/document-frame"
import { DOCUMENT_PAGES, type DocumentKind } from "@/lib/erp/documents"

/** The head of each kind, in the program's order (rules B-402, E-01, B-412). */
const HEADS: Record<DocumentKind, readonly HeadField[]> = {
  receipt: ["operation", "incoming", "counterparty", "contract", "warehouse"],
  sale: ["operation", "incoming", "counterparty", "contract", "invoice", "warehouse", "bank", "settlement"],
  transfer: ["warehouse"],
}
/** «Счет учета» and its neighbour of a line (rules B-403, B-413): empty until the accounts come. */
const ACCOUNTS: Record<DocumentKind, readonly AccountColumn[]> = { receipt: ["account", "vatAccount"], sale: ["account", "incomeAccount"], transfer: [] }
/** The kinds with a list of their own. */
const LISTED: readonly DocumentKind[] = ["receipt", "sale"]
/** «Реализация»'s list (rule B-411). */
const SALE_COLUMNS: readonly ListColumn[] = ["date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation", "organization", "comment"]
/** «Поступление»'s list (rules B-401, E-02). */
const RECEIPT_COLUMNS: readonly ListColumn[] = [
  "date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation", "organization", "incomingDate", "incomingNumber", "comment",
]

export function StockDocumentPage({ kind, id }: { kind: DocumentKind; id: string }) {
  const t = useTranslations("erpDocuments")
  const page = DOCUMENT_PAGES[kind]
  const back = LISTED.includes(kind) ? { href: page, label: t(`lists.${kind}` as never) } : { href: "/warehouse", label: t("panel") }
  return (
    <DocumentForm key={id} kind={kind} id={id === "new" ? null : id} title={t(`kinds.${kind}`)} back={back}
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
