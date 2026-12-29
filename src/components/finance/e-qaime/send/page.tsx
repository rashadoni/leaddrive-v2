"use client"

/**
 * An e-qaimə from an invoice in four steps (owner 2026-12-29, docs/mockups/e-qaime-send — «Давай»): what is missing is asked
 * here, the draft is written on the portal by the extension in the accountant's own Chrome, the signature is put in their
 * phone, and the number comes back to the invoice. Which step it is, is read from the invoices, not remembered.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, ArrowRight, Check, ExternalLink, Loader2, Search, TriangleAlert, Upload } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Face, FIELD, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { isTaxCode, maySend, type SendGap } from "@/lib/finance/e-qaime-send/draft"
import { useSendAct, useSendCards, useSendOn } from "@/lib/finance/e-qaime-send/hooks"
import type { CodeHint, SendCard } from "@/lib/finance/e-qaime-send/store"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { InstallSteps } from "../first-day"
import { LINK, useExtensionVersion } from "../kit"
import { canWriteDrafts, findCode, LIST_PATH, openPortalToSend, useSendWords } from "./kit"

const STEPS = ["check", "load", "sign", "done"] as const
type Step = 0 | 1 | 2 | 3
/** The whole goes at the pace of the slowest. */
export const stepOf = (rows: readonly Pick<SendCard, "stage" | "changed">[]): Step =>
  rows.some((row) => maySend(row.stage)) ? 0 : rows.some((row) => row.stage === "ready" || row.stage === "loading") ? 1 : rows.some((row) => row.stage === "loaded") ? 2 : 3

