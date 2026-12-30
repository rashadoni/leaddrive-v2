"use client"

/** «Qaimələr»: by what there is to do with them. A press on the name opens the invoice, the button does the one thing it waits for. */
import { Fragment, useState } from "react"
import Link from "next/link"
import { Eye, Search } from "lucide-react"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { Face, FIELD, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { EQaimeBoard, EQaimeRow } from "@/lib/finance/e-qaime-board-store"
import { cn } from "@/lib/utils"
import { Chip } from "../bank/money-feed"
import { clockText } from "./auto-band"
import { E_QAIME_PATH, invoiceState, LINK, PORTAL_URL, TONE, useEQaimeWords, WARM } from "./kit"
import { PayBox } from "./pay-box"

export function Side<Id extends string>({ options, value, label, onPick }: { options: readonly { id: Id; label: string; count?: number }[]; value: Id; label: string; onPick: (id: Id) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:w-full dark:bg-muted">
      {options.map((one) => (
        <button key={one.id} type="button" data-crm-color-role="toggle" data-testid={`side-${one.id}`} aria-pressed={value === one.id} onClick={() => onPick(one.id)}
          className={cn("min-h-10 flex-auto rounded-[10px] px-3 text-[14.5px] font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4", value === one.id ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >{one.label}{one.count !== undefined && <b className="ml-1.5 font-semibold tabular-nums opacity-75">{one.count}</b>}</button>
      ))}
    </div>
  )
}

export function Periods({ periods, value, today, onPick }: { periods: readonly string[]; value: string | null; today: string; onPick: (id: string) => void }) {
  const { t, period } = useEQaimeWords()
  return <div role="group" aria-label={t("periods")} className="flex flex-[1_1_300px] flex-wrap gap-2">{periods.map((id) => <Chip key={id} pressed={value === id} testId={`period-${id}`} onClick={() => onPick(id)}>{period(id, today)}</Chip>)}</div>
}

export function InvoicesView({ data, typed, canWrite, busy, sendOn = false, fresh = [], onType, onSide, onPeriod, onMore }: {
  data: EQaimeBoard
  typed: string
  canWrite: boolean
  busy: boolean
  /** «Göndəriləcək» stands beside the two where the company sends from here. */
  sendOn?: boolean
  /** What came today, with the minute it was first seen. */
  fresh?: readonly { id: string; minute: number }[]
  onType: (text: string) => void
  onSide: (side: "inbox" | "outbox" | "send") => void
  onPeriod: (id: string) => void
  onMore: () => void
}) {
  const words = useEQaimeWords()
  const { t, money } = words
  const [open, setOpen] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const off = data.groups.find((group) => group.id === "off")
  const shown = data.groups.filter((group) => group.id !== "off" || cancelled)
  const nothing = data.groups.length === 0

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Side<"inbox" | "outbox" | "send"> label={t("view.invoices")} value={data.direction} onPick={onSide} options={[...(["inbox", "outbox"] as const).map((id) => ({ id, label: t(`side.${id}`), count: data.counts[id] })), ...(sendOn ? [{ id: "send" as const, label: t("side.send") }] : [])]} />
        <Periods periods={data.periods} value={data.period} today={data.today} onPick={onPeriod} />
        <label className={cn(FIELD, "flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
          <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
          <input value={typed} onChange={(event) => onType(event.target.value)} data-testid="eqaime-search" placeholder={t("search")} aria-label={t("search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
        </label>
      </div>
      <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-testid="eqaime-rows">
        {nothing && <p className="px-4 py-12 text-center text-muted-foreground" data-testid="eqaime-none">{t(typed ? "nothingFound" : "nothingHere")}</p>}
        {shown.map((group) => (
          <Fragment key={group.id}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pb-1.5 pt-4 @[760px]:px-3.5" data-testid={`group-${group.id}`}>
              <h2 className="text-[17px] font-bold tracking-tight">{t(`group.${group.id}`)}</h2><span className="text-[14.5px] font-medium tabular-nums text-muted-foreground">{t("groupSum", { count: group.count, sum: money(group.sum) })}</span>
              {(group.id === "answer" || group.id === "refused") && <p className="basis-full text-[14px] leading-snug text-muted-foreground">{t(`groupText.${group.id}`)}</p>}
            </div>
            {group.rows.map((row, index) => <Row key={row.id} row={row} came={fresh.find((one) => one.id === row.id)?.minute} first={index === 0} open={open === row.id} canWrite={canWrite} onOpen={() => setOpen(open === row.id ? null : row.id)} />)}
            {group.count > group.rows.length && <div className="px-3 pb-1 pt-2"><Button variant="outline" className="h-10 !rounded-xl" disabled={busy} data-testid={`more-${group.id}`} onClick={onMore}>{t("more", { count: group.count - group.rows.length })}</Button></div>}
          </Fragment>
        ))}
        {off && !cancelled && <p className="flex flex-wrap items-center gap-x-3 px-3 pt-3 text-[14px] font-medium text-muted-foreground @[760px]:px-3.5" data-testid="cancelled">{t("cancelled", { count: off.count })}<button type="button" className={LINK} onClick={() => setCancelled(true)}>{t("show")}</button></p>}
        {data.capped && <p className="px-3 pt-3 text-[14px] text-muted-foreground">{t("capped")}</p>}
      </section>
    </div>
  )
}

function Row({ row, came, first, open, canWrite, onOpen }: { row: EQaimeRow; came?: number; first: boolean; open: boolean; canWrite: boolean; onOpen: () => void }) {
  const words = useEQaimeWords()
  const { t, money, bare, day } = words
  const state = invoiceState(row, words)
  const href = `${E_QAIME_PATH}/${row.id}`
  const button = canWrite && (row.group === "answer" || row.group === "refused")
    ? <Button asChild variant="outline" data-crm-color-role={row.group === "answer" ? "status" : undefined} className={cn(ROW_BUTTON, row.group === "answer" && WARM)}><a href={PORTAL_URL} target="_blank" rel="noopener noreferrer" data-testid="row-portal">{t("act.portal")}</a></Button>
    : canWrite && row.group === "pay"
    ? <Button variant="outline" data-crm-color-role="status" data-testid="row-pay" aria-expanded={open} onClick={onOpen} className={cn(ROW_BUTTON, WARM, open && "border-orange-700")}>{t(row.similar ? "act.reply" : "act.pay")}</Button>
    : <Button asChild variant="outline" className={ROW_BUTTON}><Link href={href} data-testid="row-open"><Eye aria-hidden />{t("act.open")}</Link></Button>
  return (
    <>
      <div className={rowClass(first)} data-testid="eqaime-row" data-id={row.id} data-group={row.group}>
        <Face name={row.party.name} />
        <Link href={href} className="group min-w-[33%] flex-1 basis-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {came !== undefined && row.group !== "done" && row.group !== "off" && <span data-testid="row-new" className="mb-0.5 inline-block rounded-md bg-orange-100 px-1.5 text-[13px] font-semibold leading-5 text-orange-900 dark:bg-orange-500/20 dark:text-orange-200">{t("auto.newAt", { when: clockText(came) })}</span>}
          <b className="block truncate text-[15.5px] font-semibold underline-offset-4 group-hover:underline">{row.party.name}</b><span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere] @[760px]:truncate" title={row.what}>{row.what}, {day(row.day)}</span>
        </Link>
        <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold leading-snug", TONE[state.tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b>{state.sub && <span className="block text-[13.5px] leading-snug text-muted-foreground">{state.sub}</span>}</div>
        <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(row.total)}</b><span className="block text-[13px] text-muted-foreground max-[640px]:hidden">{t("vat", { sum: bare(row.vat) })}</span></div>
        {button}
      </div>
      {open && row.group === "pay" && <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 p-4 @container @[760px]:mx-2 @[760px]:p-5"><PayBox row={row} onDone={onOpen} /></div>}
    </>
  )
}
