"use client"

/**
 * «İmzalar» — every document sent for signature in one list: who has signed,
 * who has not, and the one thing to do about it (docs/module-plans/sign-approvals.md).
 */
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { BellRing, FileCheck2, FileStack, FileText, Loader2, PenLine, Phone, Search, Send, Upload, Users } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { HelpButton } from "@/components/help/help-button"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { Avatar, Problem, SIGNER_STATE_CLASS, STATUS_CLASS, StatusDot } from "@/components/signatures/shared"
import { useSignUpload } from "@/components/signatures/use-upload"
import { formatDate, formatTime } from "@/lib/format-date"
import { checkPermission, type Role } from "@/lib/permissions"
import { announceSignaturesChanged } from "@/lib/sign-docs/signatures-changed"
import type { SignRow } from "@/lib/sign-docs/view"
import { cn } from "@/lib/utils"

type Tab = "waiting" | "signed" | "closed" | "draft"
interface ListData {
  rows: SignRow[]
  more: boolean
  counts: Record<Tab, number>
  tiles: {
    mine: { count: number; first: string | null }
    others: { count: number; oldestDays: number | null }
    signed: { count: number; averageHours: number | null }
    expiring: { count: number; next: string | null }
  }
}

/** «bu gün, 10:20», «dünən», «12 dekabr». */
export function useDayText() {
  const t = useTranslations("signatures")
  const locale = useLocale()
  return useCallback((value: string | null, withTime = false) => {
    if (!value) return ""
    const date = new Date(value)
    const today = new Date()
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000)
    if (days === 0) return withTime ? `${t("today")}, ${formatTime(date, locale, { hour: "2-digit", minute: "2-digit" })}` : t("today")
    if (days === 1) return t("yesterday")
    if (days === -1) return t("tomorrow")
    return formatDate(date, locale, date.getFullYear() === today.getFullYear() ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" })
  }, [t, locale])
}

export function useSignerStateText() {
  const t = useTranslations("signatures")
  const day = useDayText()
  return (signer: SignRow["signers"][number]) => {
    if (signer.state === "signed") return t("stateSigned", { day: day(signer.at) })
    if (signer.state === "declined") return t("stateDeclined", { day: day(signer.at) })
    return t(`state_${signer.state}`)
  }
}

function Tile({ label, value, note, hint, strong }: { label: string; value: number | null; note: string; hint: string; strong?: boolean }) {
  return (
    <Hint text={hint}>
      <div className="rounded-xl border bg-card px-5 py-4" tabIndex={0}>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className={cn("mt-1 text-3xl font-bold tabular-nums", strong && value ? "text-orange-600 dark:text-orange-400" : "text-foreground")}>{value ?? "…"}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground" title={note}>{note || " "}</p>
      </div>
    </Hint>
  )
}

/** How far a sending to many has got: the bar and the number, not a row of faces. */
export function BatchProgress({ signed, total }: { signed: number; total: number }) {
  const t = useTranslations("signatures")
  return (
    <div className="w-full max-w-sm self-center">
      <p className="text-sm">{t("batchProgress", { signed, total })}</p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-green-600" style={{ width: `${total > 0 ? Math.round((signed / total) * 100) : 0}%` }} /></div>
    </div>
  )
}

