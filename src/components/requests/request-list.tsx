"use client"

/** «Sorğular»: what waits for me, what I asked for, everything I may see (docs/module-plans/sign-approvals.md). */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Banknote, FileText, Loader2, PackageCheck, Paperclip, Plus, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { Select } from "@/components/ui/select"
import { RequestDecision } from "@/components/requests/request-decision"
import { REQUEST_STATUS_CLASS, TypeIcon } from "@/components/requests/shared"
import { Avatar, StatusDot } from "@/components/signatures/shared"
import { useDayText } from "@/components/signatures/signature-list"
import { amountLabel, requestHeading, typeLabel, workingDaysLabel } from "@/lib/requests/text"
import type { ElsewhereItem } from "@/lib/requests/elsewhere"
import type { RequestType } from "@/lib/requests/types"
import type { RequestView } from "@/lib/requests/view"
import { cn } from "@/lib/utils"

type Tab = "waiting" | "mine" | "all"
interface ListData { rows: RequestView[]; elsewhere?: ElsewhereItem[]; more: boolean; counts: { waiting: number; mine: number } }

const ELSEWHERE_ICON = { contract: FileText, purchase_order: PackageCheck, payment_order: Banknote } as const

/** Who the request waits for now, in one line. */
export function useStepLine() {
  const t = useTranslations("requests")
  return (request: RequestView) => {
    const active = request.steps.find((step) => step.status === "active")
    if (!active) return null
    const names = active.people.map((p) => p.name ?? "—")
    return t("waitsFor", { people: names.length > 2 ? t("andMore", { name: names[0], count: names.length - 1 }) : names.join(` ${t("or")} `) })
  }
}

