"use client"

/**
 * The stock documents on their pages (ERP card 015): «Поступление (акты, накладные)» with the head and the columns of
 * the program; «Реализация» and «Перемещение товаров» made «на основании» — written now, posted by their own cards.
 */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { DocumentForm, DocumentList, type HeadField, type ListColumn } from "@/components/erp/document-frame"
import { DOCUMENT_PAGES, type DocumentKind } from "@/lib/erp/documents"

/** The head of each kind, in the program's order (rules B-402, E-01). */
const HEADS: Record<DocumentKind, readonly HeadField[]> = {
  receipt: ["operation", "incoming", "counterparty", "contract", "warehouse"],
  sale: ["counterparty", "warehouse"],
  transfer: ["warehouse"],
}
/** «Поступление»'s list (rules B-401, E-02). */
const RECEIPT_COLUMNS: readonly ListColumn[] = [
  "date", "number", "counterparty", "total", "vat", "net", "warehouse", "operation", "organization", "incomingDate", "incomingNumber", "comment",
]

export function StockDocumentPage({ kind, id }: { kind: DocumentKind; id: string }) {
  const t = useTranslations("erpDocuments")
  const page = DOCUMENT_PAGES[kind]
  const back = kind === "receipt" ? { href: page, label: t("kinds.receipt") } : { href: "/warehouse", label: t("panel") }
  return (
    <DocumentForm key={id} kind={kind} id={id === "new" ? null : id} title={t(`kinds.${kind}`)} back={back}
      pathOf={(one) => `${page}/${one}`} fields={HEADS[kind]} accountColumns={kind === "receipt"} />
  )
}

export function ReceiptList({ filter }: { filter?: ReactNode }) {
  const t = useTranslations("erpDocuments")
  return <DocumentList kind="receipt" title={t("kinds.receipt")} back={{ href: "/warehouse", label: t("panel") }} pathOf={(one) => `${DOCUMENT_PAGES.receipt}/${one}`} columns={RECEIPT_COLUMNS} filter={filter} />
}
