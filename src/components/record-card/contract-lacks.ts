"use client"

import { useCallback } from "react"
import { useTranslations } from "next-intl"

/** The words of what is missing; a template's own question is named together with the others. */
export function useLacks() {
  const t = useTranslations("contractInbox.lack")
  return useCallback((lacks: readonly string[], party: string | null) => [...new Set(lacks.map((one) => t(t.has(one) ? one : "other", { party: party ?? "" })))].join(", "), [t])
}
