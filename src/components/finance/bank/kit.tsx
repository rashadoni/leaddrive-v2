"use client"

/**
 * The words of «Bank» (owner 2026-12-27, docs/mockups/finance-bank): how a movement, what it went on and a refusal are
 * said. The band, the rows and the fields are those of «Счета» and «Biz ödəyirik»: money looks alike everywhere.
 */
import { useLocale, useTranslations } from "next-intl"
import { dayText, sumText } from "@/components/invoices/board/kit"
import { FinanceApiError } from "@/lib/finance/hooks"
import { NOT_CHECKED, type MoneyRow } from "@/lib/finance/money/money"
import type { BankCandidate, BankReason } from "@/lib/finance/types"
import { usePayRefusal } from "../pay-refusal"

const RECORDED: readonly string[] = ["invoicePayment", "billPayment", "executedOrder"]
export const isRecorded = (candidate: Pick<BankCandidate, "kind">) => RECORDED.includes(candidate.kind)

/** What a line of the statement can be when it pays no document, by the side it moved. */
export const ANSWERS = { in: ["income", "refund", "transfer"], out: ["salary", "tax", "fee", "transfer", "expense"] } as const

export function useBankWords() {
  const t = useTranslations("bankBoard")
  const refused = useTranslations("finance.bank.refused")
  const ba = useTranslations("finance.ba")
  const payRefusal = usePayRefusal()
  const locale = useLocale()
  const money = (amount: number, currency: string) => sumText(amount, currency, locale)
  return {
    t, ba, locale, money,
    /** «+1 000,00 ₼»: which way it went is in the sign, not only in the colour. */
    signed: (amount: number, currency: string) => `${amount < 0 ? "−" : "+"}${money(Math.abs(amount), currency)}`,
    day: (value: string | null | undefined) => dayText(value, locale),
    /** A bank line's own word is `bank:<what>`; a bill's category and a supplier are said as they are written. */
    category: (category: string | null, side: "in" | "out" = "out") => {
      if (!category) return t(side === "in" ? "cat.sale" : "cat.unsaid")
      if (category === NOT_CHECKED) return t("cat.new")
      const own = category.startsWith("bank:") ? category.slice(5) : null
      return own && t.has(`cat.${own}`) ? t(`cat.${own}`) : category
    },
    candidate: (one: BankCandidate) => t(`doc.${isRecorded(one) ? "recorded" : one.kind}`, { number: one.number ?? "" }),
    why: (reasons: readonly BankReason[]) => reasons.map((reason) => t(`why.${reason}`)).join(", "),
    refusal: (error: unknown) => {
      const code = error instanceof FinanceApiError ? error.code : undefined
      return code && refused.has(code) ? refused(code) : payRefusal(error)
    },
  }
}
export type BankWords = ReturnType<typeof useBankWords>

export const MONEY_TONE = { good: "text-emerald-700 dark:text-emerald-400", wait: "text-amber-800 dark:text-amber-300", off: "text-muted-foreground" } as const

/** What the bank says of a movement, and the one thing worth adding to it. */
export function moneyState(row: MoneyRow, { t }: BankWords, account: string | null): { tone: keyof typeof MONEY_TONE; title: string; sub: string } {
  if (!row.counted && row.state === "bank") return { tone: "good", title: t("state.bank"), sub: t("state.own") }
  switch (row.state) {
    case "bank": return { tone: "good", title: t("state.bank"), sub: account ?? "" }
    case "new": return { tone: "wait", title: t("state.new"), sub: t(row.line?.sure ? "state.found" : "state.waits") }
    case "cash": return { tone: "good", title: t("state.cash"), sub: t("state.hand") }
    case "hand": return { tone: "off", title: t("state.hand"), sub: t("state.handSub") }
    case "missing": return { tone: "wait", title: t("state.missing"), sub: t("state.hand") }
    case "nodate": return { tone: "wait", title: t("state.nodate"), sub: t("state.nodateSub") }
    case "skipped": return { tone: "off", title: t("state.skipped"), sub: account ?? "" }
  }
}

/** A statement older than a week no longer says what is on the account now. */
export const isOld = (on: string | null, today = new Date()) => !!on && today.getTime() - Date.parse(`${on}T00:00:00.000Z`) > 8 * 86_400_000
