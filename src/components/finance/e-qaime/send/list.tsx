"use client"

/** «Göndəriləcək»: sales without an e-qaimə. Those ready go together, with one signature; the rest say the one thing they lack. */
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Send } from "lucide-react"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { Face, HERO, LIGHT, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { SEND_MAX } from "@/lib/finance/e-qaime-send/draft"
import { useToSend } from "@/lib/finance/e-qaime-send/hooks"
import type { SendRow } from "@/lib/finance/e-qaime-send/store"
import { cn } from "@/lib/utils"
import { TONE, WARM } from "../kit"
import { sendHref, useSendWords } from "./kit"

const GROUPS = ["portal", "ready", "asks"] as const
type Group = (typeof GROUPS)[number]
export const groupOfRow = (row: Pick<SendRow, "stage" | "gaps">): Group => (["ready", "loading", "loaded"].includes(row.stage) ? "portal" : row.gaps.length ? "asks" : "ready")

export function ToSendView({ canWrite }: { canWrite: boolean }) {
  const { t, money, day } = useSendWords()
  const router = useRouter()
  const { data, isError, refetch } = useToSend(true)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  if (isError && !data) return <p role="alert" className="flex items-center gap-3 rounded-2xl border px-4 py-3">{t("refused.other")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>
  if (!data) return <div role="status" aria-label={t("loading")} className="h-72 animate-pulse rounded-[22px] bg-muted" />
  const of = (group: Group) => data.rows.filter((row) => groupOfRow(row) === group)
  const picked = of("ready").filter((row) => !off.has(row.id)).slice(0, SEND_MAX)
  const sum = (rows: readonly SendRow[]) => rows.reduce((total, row) => total + row.total, 0)
  const flip = (id: string) => setOff((before) => { const next = new Set(before); if (!next.delete(id)) next.add(id); return next })
  const said = (row: SendRow): { tone: keyof typeof TONE; title: string } =>
    row.stage === "loaded" ? { tone: "wait", title: t("list.loaded") } : row.stage === "ready" || row.stage === "loading" ? { tone: "wait", title: t("list.loading") }
      : row.stage === "refused" ? { tone: "bad", title: t("list.refused") } : row.stage === "returned" ? { tone: "bad", title: t("list.returned") }
      : row.gaps.length ? { tone: "wait", title: t(`gapShort.${row.gaps[0].kind}`) } : { tone: "good", title: t("list.ready") }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="to-send">
      <section className={cn(HERO, "grid justify-items-start gap-2 p-5 @[760px]:p-7")}>
        <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]">{data.rows.length === 0 && data.booked ? t("list.nothing") : t("list.head", { count: data.rows.length })}</h2>
        <p className="text-[#dcc9ba]">{data.rows.length === 0 ? t("list.none") : picked.length ? t("list.picked", { count: picked.length, sum: money(sum(picked)) }) : t("list.pick")}</p>
        {data.booked > 0 && <p className="text-[#dcc9ba]" data-testid="send-booked">{t("list.booked", { count: data.booked })} <Link href="/accounting/eqaime" className="font-semibold text-white underline underline-offset-4">{t("list.toBooks")}</Link></p>}
        {canWrite && picked.length > 0 && <button type="button" className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="send-picked" onClick={() => router.push(sendHref(picked.map((row) => row.id)))}><Send aria-hidden />{t("list.send", { count: picked.length })}</button>}
      </section>
      {data.rows.length > 0 && (
        <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")}>
          {GROUPS.map((group) => {
            const rows = of(group)
            return rows.length > 0 && (
              <div key={group} data-testid={`send-${group}`}>
                <div className="flex flex-wrap items-baseline gap-x-3 px-2 pb-1.5 pt-4 @[760px]:px-3.5"><h3 className="text-[17px] font-bold tracking-tight">{t(`list.group.${group}`)}</h3><span className="text-[14.5px] font-medium tabular-nums text-muted-foreground">{t("list.groupSum", { count: rows.length, sum: money(sum(rows)) })}</span></div>
                {rows.map((row, index) => {
                  const state = said(row)
                  return (
                    <div key={row.id} className={rowClass(index === 0)} data-testid="send-row" data-id={row.id}>
                      {group === "ready" && canWrite ? <label className="grid cursor-pointer place-items-center"><input type="checkbox" className="peer sr-only" checked={!off.has(row.id)} onChange={() => flip(row.id)} aria-label={t("list.take", { name: row.customer.name })} data-testid="send-pick" /><span className="rounded-[14px] opacity-40 ring-offset-2 ring-offset-card peer-checked:opacity-100 peer-checked:ring-2 peer-checked:ring-orange-700 peer-focus-visible:ring-2 peer-focus-visible:ring-ring"><Face name={row.customer.name} /></span></label> : <Face name={row.customer.name} />}
                      <Link href={`/invoices/${row.id}`} className="group min-w-[33%] flex-1 basis-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><b className="block truncate text-[15.5px] font-semibold underline-offset-4 group-hover:underline">{row.customer.name || t("list.noCustomer")}</b><span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere] @[760px]:truncate">{[row.what, row.number].filter(Boolean).join(", ")}</span></Link>
                      <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold leading-snug", TONE[state.tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b><span className="block text-[13.5px] text-muted-foreground">{day(row.day)}</span></div>
                      <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(row.total)}</b></div>
                      <Button asChild variant="outline" data-crm-color-role={group === "asks" ? "status" : undefined} className={cn(ROW_BUTTON, group === "asks" && WARM)}><Link href={sendHref([row.id])} data-testid="send-one">{t(group === "asks" ? "list.fill" : group === "portal" ? "list.goOn" : "list.alone")}</Link></Button>
                    </div>
                  )
                })}
              </div>
            )
          })}
          {data.more && <p className="px-3 pt-3 text-[14px] text-muted-foreground">{t("list.more")}</p>}
        </section>
      )}
    </div>
  )
}
