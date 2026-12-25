"use client"

import { PaymentPage } from "@/components/erp/payment-page"

/** A document of «Кассовые документы» (ERP card 032): `way` — in or out, `id` — «new» or the written one. */
export default function AccountingCashPaymentPage() {
  return <PaymentPage journal="cash" />
}
