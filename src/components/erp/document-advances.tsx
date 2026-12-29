"use client"

/**
 * The advance an invoice takes (ERP card 035, rules R-02–R-04): the program takes the money that came or went ahead by itself, a person
 * may name the payments, or take none. In the steps it is one line with «Dəyiş»; the accountant finds it in the window «Расчёты».
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { warehouseRequest } from "@/components/erp/request"
import { sumIn } from "@/components/erp/currency-parts"
import type { DocumentWork, Form } from "@/components/erp/document-state"
import { useGlance } from "@/components/erp/payment-parts"
import { Picture, Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ADVANCE_MODES, takeAdvances, type AdvanceMode, type TakenAdvance } from "@/lib/erp/advance-offset"
import { SCALE, formatFigure, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES } from "@/lib/erp/documents"
import type { AdvancePaper } from "@/lib/erp/documents-store"
import type { DocumentKind } from "@/lib/erp/documents"
import { hasTerm } from "@/lib/erp/payment-terms"
import { cn } from "@/lib/utils"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
const manat = (sum: string) => `${formatFigure(sum, SCALE.money)} ₼`
/** An advance paid in currency is taken in it (card 047j). */
const saying = (currency: string | null | undefined) => (sum: string) => (currency ? sumIn(sum, currency) : manat(sum))
const asPaper = (one: AdvancePaper) => ({ ...one, incomingNumber: "", dueDate: null })
export interface AheadPayment { left: string; document: AdvancePaper }

/** The money ahead of this counterparty on the day of the document, and what of it the invoice would take as it is written now. */
export function useAhead({ kind, form, total, sums, documentId, version }: { kind: DocumentKind; form: Form | null; total: string; sums: boolean; documentId: string | null; version: string }) {
  const [found, setFound] = useState<{ of: string; advances: AheadPayment[] }>({ of: "", advances: [] })
  const place = form && hasTerm(kind) && sums && form.legalEntityId && form.counterpartyId && form.contractId ? { organization: form.legalEntityId, counterparty: form.counterpartyId, contract: form.contractId, date: form.date, ...(documentId ? { document: documentId } : {}) } : null
  const of = place ? new URLSearchParams(place).toString() : ""
  useEffect(() => {
    if (!of) return
    let live = true
    warehouseRequest<{ advances: AheadPayment[] }>(`/documents/${kind}/advances?${of}`).then(({ advances }) => { if (live) setFound({ of, advances }) }).catch(() => { if (live) setFound({ of, advances: [] }) })
    return () => { live = false }
  }, [of, kind, version])
  const advances = of && found.of === of ? found.advances : []
  const named = form ? advances.flatMap(({ document }) => { const sum = readNumber(form.advances[document.id] ?? ""); return sum && /[1-9]/.test(sum) ? [{ documentId: document.id, amount: sum }] : [] }) : []
  const takes = form ? takeAdvances(total, advances.map((one) => ({ documentId: one.document.id, left: one.left, vat: "0.00" })), form.advanceMode, named) : []
  return { advances, named, takes, sum: text(takes.reduce((sum, one) => sum + units(one.amount), 0n)) }
}
/** What the server is told: the way, and the payments a person named. */
export const advancesBody = (form: Form) => ({
  advanceMode: form.advanceMode,
  ...(form.advanceMode === "document" ? { advances: Object.entries(form.advances).flatMap(([documentId, typed]) => { const sum = readNumber(typed); return sum && /[1-9]/.test(sum) ? [{ documentId, amount: sum }] : [] }) } : {}),
})

/** The line of the check step: shown only where there is money ahead, or a person has said something about it. */
export function AdvanceFact({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.advance")
  const words = useTranslations("erpWork.steps")
  const [open, setOpen] = useState(false)
  const { form, ahead, kind, totals, editable } = work
  if (!form || !hasTerm(kind) || (!ahead.advances.length && form.advanceMode === "auto")) return null
  const say = saying(work.currency?.code)
  const rest = text(units(totals.total) - units(ahead.sum))
  const taken = units(ahead.sum) > 0n
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5" data-testid="fact-advance">
      <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{t(kind === "sale" ? "paidUs" : "wePaid")}</dt>
      <dd className="m-0 min-w-0 flex-1 break-words font-semibold">
        <span data-testid="advance-says">{taken ? t("takes", { sum: say(ahead.sum) }) : t("takesNone")}</span>
        <span className="block text-sm font-normal text-muted-foreground" data-testid="advance-rest">{taken ? units(rest) > 0n ? t("rest", { sum: say(rest) }) : t("closed") : t("waits", { sum: say(text(ahead.advances.reduce((sum, one) => sum + units(one.left), 0n))) })}</span>
      </dd>
      {!open && editable && <Button variant="ghost" size="sm" className="min-h-10 text-sm text-orange-800 dark:text-orange-300" onClick={() => setOpen(true)} data-testid="advance-change">{words("change")}</Button>}
      {open && editable && <div className="mt-1.5 w-full rounded-2xl bg-muted/60 p-3.5" data-testid="advance-choice"><AdvanceChoice work={work} /></div>}
    </div>
  )
}

