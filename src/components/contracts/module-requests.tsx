"use client"

/** «Bölmələrdən gələn müqavilələr»: what other modules asked a contract for. What waits comes first and says what it lacks. */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, FileSignature, Loader2, RotateCw } from "lucide-react"
import { toast } from "sonner"
import { useLacks } from "@/components/record-card/contract-lacks"
import { sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { ContractRequestRow } from "@/lib/clm/contract-requests"

const PICTURE: Record<string, string> = { tender: "documents/sealed", auction: "documents/deadline", order: "warehouse/documents", quote: "warehouse/sale" }
const STATUS: Record<string, string> = { draft: "statusDraft", pending_approval: "statusPendingApproval", approved: "statusApproved", active: "statusActive", renewing: "statusRenewing", renewed: "statusRenewed", expired: "statusExpired", terminated: "statusTerminated", rejected: "statusRejected", cancelled: "statusCancelled" }
const BLOCK = "rounded-2xl border bg-card p-4 shadow-xs md:p-5"
/** The drawing stands on white in the dark theme too. */
const Picture = ({ name, size = 52 }: { name: string; size?: number }) => (
  <span className="grid shrink-0 place-items-center rounded-2xl bg-white shadow-sm" style={{ width: size, height: size }}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/icons/${name}.svg`} alt="" width={size * 0.7} height={size * 0.7} />
  </span>
)
const TONE = { plain: "bg-muted text-muted-foreground", good: "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300", hot: "bg-primary/10 text-orange-800 dark:text-orange-300", bad: "bg-destructive/10 text-red-700 dark:text-red-300" }
const Tag = ({ tone = "plain", children }: { tone?: keyof typeof TONE; children: ReactNode }) => <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold", TONE[tone])}>{children}</span>

type Answer = { requests: ContractRequestRow[]; mayWrite: boolean }
async function read(): Promise<Answer> {
  const res = await fetch("/api/v1/contracts/requests")
  if (!res.ok) throw new Error(String(res.status))
  return ((await res.json()) as { data: Answer }).data
}
export function ModuleRequests() {
  const t = useTranslations("contractInbox"), tc = useTranslations("contracts"), locale = useLocale(), { day } = useCardDays(), lacksText = useLacks()
  const [data, setData] = useState<Answer | null>(null), [failed, setFailed] = useState(false), [busy, setBusy] = useState(""), [drop, setDrop] = useState<{ id: string; reason: string } | null>(null)
  const load = useCallback(() => read().then((next) => { setData(next); setFailed(false) }, () => setFailed(true)), [])
  useEffect(() => { void load() }, [load])
  const act = async (id: string, body: object) => {
    setBusy(id)
    try {
      const res = await fetch(`/api/v1/contracts/requests/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = (await res.json().catch(() => ({}))) as { data?: { contractId: string | null; lacks: string[] } }
      if (!res.ok) toast.error(t(res.status === 409 ? "done" : "failed"))
      else if (out.data?.contractId) toast.success(t("madeNow"))
      else if (out.data) toast.message(`${t("stillLacks")}: ${lacksText(out.data.lacks, data?.requests.find((one) => one.requestId === id)?.party ?? null)}`)
      else setDrop(null)
    } catch { toast.error(t("failed")) } finally { setBusy(""); void load() }
  }
  if (failed) return <div className={cn(BLOCK, "flex flex-wrap items-center gap-3")} data-testid="module-requests-failed"><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={() => void load()}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div>
  if (!data) return <div className="flex justify-center py-8"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
  const waits = data.requests.filter((one) => !one.contract && one.dropped === null), over = data.requests.filter((one) => one.contract || one.dropped !== null)
  const head = (row: ContractRequestRow) => (
    <div className="flex items-start gap-3">
      <Picture name={PICTURE[row.source] ?? "documents/signed"} />
      <div className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">{row.href ? <Link href={row.href} className="font-semibold text-orange-800 underline-offset-4 hover:underline dark:text-orange-300">{t("from", { source: t(`source.${row.source}` as never), number: row.number })}</Link> : row.number}<span>{day(row.at)}</span></span>
        <b className="block text-[17px] leading-snug [overflow-wrap:anywhere]">{row.party ?? row.title}</b>
        <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{t(`side.${row.side}` as never)}{row.amount !== null && <b className="tabular-nums text-foreground"> · {sumText(row.amount, row.currency, locale)}</b>}</span>
      </div>
    </div>
  )
  return (
    <section className="@container space-y-4" data-testid="module-requests">
      <div><h2 className="text-xl font-bold">{t("title")}</h2><p className="max-w-[70ch] text-muted-foreground">{t("text")}</p></div>
      {!data.requests.length && <p className={cn(BLOCK, "text-muted-foreground")} data-testid="module-requests-none">{t("none")}</p>}
      {waits.length > 0 && <div><h3 className="mb-2 text-lg font-bold">{t("waiting")} <span className="text-muted-foreground">{waits.length}</span></h3>
        <ul className="grid gap-3 @[720px]:grid-cols-2">{waits.map((row) => (
          <li key={row.requestId} className={cn(BLOCK, "grid content-start gap-3 border-primary/60")} data-testid={`module-request-${row.requestId}`}>
            {head(row)}
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 [overflow-wrap:anywhere] dark:bg-amber-500/10 dark:text-amber-200" data-testid={`module-request-lacks-${row.requestId}`}>{row.lacks.length ? <><b>{t("lacks")}:</b> {lacksText(row.lacks, row.party)}</> : t("ready")}</p>
            {data.mayWrite && (drop?.id === row.requestId ? (
              <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (drop.reason.trim()) void act(row.requestId, { act: "drop", reason: drop.reason.trim() }) }}>
                <Input autoFocus className="h-11 rounded-xl" maxLength={500} placeholder={t("dropWhy")} aria-label={t("dropWhy")} value={drop.reason} onChange={(event) => setDrop({ id: row.requestId, reason: event.target.value })} />
                <div className="flex gap-2"><Button type="submit" className="h-11 rounded-xl" disabled={!drop.reason.trim() || busy !== ""}>{t("dropYes")}</Button><Button type="button" variant="ghost" className="h-11 rounded-xl" onClick={() => setDrop(null)}>{t("no")}</Button></div>
              </form>
            ) : (
              <div className="mt-auto flex flex-wrap gap-2">
                <Button asChild className="h-11 rounded-xl"><Link href={`/contracts/new?request=${row.requestId}`} data-testid={`module-request-fill-${row.requestId}`}><FileSignature className="mr-2 size-4" />{t("fill")}</Link></Button>
                <Button variant="outline" className="h-11 rounded-xl" disabled={busy !== ""} onClick={() => void act(row.requestId, { act: "make" })} data-testid={`module-request-retry-${row.requestId}`}>{busy === row.requestId ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RotateCw className="mr-2 size-4" />}{t("retry")}</Button>
                <Button variant="ghost" className="h-11 rounded-xl text-muted-foreground" onClick={() => setDrop({ id: row.requestId, reason: "" })} data-testid={`module-request-drop-${row.requestId}`}>{t("drop")}</Button>
              </div>
            ))}
          </li>
        ))}</ul></div>}
      {over.length > 0 && <div><h3 className="mb-2 text-lg font-bold">{t("made")} <span className="text-muted-foreground">{over.length}</span></h3>
        <ul className="grid gap-3 @[720px]:grid-cols-2">{over.map((row) => <li key={row.requestId} className={cn(BLOCK, "grid content-start gap-3")}>
          {head(row)}
          {row.contract ? <Link href={`/contracts/${row.contract.id}`} className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-muted/60 px-3.5 font-semibold hover:bg-muted" data-testid={`module-request-contract-${row.requestId}`}><span className="min-w-0 truncate">№ {row.contract.number}</span><span className="flex shrink-0 items-center gap-2"><Tag tone={row.contract.status === "active" ? "good" : "plain"}>{tc((STATUS[row.contract.status] ?? "statusDraft") as never)}</Tag><ArrowRight className="size-4 text-muted-foreground" aria-hidden /></span></Link>
            : <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{t("dropped")}: {row.dropped}</p>}
        </li>)}</ul></div>}
    </section>
  )
}

/** One line above the list of contracts, only while something waits. */
export function ModuleRequestsStrip() {
  const t = useTranslations("contractInbox"), [count, setCount] = useState(0)
  useEffect(() => { read().then((data) => setCount((data?.requests ?? []).filter((one) => !one.contract && one.dropped === null).length), () => {}) }, [])
  if (!count) return null
  return <Link href="/contracts/request" className={cn(BLOCK, "flex items-center gap-3 border-primary/60 !py-3 hover:border-primary")} data-testid="module-requests-strip"><Picture name="documents/signed" size={40} /><b className="min-w-0 flex-1">{t("strip", { count })}</b><span className="flex items-center gap-1.5 font-semibold text-orange-800 dark:text-orange-300">{t("look")}<ArrowRight className="size-4" aria-hidden /></span></Link>
}
