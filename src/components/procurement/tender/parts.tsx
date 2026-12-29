"use client"

/** What the screens of tenders share: requests with refusals in words, the look of a stage, the weights as one bar. */
import { useCallback } from "react"
import { useTranslations } from "next-intl"
import { Tag } from "@/components/erp/work-parts"
import type { TenderStage } from "@/lib/procurement/tender/rules"

export const TENDERS_ADDRESS = "/procurement/tenders"
export class TenderRefusal extends Error { constructor(readonly code: string) { super(code) } }
export async function tenderRequest<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/procurement/${path}`, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const out = (await res.json().catch(() => ({}))) as { code?: string; data?: T }
  if (!res.ok) throw new TenderRefusal(res.status === 403 ? "FORBIDDEN" : res.status === 404 ? "NOT_FOUND" : out.code ?? "OTHER")
  return out.data as T
}
export function useTenderRefusal() {
  const t = useTranslations("procurement.tenders")
  return useCallback((error: unknown): string => { const code = error instanceof TenderRefusal ? error.code : "OTHER"; return t(t.has(`refused.${code}`) ? `refused.${code}` : "refused.OTHER") }, [t])
}
const TONE: Record<TenderStage, "plain" | "good" | "hot" | "bad"> = { collecting: "good", waiting: "hot", empty: "bad", opened: "hot", decided: "good", done: "plain", cancelled: "plain" }
/** `onBand` — on the dark band, which is dark in both themes. */
export function StageTag({ stage, onBand = false }: { stage: TenderStage; onBand?: boolean }) {
  const t = useTranslations("procurement.tenders.stage")
  if (onBand) return <span data-testid={`tender-stage-${stage}`} className="inline-flex whitespace-nowrap rounded-full bg-[#ffdcc4] px-2.5 py-0.5 text-[0.8rem] font-semibold text-[#6b2703]">{t(stage)}</span>
  return <Tag tone={TONE[stage]} testId={`tender-stage-${stage}`}>{t(stage)}</Tag>
}
const COLOURS = ["#ea580c", "#3f9fe0", "#2ea160", "#e3a008", "#8a6fd1", "#d0588f", "#5a8f8b", "#8a8178"]
export const colourOf = (index: number) => COLOURS[index % COLOURS.length]
export function Weights({ criteria }: { criteria: readonly { name: string; weight: number }[] }) {
  return (
    <div className="grid gap-2.5" data-testid="tender-weights">
      <div className="flex h-5 overflow-hidden rounded-full bg-muted" aria-hidden>{criteria.map((one, index) => <span key={index} style={{ width: `${one.weight}%`, background: colourOf(index) }} />)}</div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{criteria.map((one, index) => <li key={index} className="flex items-center gap-2"><span className="size-3 rounded-full" style={{ background: colourOf(index) }} aria-hidden /><span>{one.name}</span><b className="tabular-nums">{one.weight}%</b></li>)}</ul>
    </div>
  )
}
