"use client"

/** Words and the way to the extension for «E-qaimə göndər» (docs/mockups/e-qaime-send). */
import { useLocale, useTranslations } from "next-intl"
import { dayText, sumText } from "@/components/invoices/board/kit"
import type { CodeHint } from "@/lib/finance/e-qaime-send/store"
import { isOlderExtension } from "@/lib/finance/e-qaime-extension"
import { FinanceApiError } from "@/lib/finance/hooks"

export const SEND_PATH = "/finance/e-qaime/send"
export const LIST_PATH = "/finance/e-qaime?side=send"
export const sendHref = (ids: readonly string[]) => `${SEND_PATH}?ids=${ids.map(encodeURIComponent).join(",")}`
/** The first version that writes drafts. */
export const canWriteDrafts = (version: string | null): boolean => version !== null && !isOlderExtension(version, "1.1.0")

/** The extension opens e-Taxes, and writes the drafts asked for as soon as the company has signed in there. */
export const openPortalToSend = (): void => window.postMessage({ source: "leaddrive-crm", type: "eqaime-send" }, window.location.origin)

export type CodeSearch = { ok: true; codes: (CodeHint & { type: string | null })[] } | { ok: false; reason: string }
let asked = 0
/** The classifier of the portal, asked through its open tab. */
export function findCode(text: string): Promise<CodeSearch> {
  const id = `code-${++asked}`
  return new Promise((resolve) => {
    const done = (answer: CodeSearch) => { clearTimeout(timer); window.removeEventListener("message", listen); resolve(answer) }
    const listen = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.source !== "leaddrive-extension" || event.data.type !== "eqaime-codes" || event.data.id !== id) return
      done(event.data.answer?.ok ? event.data.answer : { ok: false, reason: String(event.data.answer?.reason ?? "failed") })
    }
    const timer = setTimeout(() => done({ ok: false, reason: "failed" }), 15_000)
    window.addEventListener("message", listen)
    window.postMessage({ source: "leaddrive-crm", type: "eqaime-find-code", id, text }, window.location.origin)
  })
}

export function useSendWords() {
  const t = useTranslations("eqaimeSend")
  const locale = useLocale()
  return {
    t, locale,
    money: (sum: number) => sumText(sum, "AZN", locale),
    day: (value: string) => dayText(value, locale),
    quantity: (value: number) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { maximumFractionDigits: 3 }).format(value),
    refusal: (error: unknown) => {
      const code = error instanceof FinanceApiError ? error.code : undefined
      return code && t.has(`refused.${code}`) ? t(`refused.${code}`) : t("refused.other")
    },
  }
}
