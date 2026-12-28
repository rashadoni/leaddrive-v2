"use client"

/** One payment of the list: to whom, what for, in which state in words, how much, and the one thing to do with it now. */
import Link from "next/link"
import { useState } from "react"
import { Check, Eye, Landmark, Loader2, Pencil, Repeat } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Face } from "@/components/invoices/board/kit"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import type { PayAccount, PayRow } from "@/lib/finance/pay/board"
import type { EnvelopeOf } from "@/lib/finance/envelopes/plan"
import type { PayRequisites } from "@/lib/finance/pay/store"
import { cn } from "@/lib/utils"
import { useBooksOpen } from "../books-strip"
import { askPay, PAY_API, PAY_TONE, pagePath, payState, Requisites, usePayWords } from "./kit"
import { NoAccountYet } from "./requisites-form"
import { envelopeOfRow, SetAside } from "../funds/pay-from"
import { PayNow } from "./pay-now"

const WARM = "border-orange-200 bg-orange-50 text-orange-800 hover:border-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"

export function PayRowView({ row, first, open, canWrite, director, accounts, envelopes, card, onOpen, onDone }: {
  row: PayRow
  first: boolean
  /** The payment's form stands under the row. */
  open: boolean
  canWrite: boolean
  /** An administrator: a refused payment is theirs to take back, not to put right. */
  director: boolean
  accounts: readonly PayAccount[]
  envelopes: readonly EnvelopeOf[]
  card: PayRequisites | null
  onOpen: (open: boolean) => void
  onDone: () => void
}) {
  const words = usePayWords()
  const { t, money } = words
  const [busy, setBusy] = useState(false)
  const booksOpen = useBooksOpen()
  const state = payState(row, words)
  const part = row.paid > 0 && row.balance > 0
  const href = pagePath(row.key)
  const edit = `/finance/pay/new?of=${row.key}`

  const agree = async () => {
    setBusy(true)
    try {
      await askPay(`${PAY_API}/${row.key}/consent`, "POST", { answer: "yes" })
      toast.success(t("consent.given"))
      onDone()
    } catch (error) { toast.error(words.refusal(error)) } finally { setBusy(false) }
  }

  // Money was set aside for it: said under it before anybody asks whether there is enough.
  const kept = ["late", "week", "later", "ask"].includes(row.group) && !row.books ? envelopeOfRow(row, envelopes) : null
  const look = <Button asChild variant="outline" className={ROW_BUTTON}><Link href={href}><Eye aria-hidden />{t("act.open")}</Link></Button>
  const payable = row.group === "late" || row.group === "week" || row.group === "later"
  const button = payable && row.books ? (booksOpen ? <Button asChild variant="outline" className={ROW_BUTTON}><Link href={row.books.payHref} data-testid="row-pay-there"><Landmark aria-hidden />{words.books("pay.act")}</Link></Button> : look)
    : !canWrite ? look
    : payable ? <Button variant="outline" data-crm-color-role={row.group === "late" ? "status" : undefined} data-testid="row-pay" aria-expanded={open} onClick={() => onOpen(!open)} className={cn(ROW_BUTTON, row.group === "late" && WARM, open && "border-orange-700 text-orange-800 dark:text-orange-300")}><Landmark aria-hidden />{t("act.pay")}</Button>
    : row.group === "ask" && !row.own ? <Button variant="outline" data-crm-color-role="status" data-testid="row-agree" disabled={busy} onClick={() => void agree()} className={cn(ROW_BUTTON, WARM)}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("act.agree")}</Button>
    : row.group === "new" ? <Button asChild variant="outline" className={ROW_BUTTON}><Link href={edit} data-testid="row-check"><Eye aria-hidden />{t("act.check")}</Link></Button>
    : row.group === "no" && !director ? <Button asChild variant="outline" className={ROW_BUTTON}><Link href={edit}><Pencil aria-hidden />{t("act.fix")}</Link></Button>
    : look

  return (
    <>
      <div className={rowClass(first)} data-testid="pay-row" data-pay={row.key} data-group={row.group}>
        <Face name={row.party.name} />
        <Link href={row.group === "new" && canWrite ? edit : href} className="group min-w-[33%] flex-1 basis-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <b className="block truncate text-[15.5px] font-semibold underline-offset-4 group-hover:underline">{row.party.name}</b>
          <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] leading-snug text-muted-foreground">
            {row.source === "monthly" && <Repeat className="h-3.5 w-3.5 shrink-0" aria-label={t("source.monthly")} />}<span className="truncate">{row.title}</span>
          </span>
        </Link>
        <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none">
          <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", PAY_TONE[state.tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b>
          {state.sub && <span className="block truncate text-[13.5px] leading-snug text-muted-foreground" title={state.sub}>{state.sub}</span>}
        </div>
        <div className="order-1 max-w-[46%] text-right tabular-nums @[760px]:order-none @[760px]:max-w-none">
          <b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(part ? row.balance : row.total, row.currency)}</b>
          {part && <>
            <span className="ml-auto block max-w-[150px] text-[13px] leading-snug text-muted-foreground [text-wrap:balance]">{t("leftOf", { total: money(row.total, row.currency) })}</span>
            <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.min(100, (row.paid / Math.max(row.total, 0.01)) * 100)}%` }} /></span>
          </>}
        </div>
        {button}
      </div>
      {!open && kept && <div className="-mt-1 mb-2 px-2 @[760px]:pl-[72px]"><SetAside envelope={kept} sum={row.balance} /></div>}
      {open && payable && !row.books && (
        <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 p-4 @container @[760px]:mx-2 @[760px]:p-5">
          <div className="grid gap-x-9 gap-y-5 @[720px]:grid-cols-2">
            <PayNow row={row} accounts={accounts} envelopes={envelopes} onClose={() => onOpen(false)} onDone={() => { onOpen(false); onDone() }} />
            <div><p className="mb-1 text-sm font-semibold text-muted-foreground">{t("requisites.title")}</p><Requisites card={card} row={row} missing={<NoAccountYet companyId={row.party.companyId} payKey={row.key} onSaved={onDone} />} /></div>
          </div>
        </div>
      )}
    </>
  )
}
