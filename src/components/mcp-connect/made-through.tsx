"use client"

import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Bot } from "lucide-react"
import { MCP_FEATURE } from "@/lib/mcp/feature"
import { cn } from "@/lib/utils"

/**
 * «Создано через Claude» on a record's card (owner 2026-12-27): the record is signed by the person who asked for it,
 * so nothing else on the card tells it from one made by hand. Only what was created there, never what was changed.
 *
 * Asked apart from the card and silent until answered: a card never waits for it, and never fails with it. A company
 * without MCP Connect is not asked at all.
 */
export function MadeThrough({ type, id, className }: { type: string; id: string | null | undefined; className?: string }) {
  const t = useTranslations("mcpConnect.made")
  const { data: session } = useSession()
  const open = (session?.user as { modules?: Record<string, boolean> } | undefined)?.modules?.[MCP_FEATURE] === true
  const [found, setFound] = useState<{ key: string; app: string } | null>(null)
  const key = `${type}:${id}`
  useEffect(() => {
    if (!open || !id) return
    const stop = new AbortController()
    fetch(`/api/v1/mcp-connect/made?${new URLSearchParams({ type, id })}`, { signal: stop.signal })
      .then((answer) => (answer.ok ? answer.json() : null))
      .then((body) => { if (!stop.signal.aborted) setFound(body?.data?.app ? { key: `${type}:${id}`, app: body.data.app } : null) })
      .catch(() => { /* the card stands without it */ })
    return () => stop.abort()
  }, [open, type, id])
  if (!open || found?.key !== key) return null
  return (
    <span data-testid="made-through" className={cn("inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-xs font-medium text-orange-800 dark:border-orange-500/30 dark:bg-orange-950 dark:text-orange-200", className)}>
      <Bot className="size-3.5" aria-hidden />
      {t(found.app === "claude" || found.app === "chatgpt" ? found.app : "other")}
    </span>
  )
}