export function RequestList() {
  const t = useTranslations("requests")
  const locale = useLocale()
  const day = useDayText()
  const stepLine = useStepLine()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const admin = role === "admin" || role === "superadmin"
  const [tab, setTab] = useState<Tab>("waiting")
  const [typeKey, setTypeKey] = useState("")
  const [types, setTypes] = useState<RequestType[]>([])
  const [limit, setLimit] = useState(30)
  const [data, setData] = useState<ListData | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const res = await fetch(`/api/v1/requests?${new URLSearchParams({ tab, limit: String(limit), ...(typeKey ? { type: typeKey } : {}) })}`)
      const body = await res.json().catch(() => null)
      if (read !== reads.current) return
      if (!res.ok || !body?.data) return setFailed(true)
      setFailed(false)
      setData(body.data)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [tab, typeKey, limit])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    fetch("/api/v1/requests/types").then(async (res) => (res.ok ? (await res.json()).data.types : [])).then(setTypes).catch(() => undefined)
  }, [])

  const counts = data?.counts
  const elsewhere = data?.elsewhere ?? []
  const tabs: Tab[] = ["waiting", "mine", "all"]
  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        titleTourId="requests-title"
        title={<>{t("title")} <HelpButton slug="requests" variant="label" /></>}
        description={<p className="text-sm text-muted-foreground">{t("subtitle")}</p>}
        actions={
          <>
            {admin && <Hint text={t("typesHint")}><Button asChild variant="outline"><Link href="/requests/types/expense"><Settings2 /> {t("types")}</Link></Button></Hint>}
            <Hint text={t("newHint")}><Button asChild data-testid="request-new"><Link href="/requests/new"><Plus /> {t("new")}</Link></Button></Hint>
          </>
        }
      />
      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("title")}>
            {tabs.map((value) => (
              <Button key={value} type="button" size="sm" role="tab" aria-selected={tab === value} variant={tab === value ? "selected" : "ghost"} onClick={() => { setTab(value); setLimit(30) }} data-testid={`requests-tab-${value}`}>
                {t(`tab_${value}`)}{counts && value !== "all" ? ` · ${counts[value]}` : ""}
              </Button>
            ))}
          </div>
          <Select value={typeKey} onChange={(e) => setTypeKey(e.target.value)} aria-label={t("typeFilter")} className="h-9 w-full sm:w-52">
            <option value="">{t("typeAll")}</option>
            {types.map((type) => <option key={type.key} value={type.key}>{typeLabel(locale, { typeKey: type.key, typeName: type.name })}</option>)}
          </Select>
        </div>
        {failed ? (
          <div className="space-y-3 p-10 text-center" data-testid="requests-failed">
            <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : data.rows.length === 0 && elsewhere.length === 0 ? (
          <div className="space-y-1 p-10 text-center text-sm text-muted-foreground" data-testid="requests-none">
            <p className="font-medium text-foreground">{t(`none_${tab}`)}</p>
            <p>{t(`none_${tab}_text`)}</p>
          </div>
        ) : (
          <ul className="divide-y">
            {data.rows.map((request) => {
              const days = request.periodStart && request.periodEnd && !request.startTime ? workingDaysLabel(locale, request.periodStart, request.periodEnd) : null
              const line = request.status === "pending" && !request.may.decide ? stepLine(request) : null
              return (
                <li key={request.id} className="relative flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 transition-colors hover:bg-muted/40" data-testid={`request-row-${request.id}`}>
                  <TypeIcon typeKey={request.typeKey} className="mt-0.5" />
                  <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      {/* the whole row opens the request; the decision stays above this link */}
                      <Link href={`/requests/${request.id}`} className="break-words font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">{requestHeading(locale, request)}</Link>
                      {request.amount !== null && request.currency && <span className="font-semibold tabular-nums">{amountLabel(locale, request.amount, request.currency)}</span>}
                      {days && <span className="font-semibold">{days}</span>}
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-sm"><Avatar name={request.author.name ?? "—"} /> {request.author.name ?? "—"} <span className="text-muted-foreground">· {day(request.createdAt, true)}</span></p>
                    {request.note && <p className="line-clamp-2 break-words text-sm text-muted-foreground">{request.note}</p>}
                    {request.items.length > 0 && <p className="break-words text-sm text-muted-foreground">{request.items.slice(0, 4).map((item) => `${item.name} × ${item.quantity}`).join(", ")}{request.items.length > 4 ? "…" : ""}</p>}
                    {(request.files.length > 0 || line || (request.after && request.status === "pending")) && (
                      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {request.files.length > 0 && <span className="inline-flex items-center gap-1"><Paperclip className="h-3.5 w-3.5" aria-hidden /> {request.files.map((f) => f.fileName).join(", ")}</span>}
                        {line && <span>{line}</span>}
                        {request.after && request.status === "pending" && <span>{t(`afterLine_${request.after}`)}</span>}
                      </p>
                    )}
                  </div>
                  {request.may.decide ? (
                    <RequestDecision request={request} onDone={() => void load()} />
                  ) : (
                    <p className="text-sm"><StatusDot className={REQUEST_STATUS_CLASS[request.status]}>{t(`status_${request.status}`)}</StatusDot></p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {!failed && elsewhere.length > 0 && (
          <div data-testid="requests-elsewhere">
            <h2 className={cn("border-b bg-muted/40 px-4 py-2 text-sm font-medium text-muted-foreground", (data?.rows.length ?? 0) > 0 && "border-t")}>{t("elsewhere")}</h2>
            <ul className="divide-y">
              {elsewhere.map((item) => {
                const Icon = ELSEWHERE_ICON[item.kind]
                return (
                  <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4" data-testid={`elsewhere-${item.id}`}>
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                      <p className="flex flex-wrap items-baseline gap-x-3 font-semibold">
                        <span className="break-words">{t(`elsewhere_${item.kind}`, { number: item.number })}</span>
                        {item.amount !== null && item.currency && <span className="tabular-nums">{amountLabel(locale, item.amount, item.currency)}</span>}
                      </p>
                      {item.about && <p className="line-clamp-2 break-words text-sm text-muted-foreground">{item.about}</p>}
                      <p className="flex flex-wrap items-center gap-2 text-sm">{item.author && <><Avatar name={item.author} /> {item.author}</>} <span className="text-muted-foreground">{item.author ? "· " : ""}{day(item.at, true)}</span></p>
                    </div>
                    <Button asChild size="sm" variant="outline"><Link href={item.href}><ArrowRight /> {t(`open_${item.kind}`)}</Link></Button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {data?.more && !failed && <div className="border-t p-3 text-center"><Button type="button" variant="ghost" size="sm" onClick={() => setLimit((n) => n + 30)}>{t("showMore")}</Button></div>}
      </section>
    </div>
  )
}