export function SignatureList() {
  const t = useTranslations("signatures")
  const router = useRouter()
  const day = useDayText()
  const stateText = useSignerStateText()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const maySend = checkPermission(role, "signatures", "write")

  const [tab, setTab] = useState<Tab>("waiting")
  const [query, setQuery] = useState("")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState(50)
  const [data, setData] = useState<ListData | null>(null)
  const [failed, setFailed] = useState(false)
  const [busyRow, setBusyRow] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const reads = useRef(0)
  const picker = useRef<HTMLInputElement>(null)
  const { upload, busy: uploading, problem, problemFile } = useSignUpload()

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const res = await fetch(`/api/v1/signatures?${new URLSearchParams({ tab, q: search, limit: String(limit) })}`)
      const body = await res.json().catch(() => null)
      if (read !== reads.current) return
      if (!res.ok || !body?.data) return setFailed(true)
      setFailed(false)
      setData(body.data)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [tab, search, limit])
  useEffect(() => { void load() }, [load])

  const act = async (row: SignRow) => {
    if (!row.action || busyRow) return
    if (row.action.kind === "fix") return router.push(`${row.href}?fix=${row.action.signerId}`)
    setBusyRow(row.id)
    try {
      const res = await fetch(row.action.url, { method: "POST" })
      const body = await res.json().catch(() => null)
      if (row.action.kind === "sign" && res.ok && body?.data?.path) {
        window.location.assign(`${body.data.path}?back=${encodeURIComponent(row.href)}`)
        return
      }
      if (row.action.kind === "remind" && res.ok) toast.success(row.kind === "batch" ? t("remindedCount", { count: body?.data?.reminded ?? 0 }) : t("reminded"))
      else toast.error(body?.code === "REMINDED_RECENTLY" ? t("remindedRecently") : row.action.kind === "sign" ? t("openFailed") : t("remindFailed"))
      announceSignaturesChanged()
      await load()
    } catch {
      toast.error(row.action.kind === "sign" ? t("openFailed") : t("remindFailed"))
    }
    setBusyRow(null)
  }

  const tiles = data?.tiles
  const average = (hours: number | null | undefined) => {
    if (hours === null || hours === undefined) return ""
    if (hours < 1) return t("averageUnderHour")
    const days = Math.floor(hours / 24)
    const rest = Math.round(hours - days * 24)
    return days > 0 ? t("averageDays", { days, hours: rest }) : t("averageHours", { hours: rest })
  }
  const counts = data?.counts
  const tabs: Tab[] = ["waiting", "signed", "closed", ...((counts?.draft ?? 0) > 0 || tab === "draft" ? (["draft"] as const) : [])]
  const nothingEver = Boolean(counts) && !search && Object.values(counts!).every((n) => n === 0)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (maySend) void upload(e.dataTransfer.files)
  }

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6" onDragOver={(e) => { if (maySend) { e.preventDefault(); setOver(true) } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }} onDrop={onDrop}>
      <PageHeader
        titleTourId="signatures-title"
        title={<>{t("title")} <HelpButton slug="signatures" variant="label" /></>}
        description={<p className="text-sm text-muted-foreground">{t("subtitle")}</p>}
        actions={maySend && (<>
          <Hint text={t("templatesHint")}><Button asChild variant="outline"><Link href="/signatures/templates" data-testid="signatures-templates"><FileStack /> {t("templates")}</Link></Button></Hint>
          <Hint text={t("sendHint")}>
            <Button type="button" onClick={() => picker.current?.click()} disabled={uploading} data-testid="signatures-upload">
              {uploading ? <Loader2 className="animate-spin" /> : <Send />} {uploading ? t("uploading") : t("send")}
            </Button>
          </Hint>
        </>)}
      />
      <input ref={picker} type="file" accept="application/pdf,.pdf" multiple className="hidden" data-testid="signatures-file" aria-label={t("send")} onChange={(e) => { void upload(e.target.files); e.target.value = "" }} />
      {problem && <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"><Problem text={problemFile ? `${problemFile}: ${t(problem)}` : t(problem)} testId="upload-problem" /></div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Tile label={t("tileMine")} hint={t("tileMineHint")} value={tiles?.mine.count ?? null} note={tiles?.mine.first ?? ""} strong />
        <Tile label={t("tileOthers")} hint={t("tileOthersHint")} value={tiles?.others.count ?? null} note={tiles && tiles.others.count > 0 && tiles.others.oldestDays !== null ? (tiles.others.oldestDays > 0 ? t("oldestWaits", { days: tiles.others.oldestDays }) : t("allSentToday")) : ""} />
        <Tile label={t("tileSigned")} hint={t("tileSignedHint")} value={tiles?.signed.count ?? null} note={average(tiles?.signed.averageHours)} />
        <Tile label={t("tileExpiring")} hint={t("tileExpiringHint")} value={tiles?.expiring.count ?? null} note={tiles?.expiring.next ? day(tiles.expiring.next) : t("noneExpiring")} />
      </div>

      <section className={cn("rounded-xl border bg-card", over && "ring-2 ring-orange-400")}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("title")}>
            {tabs.map((value) => (
              <Button key={value} type="button" size="sm" role="tab" aria-selected={tab === value} variant={tab === value ? "selected" : "ghost"} onClick={() => { setTab(value); setLimit(50) }} data-testid={`signatures-tab-${value}`}>
                {t(`tab_${value}`)}{counts ? ` · ${counts[value]}` : ""}
              </Button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-9 pl-9" />
          </div>
        </div>

        {failed ? (
          <div className="space-y-3 p-10 text-center" data-testid="signatures-failed">
            <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : data.rows.length === 0 ? (
          nothingEver ? (
            <div className="px-6 py-12 text-center" data-testid="signatures-empty">
              <Upload className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="mt-3 text-lg font-semibold">{t("emptyTitle")}</p>
              <ol className="mx-auto mt-4 grid max-w-3xl gap-3 text-left sm:grid-cols-3">
                {[1, 2, 3].map((step) => (
                  <li key={step} className="rounded-lg border p-4">
                    <p className="text-sm font-semibold">{step}. {t(`emptyStep${step}`)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{t(`emptyStep${step}Text`)}</p>
                  </li>
                ))}
              </ol>
              {maySend && <p className="mt-4 text-sm text-muted-foreground">{t("emptyDrop")}</p>}
            </div>
          ) : (
            <p className="p-10 text-center text-sm text-muted-foreground" data-testid="signatures-none">{search ? t("nothingFound") : t(`none_${tab}`)}</p>
          )
        ) : (
          <ul className="divide-y">
            {data.rows.map((row) => (
              <li key={`${row.kind}-${row.id}`} className="relative grid items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_8.5rem_9.5rem]" data-testid={`signature-row-${row.id}`}>
                <div className="flex min-w-0 items-start gap-3">
                  {row.kind === "contract" ? <FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden /> : row.kind === "batch" ? <Users className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden /> : <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />}
                  <div className="min-w-0">
                    {/* the whole row opens the document; its button stays above this link */}
                    <Link href={row.href} className="break-words font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">{row.title}</Link>
                    <p className="truncate text-xs text-muted-foreground">{[row.kind === "contract" ? t("kindContract") : row.kind === "batch" ? t("kindBatch") : "PDF", row.about].filter(Boolean).join(" · ")}</p>
                  </div>
                </div>
                <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
                  {row.kind === "batch" && <BatchProgress signed={row.signed} total={row.total} />}
                  {row.signers.slice(0, 2).map((signer) => (
                    <div key={signer.id} className="flex min-w-[10rem] max-w-full flex-1 items-center gap-2">
                      <Avatar name={signer.fullName} />
                      <div className="min-w-0 text-sm leading-tight">
                        <p className="truncate" title={signer.fullName}>{signer.fullName}</p>
                        <p className={cn("text-xs", SIGNER_STATE_CLASS[signer.state])}>{stateText(signer)}</p>
                      </div>
                    </div>
                  ))}
                  {row.signers.length > 2 && <p className="self-center text-xs text-muted-foreground">{t("moreSigners", { count: row.signers.length - 2 })}</p>}
                </div>
                <div className="text-sm">
                  <StatusDot className={row.status === "waiting" && row.action?.kind === "fix" ? STATUS_CLASS.declined : STATUS_CLASS[row.status]}>
                    {row.status === "waiting" ? (row.action?.kind === "fix" ? t("notDelivered") : t("signedOf", { signed: row.signed, total: row.total })) : t(`status_${row.status}`)}
                  </StatusDot>
                  <p className="text-xs text-muted-foreground">{day(row.at, true)}</p>
                </div>
                <div className="relative z-10 md:justify-self-end">
                  {row.action && (
                    <Hint text={t(`action_${row.action.kind}_hint`)}>
                      <Button type="button" size="sm" variant="outline" disabled={busyRow !== null} onClick={() => void act(row)} data-testid={`signature-action-${row.id}`}>
                        {busyRow === row.id ? <Loader2 className="animate-spin" /> : row.action.kind === "sign" ? <PenLine /> : row.action.kind === "fix" ? <Phone /> : <BellRing />}
                        {t(`action_${row.action.kind}`)}
                      </Button>
                    </Hint>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data?.more && !failed && (
          <div className="border-t p-3 text-center"><Button type="button" variant="ghost" size="sm" onClick={() => setLimit((n) => n + 50)}>{t("showMore")}</Button></div>
        )}
      </section>
    </div>
  )
}
