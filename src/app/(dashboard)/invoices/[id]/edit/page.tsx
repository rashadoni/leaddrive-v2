"use client"

import { useParams } from "next/navigation"
import { InvoiceFormPage } from "@/components/invoices/form/invoice-form"

export default function EditInvoicePage() {
  return <InvoiceFormPage invoiceId={String(useParams()?.id ?? "")} />
}
