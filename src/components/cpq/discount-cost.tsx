"use client"

/** Under the discount of a quote: what it costs the company (lib/cpq/discount-cost). Nothing of it is saved or sent. */
import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { EyeOff } from "lucide-react"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { discountCostOf } from "@/lib/cpq/discount-cost"
import type { EditorLine, EditorTerms } from "@/lib/cpq/editor"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"

export function DiscountCostNote({ lines, terms, currency, money }: { lines: readonly EditorLine[]; terms: EditorTerms; currency: string; money: (value: number) => string }) {
  const t = useTranslations("discountCost")
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const may = useOrgModules().has("procurement") && !!role && checkPermission(role as Role, "procurement-costs", "read")
  const ids = useMemo(() => [...new Set(lines.flatMap((line) => line.productId ?? []))].sort().join(","), [lines])
  const [costs, setCosts] = useState<{ of: string; prices: Record<string, number> } | null>(null)
  const asked = `${currency}|${ids}`
  useEffect(() => {
    if (!may || !ids) return
    let current = true
    // No answer — no note: the quote is written without it as before.
    fetch(`/api/v1/procurement/products/costs?${new URLSearchParams({ ids, currency })}`).then((response) => (response.ok ? response.json() : null)).then((body) => { if (current && body?.data) setCosts({ of: asked, prices: body.data }) }).catch(() => {})
    return () => { current = false }
  }, [may, ids, currency, asked])

  const found = may && costs?.of === asked ? discountCostOf(lines, terms, costs.prices) : null
  if (!found) return null
  const bad = found.state === "gone" || found.state === "below"
  const kept = found.state === "unknown" ? 0 : Math.max(0, (found.profit / found.full) * 100)
  const lost = found.state === "cut" || found.state === "gone" ? Math.min(100 - kept, (Math.min(found.off, found.before) / found.full) * 100) : 0
  return (
    <div className={cn("mt-3 grid gap-2 rounded-xl p-3.5 text-sm", bad ? "bg-red-50 text-red-950 dark:bg-red-950/40 dark:text-red-100" : found.state === "cut" ? "bg-[#fff1e6] text-[#4a2208] dark:bg-white/10 dark:text-[#ffe3cf]" : "bg-muted")} data-testid="discount-cost" data-state={found.state} aria-live="polite">
      {found.state === "unknown" ? <p>{t("unknown", { count: found.names.length, names: found.names.slice(0, 3).join(", ") })}</p> : <>
        <span aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"><i className="bg-[#2f9e68]" style={{ width: `${kept}%` }} /><i className="bg-[#d4452f]" style={{ width: `${lost}%` }} /></span>
        <p>
          <b className="block font-semibold">{found.state === "cut" ? t("more", { percent: found.more ?? 0 }) : found.state === "plain" ? t("plain", { percent: found.margin, profit: money(found.profit) }) : found.state === "below" ? t("below", { sum: money(-found.profit) }) : found.profit < 0 ? t("loss", { sum: money(-found.profit) }) : t("gone")}</b>
          {found.state === "cut" && <span>{t("cut", { off: money(found.off), before: money(found.before), profit: money(found.profit) })}</span>}
        </p>
      </>}
      <p className="flex items-start gap-1.5 text-xs opacity-80"><EyeOff aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />{t("hidden")}</p>
    </div>
  )
}
