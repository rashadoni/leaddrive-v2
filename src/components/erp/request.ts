"use client"

import { useCallback } from "react"
import { useTranslations } from "next-intl"

/** A refusal of the books' API: the code, and the fields it names. */
export class ErpError extends Error {
  constructor(readonly code: string, readonly status: number, readonly problems: Record<string, string> = {}) {
    super(code)
    this.name = "ErpError"
  }
}

export async function erpRequest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1/accounting${path}`, {
      method: init?.method ?? "GET",
      ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    })
  } catch {
    throw new ErpError("OFFLINE", 0)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) throw new ErpError(body?.code ?? (res.status === 403 ? "FORBIDDEN" : "FAILED"), res.status, body?.problems)
  return body.data as T
}

/** The refusal in the reader's language. */
export function useErpProblem() {
  const t = useTranslations("accountingSettings.errors")
  return useCallback((error: unknown) => {
    const code = error instanceof ErpError ? error.code : "FAILED"
    return t.has(code as never) ? t(code as never) : t("FAILED")
  }, [t])
}
