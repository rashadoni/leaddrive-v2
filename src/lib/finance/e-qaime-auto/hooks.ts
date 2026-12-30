"use client"

/** What the band «Qaimələr özü yenilənir» asks the server; while it is looked at, once a minute. */
import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { FinanceApiError } from "@/lib/finance/hooks"
import type { AutoSettings } from "./rules"
import type { AutoView } from "./store"

const KEY = ["finance", "e-qaime", "auto"] as const
async function ask(settings?: AutoSettings): Promise<AutoView> {
  const response = await fetch("/api/finance/e-qaime/auto", settings ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) } : undefined)
  const answer = await response.json().catch(() => ({})) as { data?: AutoView; code?: string; error?: string }
  if (!response.ok || !answer.data) throw new FinanceApiError(answer.error || "API error", answer.code)
  return answer.data
}

export function useAuto(on: boolean) {
  const client = useQueryClient()
  const query = useQuery({ queryKey: KEY, queryFn: () => ask(), enabled: on, retry: false })
  const { refetch } = query
  useEffect(() => (on ? startVisibleInterval(() => void refetch(), 60_000) : undefined), [on, refetch])
  // Invoices came in while the page stood open: the list below is read again.
  const came = query.data?.fresh.length ?? null
  useEffect(() => { if (came) void client.invalidateQueries({ queryKey: ["finance", "e-qaime", "board"] }) }, [came, client])
  return query
}
export function useSaveAuto() {
  const client = useQueryClient()
  return useMutation({ mutationFn: ask, onSuccess: (view) => client.setQueryData(KEY, view) })
}
