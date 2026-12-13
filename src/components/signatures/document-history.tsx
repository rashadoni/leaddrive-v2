"use client"

import { useLocale, useTranslations } from "next-intl"
import { formatDateTime } from "@/lib/format-date"
import type { SignDocumentView } from "@/components/signatures/types"

/** What happened with the document, newest first. */
export function DocumentHistory({ history }: { history: SignDocumentView["history"] }) {
  const t = useTranslations("signatures")
  const locale = useLocale()
  return (
    <section className="rounded-xl border bg-card p-5 text-sm">
      <h2 className="font-semibold">{t("history")}</h2>
      <ul className="mt-3 space-y-2.5">
        {history.map((event) => (
          <li key={event.id}>
            <p className="break-words">{t(`event_${event.kind}`, { person: event.person ?? "", by: event.by ?? "" }).trim()}</p>
            <p className="text-xs text-muted-foreground">{[formatDateTime(event.at, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }), event.by].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