/** The three ways, and the payments when a person chooses among them. */
export function AdvanceChoice({ work, sheet = false }: { work: DocumentWork; sheet?: boolean }) {
  const t = useTranslations("erpWork.advance")
  const due = useTranslations("erpWork.due")
  const nameOf = useGlance()
  const { form, ahead, change, editable, totals } = work
  if (!form) return null
  const say = saying(work.currency?.code)
  const takenOf = (id: string) => ahead.takes.find((one) => one.documentId === id)?.amount ?? "0.00"
  /** Chosen by hand it begins with what the program would have taken. */
  const choose = (advanceMode: AdvanceMode) => change({ advanceMode, ...(advanceMode === "document" && form.advanceMode !== "document" ? { advances: Object.fromEntries(takeAdvances(totals.total, ahead.advances.map((one) => ({ documentId: one.document.id, left: one.left, vat: "0.00" })), "auto").map((one) => [one.documentId, formatFigure(one.amount, SCALE.money)])) } : {}) })
  const put = (id: string, typed: string) => change({ advances: { ...form.advances, [id]: typed } })
  const own = form.advanceMode === "document"
  return (
    <>
      {sheet ? (
        <select id="settlement-offset" value={form.advanceMode} disabled={!editable} onChange={(event) => choose(event.target.value as AdvanceMode)} className="mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60" data-testid="settlement-offset">{ADVANCE_MODES.map((one) => <option key={one} value={one}>{due(`offsets.${one}`)}</option>)}</select>
      ) : (
        <div className="flex flex-wrap gap-2">{ADVANCE_MODES.map((one) => <Pill key={one} on={form.advanceMode === one} onPress={() => choose(one)} testId={`advance-${one}`}>{t(`modes.${one}`)}</Pill>)}</div>
      )}
      <p className="mt-2 text-sm leading-snug text-muted-foreground">{t(`means.${form.advanceMode}`)}</p>
      {form.advanceMode !== "none" && ahead.advances.length > 0 && (
        <ul className="mt-3 grid gap-2" data-testid="advance-list">{ahead.advances.map((one) => {
          const typed = readNumber(form.advances[one.document.id] ?? "")
          const over = own && typed !== null && units(typed) > units(one.left)
          return (
            <li key={one.document.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl border bg-card px-3.5 py-2.5">
              <span className="min-w-0"><b className="block leading-snug">{nameOf(asPaper(one.document))}</b><span className={cn("text-sm", over ? "font-medium text-destructive" : "text-muted-foreground")}>{t(over ? "over" : "left", { sum: say(one.left) })}</span></span>
              {own ? <Input inputMode="decimal" value={form.advances[one.document.id] ?? ""} disabled={!editable} onChange={(event) => put(one.document.id, event.target.value)} placeholder="0,00" aria-label={t("take", { name: nameOf(asPaper(one.document)) })} aria-invalid={over} className="h-10 w-36 text-right tabular-nums" data-testid={`advance-sum-${one.document.id}`} />
                : <b className="whitespace-nowrap tabular-nums" data-testid={`advance-takes-${one.document.id}`}>{say(takenOf(one.document.id))}</b>}
            </li>
          )
        })}</ul>
      )}
      {form.advanceMode !== "none" && !ahead.advances.length && <p className="mt-2 text-sm text-muted-foreground" data-testid="advance-empty">{t("nothing")}</p>}
    </>
  )
}

/** Of a posted invoice: what it took, by the payments. */
export function AdvanceTaken({ advances, kind, total, currency }: { /** The currency they were paid in; none — manats. */ currency?: string | null; advances: readonly (TakenAdvance & { document: AdvancePaper })[]; kind: DocumentKind; total: string }) {
  const t = useTranslations("erpWork.advance")
  const nameOf = useGlance()
  const say = saying(currency)
  const taken = advances.filter((one) => units(one.amount) > 0n)
  if (!taken.length) return null
  const sum = taken.reduce((all, one) => all + units(one.amount), 0n), rest = units(total) - sum
  return (
    <div className="mt-3 flex items-start gap-3 rounded-2xl bg-muted/60 p-3.5" data-testid="advance-taken">
      <Picture name="term" from="accounting" size="sm" />
      <div className="min-w-0 flex-1">
        <b className="block leading-snug">{t(kind === "sale" ? "tookOfBuyer" : "tookOfOurs", { sum: say(text(sum)) })}</b>
        <span className="block text-sm leading-snug text-muted-foreground">{rest > 0n ? t("rest", { sum: say(text(rest)) }) : <><Check className="mr-1 inline size-4 text-emerald-700" aria-hidden />{t("closed")}</>}</span>
        <ul className="mt-1.5 text-sm">{taken.map((one) => <li key={one.documentId} className="flex flex-wrap justify-between gap-x-3"><Link href={`${BOOK_PAGES[one.document.kind]}/${one.documentId}`} className="font-medium text-orange-800 hover:underline dark:text-orange-300">{nameOf(asPaper(one.document))}</Link><span className="tabular-nums">{say(one.amount)}</span></li>)}</ul>
      </div>
    </div>
  )
}
