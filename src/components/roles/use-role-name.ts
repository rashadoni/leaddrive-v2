"use client"

import { useCallback } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"

/** A role in words: a ready one in the reader's language, the company's own as the company called it. */
export function useRoleName(): (role: string) => string {
  const t = useTranslations("settings")
  const names = useSession().data?.user?.roleNames
  return useCallback((role: string) => names?.[role] ?? (t.has(`role_${role}`) ? t(`role_${role}` as never) : role.split("~")[0]), [names, t])
}
