"use client"

import { PaymentPage } from "@/components/erp/payment-page"

/** A document of «Банковские выписки» (ERP card 032): `way` — in or out, `id` — «new» or the written one. */
export default function AccountingBankPaymentPage() {
  return <PaymentPage journal="bank" />
}
