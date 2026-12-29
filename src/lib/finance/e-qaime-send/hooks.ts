"use client"

/** What the screens of «E-qaimə göndər» ask the server; the switch of the tenant card is read from the session, as the menu does. */
import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSession } from "next-auth/react"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { FinanceApiError } from "@/lib/finance/hooks"
import { orgFromSession } from "@/lib/nav-items"
import { E_QAIME_SEND_FEATURE, type Own } from "./draft"
import type { SendCard, SendRow } from "./store"

export function useSendOn(): boolean {
  const { data: session } = useSession()
  return orgFromSession(session?.user).modules?.[E_QAIME_SEND_FEATURE] === true
}

async function ask<T>(path = "", method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/finance/e-qaime/send${path}`, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const answer = await response.json().catch(() => ({})) as { data?: T; code?: string; error?: string }
  if (!response.ok) throw new FinanceApiError(answer.error || "API error", answer.code)
  return answer.data as T
}
const KEY = ["finance", "e-qaime", "send"] as const

export function useToSend(on: boolean) {
  return useQuery({ queryKey: [...KEY, "list"], queryFn: () => ask<{ own: Own; rows: SendRow[]; more: boolean; booked: number }>(), enabled: on })
}
/** `watching`: the portal is at work in another tab, so what it did is asked for while this one is looked at. */
export function useSendCards(ids: readonly string[], on: boolean, watching: (rows: readonly SendCard[]) => boolean = () => false) {
  const path = `?ids=${ids.map(encodeURIComponent).join(",")}`
  const query = useQuery({ queryKey: [...KEY, "cards", path], queryFn: () => ask<{ own: Own; rows: SendCard[] }>(path), enabled: on && ids.length > 0, retry: false })
  const { refetch } = query
  const watch = !!query.data && watching(query.data.rows)
  useEffect(() => (watch ? startVisibleInterval(() => void refetch(), 4000) : undefined), [watch, refetch])
  return query
}

export type SendAct = { load: string[] } | { drop: string } | { name: string; code: string; codeName: string | null }
export function useSendAct() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (act: SendAct) => ("load" in act ? ask("", "POST", { invoiceIds: act.load }) : "drop" in act ? ask("", "PUT", { invoiceId: act.drop }) : ask("/code", "PUT", act)) as Promise<{ draftLeft?: boolean } | null>,
    onSettled: () => client.invalidateQueries({ queryKey: ["finance", "e-qaime"] }),
  })
}
