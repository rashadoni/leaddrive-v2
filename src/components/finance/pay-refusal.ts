"use client"

import { useTranslations } from "next-intl"
import { FinanceApiError } from "@/lib/finance/hooks"
import { money } from "./finance-shared"

/**
 * Why the server did not take a payment, an order or a bank account, in the reader's words (lib/finance/bill-payment
 * and payment-orders name the codes). Until 2026-12-27 «Payments» said nothing at all: a refused press did nothing.
 */
export function usePayRefusal(): (error: unknown) => string {
  const t = useTranslations("finance.payRefused")
  return (error) => {
    const code = error instanceof FinanceApiError ? error.code : undefined
    if (!code || !t.has(code)) return t("other")
    const { left, currency, orderNumber } = ((error as FinanceApiError).details ?? {}) as { left?: number; currency?: string; orderNumber?: string }
    return t(code, { left: typeof left === "number" ? money(left, currency ?? "") : "", currency: currency ?? "", number: orderNumber ?? "" })
  }
}