export function EQaimeSendPage() {
  const words = useSendWords()
  const { t } = words
  const params = useSearchParams()
  const on = useSendOn()
  const { canWrite } = useFinanceAccess()
  const ids = (params?.get("ids") ?? "").split(",").filter(Boolean)
  const { data, isError, error, refetch } = useSendCards(ids, on, (rows) => [1, 2].includes(stepOf(rows)))
  const rows = data?.rows ?? []
  const step = stepOf(rows)
  const one = rows.length === 1 ? rows[0] : null

  if (!on) return <p className="py-20 text-center text-muted-foreground" data-testid="send-off">{t("off")}</p>
  // Opened by its address, not from an invoice: the page is open, there is only nothing to send yet.
  if (!ids.length) return (
    <section className={cn(PANEL, "mx-auto grid max-w-xl justify-items-center gap-3 px-6 py-12 text-center")} data-testid="send-pick">
      <h1 className="text-2xl font-bold tracking-tight">{t("pick.title")}</h1>
      <p className="text-muted-foreground">{t("pick.text")}</p>
      <Button asChild data-crm-accent className="mt-2 h-12 !rounded-2xl px-5 text-base max-[480px]:w-full"><Link href={LIST_PATH} data-testid="send-pick-go">{t("pick.go")}<ArrowRight aria-hidden /></Link></Button>
    </section>
  )
  if (isError && !data) return <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{words.refusal(error)}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>
  if (!data) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-16 animate-pulse rounded-2xl bg-muted" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="eqaime-send" data-step={STEPS[step]}>
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-3 text-[15px]"><Link href={one ? `/invoices/${one.id}` : LIST_PATH} data-testid="send-back"><ArrowLeft aria-hidden />{one ? t("invoice", { number: one.number }) : t("list.name")}</Link></Button>
        <HelpButton slug="finance-e-qaime" variant="label" />
      </header>
      <h1 className="text-2xl font-bold tracking-tight">{t("title", { count: rows.length })}</h1>
      <ol className="grid grid-cols-4 gap-1 overflow-hidden rounded-2xl" aria-label={t("way")}>
        {STEPS.map((id, index) => {
          const passed = index < step || step === 3
          return (
            <li key={id} aria-current={index === step ? "step" : undefined} className={cn("flex min-h-[54px] items-center justify-center gap-2.5 px-2 py-1.5 text-center text-[13px] font-semibold leading-tight @[760px]:text-[15px]", passed ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200" : index === step ? "bg-orange-700 text-white" : "bg-[#e4e1de] text-muted-foreground dark:bg-muted")}>
              {passed ? <Check className="hidden h-5 w-5 shrink-0 @[560px]:block" aria-hidden /> : <b className="hidden text-lg @[560px]:block">{index + 1}</b>}
              <span>{t(`step.${id}`)}<small className="hidden text-[13px] font-medium opacity-85 @[760px]:block">{t(`stepText.${id}`)}</small></span>
            </li>
          )
        })}
      </ol>
      <div className="grid gap-4 @[900px]:grid-cols-2">
        {step === 0 ? <CheckStep rows={rows} own={data.own} canWrite={canWrite} /> : step === 3 ? <DoneStep rows={rows} /> : <PortalStep rows={rows} own={data.own} sign={step === 2} canWrite={canWrite} />}
        {one ? <Sheet row={one} own={data.own} /> : <Pile rows={rows} />}
      </div>
    </div>
  )
}

const Mark = ({ good }: { good: boolean }) => <i aria-hidden className={cn("grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full [&_svg]:h-[18px] [&_svg]:w-[18px]", good ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300" : "bg-card text-amber-800 dark:text-amber-300")}>{good ? <Check /> : <TriangleAlert />}</i>
function Line({ good, title, sub, children, testId }: { good: boolean; title: ReactNode; sub?: ReactNode; children?: ReactNode; testId?: string }) {
  return (
    <li data-testid={testId} data-good={good} className={cn("grid grid-cols-[34px_minmax(0,1fr)] gap-3", good ? "py-2.5" : "my-1 rounded-2xl bg-amber-100/80 p-3.5 dark:bg-amber-500/15")}>
      <Mark good={good} />
      <div><b className="block text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere]">{title}</b>{sub && <span className={cn("block text-[14px] leading-snug [overflow-wrap:anywhere]", good && "text-muted-foreground")}>{sub}</span>}{children}</div>
    </li>
  )
}
const CARD = cn(PANEL, "flex flex-col gap-4 p-5 @[760px]:p-6")
const HEAD = "text-[22px] font-bold leading-tight tracking-tight"

/** Where a gap is filled when it is not asked here. */
const gapHref = (gap: SendGap, row: SendCard): string | null => (gap.kind === "own" ? "/finance/settings" : gap.kind === "voen" && row.customer.id ? `/companies/${row.customer.id}` : gap.kind === "status" ? `/invoices/${row.id}` : gap.kind === "self" ? null : `/invoices/${row.id}/edit`)

function CheckStep({ rows, own, canWrite }: { rows: SendCard[]; own: { name: string; voen: string }; canWrite: boolean }) {
  const words = useSendWords()
  const { t, money } = words
  const version = useExtensionVersion()
  const act = useSendAct()
  const [asking, setAsking] = useState(false)
  const [install, setInstall] = useState(false)
  const gaps = rows.flatMap((row) => row.gaps.map((gap) => ({ row, gap })))
  const booked = rows.find((row) => row.inBooks)
  const own_ = gaps.find(({ gap }) => gap.kind === "own")
  const others = gaps.filter(({ gap }) => gap.kind !== "own" && gap.kind !== "code")
  // The same service on three invoices is one question.
  const codes = [...new Map(gaps.flatMap(({ row, gap }) => (gap.kind === "code" ? [[gap.name.toLowerCase(), { row, gap }] as const] : []))).values()]
  const ready = gaps.length === 0 && !booked
  const refused = rows.filter((row) => row.stage === "refused" && row.refusal)

  const load = () => {
    if (!ready) { setAsking(true); document.querySelector('[data-good="false"]')?.scrollIntoView?.({ block: "center", behavior: "smooth" }); return }
    if (!canWriteDrafts(version)) { setInstall(true); return }
    act.mutate({ load: rows.filter((row) => maySend(row.stage)).map((row) => row.id) }, { onSuccess: openPortalToSend, onError: (error) => toast.error(words.refusal(error)) })
  }
  return (
    <section className={CARD} data-testid="send-check">
      <h2 className={HEAD}>{t(ready ? "check.ready" : "check.missing", { count: codes.length + others.length + (own_ ? 1 : 0) + (booked ? 1 : 0) })}</h2>
      {refused.map((row) => <p key={row.id} role="alert" data-testid="portal-refused" className="flex gap-2.5 rounded-2xl bg-red-50 px-4 py-3 text-[14.5px] font-medium leading-snug text-red-800 dark:bg-red-950/40 dark:text-red-200"><TriangleAlert className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden /><span>{t("check.portalSaid", { number: row.number })} «{row.refusal}»</span></p>)}
      <ul>
        {own_ ? <Line good={false} testId="gap-own" title={t("gap.own")} sub={t("gapText.own")}><Link href="/finance/settings" className={LINK}>{t("gapAct.own")}<ArrowRight className="h-4 w-4" aria-hidden /></Link></Line> : <Line good title={t("check.own")} sub={`${own.name}, ${own.voen}`} />}
        {others.length === 0 && <Line good title={t("check.customer", { count: rows.length })} sub={rows.length === 1 ? `${rows[0].customer.name}, ${rows[0].customer.voen}` : t("check.customers", { count: rows.length })} />}
        {others.length === 0 && <Line good title={t("check.sum")} sub={t("check.sumText", { sum: money(rows.reduce((sum, row) => sum + row.total, 0)), vat: money(rows.reduce((sum, row) => sum + row.vat, 0)) })} />}
        {booked && <Line good={false} testId="gap-books" title={t("refused.INVOICE_IN_BOOKS")}><Link href="/accounting/eqaime/package" className={LINK}>{t("gapAct.books")}<ArrowRight className="h-4 w-4" aria-hidden /></Link></Line>}
        {others.map(({ row, gap }) => {
          const href = gapHref(gap, row)
          return <Line key={`${row.id}-${gap.kind}`} good={false} testId={`gap-${gap.kind}`} title={rows.length > 1 ? `${row.customer.name}: ${t(`gap.${gap.kind}`)}` : t(`gap.${gap.kind}`)} sub={t(`gapText.${gap.kind}`)}>{href && canWrite && <Link href={href} className={LINK}>{t(gap.kind === "voen" && row.customer.id ? "gapAct.voen" : "gapAct.invoice")}<ArrowRight className="h-4 w-4" aria-hidden /></Link>}</Line>
        })}
        {codes.map(({ row, gap }) => <CodeQuestion key={gap.name} name={gap.name} hints={row.hints[gap.line] ?? []} pressed={asking} canWrite={canWrite} linked={canWriteDrafts(version)} />)}
      </ul>
      {install && !canWriteDrafts(version) && <div className="grid gap-2" data-testid="send-install"><p className="text-[15px] font-medium">{t(version ? "install.old" : "install.none")}</p><InstallSteps onClose={() => setInstall(false)} /></div>}
      {canWrite && <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2"><Button data-crm-accent className="h-12 !rounded-2xl px-5 text-base max-[480px]:w-full" disabled={act.isPending} data-testid="send-load" onClick={load}>{act.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}{t("check.load")}</Button><span className="flex-[1_1_200px] text-[14px] leading-snug text-muted-foreground">{t("check.nothingYet")}</span></div>}
    </section>
  )
}

function CodeQuestion({ name, hints, pressed, canWrite, linked }: { name: string; hints: readonly CodeHint[]; pressed: boolean; canWrite: boolean; linked: boolean }) {
  const words = useSendWords()
  const { t } = words
  const act = useSendAct()
  const [text, setText] = useState("")
  const [found, setFound] = useState<CodeHint[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const take = (hint: CodeHint) => act.mutate({ name, code: hint.code, codeName: hint.name || null }, { onError: (error) => toast.error(words.refusal(error)) })
  const search = async () => {
    const typed = text.trim()
    setProblem(null)
    if (isTaxCode(typed)) return take({ code: typed, name: "" })
    if (typed.length < 3) return setProblem(t("code.short"))
    if (!linked) return setProblem(t("code.noExtension"))
    setBusy(true)
    const answer = await findCode(typed)
    setBusy(false)
    if (!answer.ok) return setProblem(t(answer.reason === "closed" || answer.reason === "signedOut" ? "code.closed" : "code.failed"))
    setFound(answer.codes)
    if (!answer.codes.length) setProblem(t("code.nothing"))
  }
  const shown = found?.length ? found : hints
  return (
    <Line good={false} testId="gap-code" title={t("code.ask", { name })} sub={t(shown.length ? (found?.length ? "code.found" : "code.hints") : "code.how")}>
      {canWrite && <>
        {shown.length > 0 && <div className="mt-2.5 grid gap-2">{shown.map((hint) => (
          <button key={`${hint.code}-${hint.name}`} type="button" data-crm-color-role="toggle" data-code={hint.code} disabled={act.isPending} onClick={() => take(hint)} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl border bg-card px-3.5 py-2 text-left transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <b className="line-clamp-2 min-w-0 flex-[1_1_200px] text-[14.5px] font-semibold leading-snug" title={hint.name}>{hint.name}</b><span className="tabular-nums text-[14px] text-muted-foreground">{hint.code}</span>
          </button>
        ))}</div>}
        <form className="mt-2.5 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void search() }}>
          <input value={text} onChange={(event) => { setText(event.target.value); setProblem(null) }} data-testid="code-text" aria-label={t("code.search")} placeholder={t("code.search")} className={cn(FIELD, "min-w-0 flex-[1_1_200px]", pressed && !text && "border-red-500 ring-1 ring-red-500")} />
          <Button type="submit" variant="outline" className="h-11 !rounded-xl" disabled={busy || act.isPending} data-testid="code-find">{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}{t(isTaxCode(text.trim()) ? "code.take" : "code.find")}</Button>
        </form>
        {problem && <p role="alert" data-testid="code-problem" className="mt-1.5 text-[14px] font-medium text-red-700 dark:text-red-400">{problem}</p>}
      </>}
    </Line>
  )
}

function PortalStep({ rows, own, sign, canWrite }: { rows: SendCard[]; own: { name: string; voen: string }; sign: boolean; canWrite: boolean }) {
  const words = useSendWords()
  const { t } = words
  const act = useSendAct()
  const changed = rows.find((row) => row.changed)
  const loading = rows.some((row) => row.stage === "loading")
  const drop = async () => {
    try {
      let left = false
      for (const row of rows) if (["ready", "loading", "loaded"].includes(row.stage)) left = !!(await act.mutateAsync({ drop: row.id }))?.draftLeft || left
      toast.success(t(left ? "portal.droppedLeft" : "portal.dropped"))
    } catch (error) { toast.error(words.refusal(error)) }
  }
  const points = sign ? ["press", "code", "pin"] : ["enter", "self", "wait"]
  return (
    <section className={CARD} data-testid={sign ? "send-sign" : "send-portal"}>
      <h2 className={HEAD}>{t(sign ? "portal.sign" : loading ? "portal.loading" : "portal.enter")}</h2>
      {changed && <p role="alert" data-testid="send-changed" className="rounded-2xl bg-red-50 px-4 py-3 text-[14.5px] font-medium leading-snug text-red-800 dark:bg-red-950/40 dark:text-red-200">{t("portal.changed", { number: changed.number })}</p>}
      <ol className="grid gap-3">
        {points.map((id, index) => (
          <li key={id} className="grid grid-cols-[34px_minmax(0,1fr)] items-start gap-3"><i aria-hidden className="grid h-[34px] w-[34px] place-items-center rounded-full bg-[#ffe3cf] font-bold not-italic text-[#5a2003]">{index + 1}</i><span className="text-[15px] leading-relaxed"><b className="block font-semibold">{t(`point.${id}`, { name: own.name })}</b><span className="text-muted-foreground">{t(`pointText.${id}`, { voen: own.voen })}</span></span></li>
        ))}
      </ol>
      <p className="flex items-center gap-2.5 text-[14.5px] text-muted-foreground" role="status"><Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{t("portal.watching")}</p>
      {canWrite && <div className="mt-auto flex flex-wrap gap-2.5"><Button data-crm-accent className="h-12 !rounded-2xl px-5 text-base max-[480px]:w-full" data-testid="send-open" onClick={openPortalToSend}><ExternalLink aria-hidden />{t("portal.open")}</Button><Button variant="outline" className="h-12 !rounded-2xl max-[480px]:w-full" disabled={act.isPending} data-testid="send-drop" onClick={() => void drop()}>{t("portal.drop")}</Button></div>}
    </section>
  )
}

function DoneStep({ rows }: { rows: SendCard[] }) {
  const { t } = useSendWords()
  const one = rows.length === 1 ? rows[0] : null
  return (
    <section className={cn(CARD, "justify-center")} data-testid="send-done">
      <span aria-hidden className="grid h-16 w-16 place-items-center rounded-full bg-emerald-700 text-white"><Check className="h-9 w-9" /></span>
      <h2 className="text-[28px] font-bold leading-tight tracking-tight">{t("done.title", { count: rows.length })}</h2>
      <p className="text-[15px]">{one ? <>{t("done.number")} <b className="whitespace-nowrap font-bold">{one.serial}</b></> : t("done.numbers")}</p>
      <ul>{["turn", "answer"].map((id) => <li key={id} className="grid grid-cols-[34px_minmax(0,1fr)] gap-3 py-2"><i aria-hidden className="grid h-[34px] w-[34px] place-items-center rounded-full bg-[#ffe3cf] text-[#5a2003]"><ArrowRight className="h-[18px] w-[18px]" /></i><span className="text-[15px] leading-snug"><b className="block font-semibold">{t(`done.${id}`)}</b><span className="text-muted-foreground">{t(`done.${id}Text`)}</span></span></li>)}</ul>
      <Button asChild className="h-12 self-start !rounded-2xl px-5 text-base max-[480px]:w-full"><Link href={one ? `/invoices/${one.id}` : LIST_PATH} data-testid="send-return">{t(one ? "done.toInvoice" : "done.toList")}</Link></Button>
    </section>
  )
}

/** What the e-qaimə says, before it is there. */
function Sheet({ row, own }: { row: SendCard; own: { name: string; voen: string } }) {
  const { t, money, quantity } = useSendWords()
  const party = (label: string, name: string, voen: string | null) => <div><span className="text-[#6a625b]">{label}</span><b className="block text-[15px] [overflow-wrap:anywhere]">{name}</b><span className="text-[#6a625b]">VÖEN {voen ?? "—"}</span></div>
  return (
    <section aria-label={t("sheet.name")} data-testid="send-sheet" className="rounded-[22px] bg-[#dedad6] p-3 @[760px]:p-6 dark:bg-black/40">
      <div className="mx-auto grid max-w-[660px] gap-5 rounded bg-white p-5 text-[14px] leading-normal text-[#1c1815] shadow-lg @[760px]:p-8">
        <div className="flex flex-wrap justify-between gap-2"><b className="text-[22px] font-bold tracking-tight">E-qaimə</b><span className="text-[#6a625b]">{row.serial ?? t("sheet.noNumber")}</span></div>
        <div className="grid gap-4 @[480px]:grid-cols-2">{party(t("sheet.from"), own.name, own.voen || null)}{party(t("sheet.to"), row.customer.name, row.customer.voen)}</div>
        <table className="w-full border-collapse tabular-nums">
          <thead><tr className="border-b-2 border-[#1c1815] text-left text-[13px] text-[#6a625b]"><th className="pb-1.5 font-medium">{t("sheet.what")}</th><th className="pb-1.5 pl-3 text-right font-medium">{t("sheet.net")}</th></tr></thead>
          <tbody>{row.lines.map((line) => <tr key={line.id} className="border-b border-[#e6e2de] align-top"><td className="py-2 [overflow-wrap:anywhere]">{line.name}<span className="block text-[13px] text-[#6a625b]">{quantity(line.quantity)} {line.unit}{line.code ? `, ${t("sheet.code", { code: line.code })}` : ""}</span>{!line.code && <span className="mt-0.5 inline-block rounded-md bg-[#fff1d6] px-2 text-[13px] font-semibold text-[#8a5200]">{t("sheet.noCode")}</span>}</td><td className="whitespace-nowrap py-2 pl-3 text-right">{money(line.net)}</td></tr>)}</tbody>
        </table>
        <dl className="ml-auto grid w-full max-w-[280px] grid-cols-[1fr_auto] gap-y-1 tabular-nums"><dt>{t("sheet.net")}</dt><dd className="text-right font-medium">{money(row.net)}</dd><dt>{t("sheet.vat")}</dt><dd className="text-right font-medium">{money(row.vat)}</dd><dt className="mt-1 border-t-2 border-[#1c1815] pt-1.5 text-lg font-bold">{t("sheet.total")}</dt><dd className="mt-1 border-t-2 border-[#1c1815] pt-1.5 text-right text-lg font-bold">{money(row.total)}</dd></dl>
        <p className="text-[13px] text-[#6a625b]">{t("sheet.day")}</p>
      </div>
    </section>
  )
}

function Pile({ rows }: { rows: SendCard[] }) {
  const { t, money } = useSendWords()
  return (
    <section className={cn(CARD, "content-start")} data-testid="send-pile">
      <header className="flex items-baseline justify-between gap-3"><h2 className="text-lg font-bold">{t("pile", { count: rows.length })}</h2><b className="whitespace-nowrap tabular-nums">{money(rows.reduce((sum, row) => sum + row.total, 0))}</b></header>
      <ul className="divide-y">{rows.map((row) => <li key={row.id} className="flex items-center gap-3 py-2.5"><Face name={row.customer.name} /><span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold">{row.customer.name}</b><span className="block text-[13.5px] text-muted-foreground">{row.serial ?? row.number}</span></span><b className="whitespace-nowrap text-[15px] font-semibold tabular-nums">{money(row.total)}</b></li>)}</ul>
    </section>
  )
}
