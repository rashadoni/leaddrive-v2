"use client"

/** What the screens of a supplier share: requests with refusals in words, stars, the tag of how the company stands to them. */
import { useCallback } from "react"
import { useTranslations } from "next-intl"
import { Star } from "lucide-react"
import { Tag } from "@/components/erp/work-parts"
import { cn } from "@/lib/utils"
import type { SupplierGroup } from "@/lib/procurement/supplier-card/rules"

export const SUPPLIERS_ADDRESS = "/procurement/suppliers"
export class SupplierRefusal extends Error { constructor(readonly code: string) { super(code) } }
export async function supplierRequest<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const res = await fetch(`/api/v1/procurement/suppliers${path}`, { method, ...(body === undefined ? {} : form ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const out = (await res.json().catch(() => ({}))) as { code?: string; data?: T }
  if (!res.ok) throw new SupplierRefusal(res.status === 403 ? "FORBIDDEN" : out.code ?? (res.status === 404 ? "NOT_FOUND" : "OTHER"))
  return out.data as T
}
export function useSupplierRefusal() {
  const t = useTranslations("procurement.supplierCard.refused")
  return useCallback((error: unknown): string => { const code = error instanceof SupplierRefusal ? error.code : "OTHER"; return t(t.has(code) ? code : "OTHER") }, [t])
}
const TONE: Record<SupplierGroup, "plain" | "good" | "hot" | "bad"> = { approved: "good", closed: "bad", papers: "hot", decide: "hot", new: "plain" }
/** `onBand` — on the dark band, which is dark in both themes. */
export function GroupTag({ group, onBand = false }: { group: SupplierGroup; onBand?: boolean }) {
  const t = useTranslations("procurement.supplierCard.tag")
  if (onBand) return <span data-testid={`supplier-tag-${group}`} className="inline-flex whitespace-nowrap rounded-full bg-[#ffdcc4] px-2.5 py-0.5 text-[0.8rem] font-semibold text-[#6b2703]">{t(group)}</span>
  return <Tag tone={TONE[group]} testId={`supplier-tag-${group}`}>{t(group)}</Tag>
}
/** Five stars filled to a tenth. */
export function Stars({ value, size = "size-5", empty = "text-muted-foreground/35" }: { value: number; size?: string; empty?: string }) {
  const row = (look: string) => <span className={cn("flex shrink-0", look)}>{[1, 2, 3, 4, 5].map((one) => <Star key={one} className={cn(size, "shrink-0 fill-current")} />)}</span>
  return <span className="relative inline-flex" aria-hidden>{row(empty)}<span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${(value / 5) * 100}%` }}>{row("text-amber-500")}</span></span>
}
export const starText = (value: number, locale: string) => value.toFixed(1).replace(".", locale === "en" ? "." : ",")
