"use client"

import { useTranslations } from "next-intl"
import { refusalKey } from "@/components/kabinet/kabinet-api"

/** A refusal in words: its own where the page knows the code, the general one otherwise — never a code on screen. */
export function useRefusal() {
  const t = useTranslations("kabinet")
  return (error: unknown) => {
    const key = `errors.${refusalKey(error)}`
    return t.has(key as never) ? t(key as never) : t("errors.generic")
  }
}
