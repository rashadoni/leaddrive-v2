"use client"

import { useTranslations } from "next-intl"
import { useStageLabel } from "@/lib/status-labels"
import { dealChange } from "@/lib/deals/deal-change"

/** What a deal wrote into the history by itself, in the reader's language; null — a person's own words, shown as written. */
export function useDealChangeWords(stageLabels?: Record<string, string>) {
  const t = useTranslations("personCard")
  const stageLabel = useStageLabel()
  return (row: { type?: string | null; relatedType?: string | null; subject?: string | null }): string | null => {
    const change = dealChange(row)
    if (!change) return null
    if (change.change === "stage") return t("feed.kind.dealStage", { stage: stageLabels?.[change.to!] ?? stageLabel(change.to!) })
    if (change.change === "value") return t("feed.kind.dealValue", { value: Number(change.to).toLocaleString("ru-RU") })
    return t("feed.kind.dealOwner")
  }
}
