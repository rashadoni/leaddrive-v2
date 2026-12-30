"use client"

import { useCallback } from "react"
import { useTranslations } from "next-intl"
import { TenderRefusal, tenderRequest } from "@/components/procurement/tender/parts"
export const INFO_ADDRESS = "/procurement/info"
export const infoRequest = tenderRequest
/** A refusal in words: its own, else those of asking for prices — the suppliers and the days are the same. */
export function useInfoRefusal() {
  const t = useTranslations("procurement.info"), ti = useTranslations("procurement.inquiry"), tt = useTranslations("procurement.tenders")
  return useCallback((error: unknown): string => {
    const code = error instanceof TenderRefusal ? error.code : "OTHER"
    return t.has(`refused.${code}` as never) ? t(`refused.${code}` as never) : ti.has(`refused.${code}` as never) ? ti(`refused.${code}` as never) : tt(tt.has(`refused.${code}` as never) ? (`refused.${code}` as never) : "refused.OTHER")
  }, [t, ti, tt])
}
