"use client"

/**
 * «Ödədim, yaz»: from which account, how much, when. The same form opens under a row of the list and in the dark band of
 * the payment's own page. The money is sent by the person in their bank; here it is written down.
 */
import { useId, useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Choice, fieldClass, Labelled, LIGHT, localDay, QUIET } from "@/components/invoices/board/kit"
import { typedNumber } from "@/lib/clm/contract-documents"
import type { PayAccount, PayRow } from "@/lib/finance/pay/board"
import { useFinanceAccess } from "@/lib/finance/hooks"
import type { EnvelopeOf } from "@/lib/finance/envelopes/plan"
import { cn } from "@/lib/utils"
import { envelopeOfRow, PayFrom } from "../funds/pay-from"
import { useEnvelopeWords } from "../funds/kit"
import { askPay, PAY_API, usePayWords } from "./kit"

/** The accounts of the payment's currency, then the till. With no account of it — the till alone is asked nothing. */
export function PlaceChoice({ accounts, currency, value, onChange, dark }: { accounts: readonly PayAccount[]; currency: string; value: string | null; onChange: (place: string) => void; dark?: boolean }) {
  const { t, money } = usePayWords()
  const options = [
    ...accounts.filter((account) => account.currency === currency).map((account) => ({ id: account.id, label: account.amount === null ? account.name : `${account.name} · ${money(account.amount, account.currency)}` })),
    { id: "cash", label: t("pay.cash") },
  ]
  return <Labelled dark={dark} label={t("pay.from")}><Choice dark={dark} label={t("pay.from")} value={value} onChange={onChange} options={options} /></Labelled>
}
export const firstPlace = (accounts: readonly PayAccount[], currency: string): string => accounts.find((account) => account.currency === currency)?.id ?? "cash"

/** «Bu hesabda … çatmır» — said, never a refusal: the statement may be older than the money. */
export function Shortage({ accounts, place, sum, dark }: { accounts: readonly PayAccount[]; place: string | null; sum: number; dark?: boolean }) {
  const { t, money } = usePayWords()
  const account = accounts.find((one) => one.id === place)
  if (!account || account.amount === null || !(sum > account.amount)) return null
  return <p data-testid="pay-shortage" className={cn("text-sm font-semibold", dark ? "text-[#ffc99f]" : "text-amber-800 dark:text-amber-300")}>{t("pay.short", { sum: money(Math.round((sum - account.amount) * 100) / 100, account.currency) })}</p>
}

export function PayNow({ row, accounts, envelopes = [], dark, onDone, onClose }: { row: PayRow; accounts: readonly PayAccount[]; /** Money set aside that it may be taken from. */ envelopes?: readonly EnvelopeOf[]; dark?: boolean; onDone: () => void; onClose: () => void }) {
  const words = usePayWords()
  const { t, money } = words
  const { canDelete } = useFinanceAccess()
  const id = useId()
  const [place, setPlace] = useState<string | null>(() => firstPlace(accounts, row.currency))
  const [sum, setSum] = useState(() => money(row.balance, row.currency).replace(/\s*[^\d\s.,\u00a0]+$/, "").trim())
  const [when, setWhen] = useState<"today" | "yesterday" | "other">("today")
  const [date, setDate] = useState(localDay(-2))
  const [envelope, setEnvelope] = useState<string | null>(() => envelopeOfRow(row, envelopes)?.id ?? null)
  const aside = useEnvelopeWords()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const typed = Math.round((typedNumber(sum) ?? Number.NaN) * 100) / 100
  const whole = row.kind === "order"

  const save = async () => {
    if (!(typed > 0)) return setProblem(t("pay.sumNeeded"))
    if (typed > row.balance) return setProblem(t("pay.tooMuch", { left: money(row.balance, row.currency) }))
    setProblem(null)
    setBusy(true)
    try {
      const paidOn = when === "today" ? localDay() : when === "yesterday" ? localDay(-1) : date
      const { paymentId, taken } = await askPay<{ paymentId: string; taken: { name: string; amount: number } | null }>(`${PAY_API}/${row.key}/payments`, "POST", { amount: typed, place, date: paidOn, ...(envelope ? { envelope } : {}) })
      const left = Math.round((row.balance - typed) * 100) / 100
      toast.success(left > 0 ? t("pay.part", { sum: money(typed, row.currency), left: money(left, row.currency) }) : t("pay.done"), {
        duration: 8000,
        description: taken ? aside.t("pay.taken", { sum: aside.round(taken.amount, row.currency), name: taken.name }) : undefined,
        action: canDelete ? { label: t("undo"), onClick: () => { void askPay(`${PAY_API}/${row.key}/payments/${paymentId}`, "DELETE").then(() => { toast.success(t("pay.takenBack")); onDone() }, (error) => toast.error(words.refusal(error))) } } : undefined,
      })
      onDone()
    } catch (error) {
      setProblem(words.refusal(error))
    } finally {
      setBusy(false)
    }
  }

  const sign = busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />
  return (
    <div className="grid content-start gap-3.5" data-testid="pay-now">
      <PlaceChoice dark={dark} accounts={accounts} currency={row.currency} value={place} onChange={setPlace} />
      <div className="grid gap-3.5 @[620px]:grid-cols-2">
        <Labelled dark={dark} label={t("pay.much")} htmlFor={`${id}-sum`} problem={problem}>
          <input id={`${id}-sum`} data-testid="pay-sum" inputMode="decimal" autoComplete="off" value={sum} readOnly={whole} aria-invalid={!!problem} onChange={(event) => { setSum(event.target.value); setProblem(null) }} onKeyDown={(event) => { if (event.key === "Enter") void save() }} className={cn(fieldClass(dark, !!problem), "font-semibold tabular-nums", whole && "opacity-80")} />
        </Labelled>
        <Labelled dark={dark} label={t("pay.when")}>
          <Choice dark={dark} label={t("pay.when")} value={when} onChange={setWhen} options={[{ id: "today", label: t("today") }, { id: "yesterday", label: t("yesterday") }, { id: "other", label: t("otherDay") }]} />
          {when === "other" && <input type="date" aria-label={t("otherDay")} data-testid="pay-date" value={date} max={localDay()} onChange={(event) => setDate(event.target.value)} className={cn(fieldClass(dark), "mt-1", dark && "[color-scheme:dark]")} />}
        </Labelled>
      </div>
      <Shortage accounts={accounts} place={place} sum={typed} dark={dark} />
      <PayFrom row={row} envelopes={envelopes} sum={typed > 0 ? typed : 0} value={envelope} onChange={setEnvelope} dark={dark} />
      <div className="flex flex-wrap items-center gap-2">
        {dark
          ? <><button type="button" className={LIGHT} data-testid="pay-go" disabled={busy} onClick={() => void save()}>{sign}{t("pay.go")}</button><button type="button" className={QUIET} onClick={onClose}>{t("close")}</button></>
          : <><Button className="h-11 !rounded-xl px-5 text-[15px] [&_svg]:size-[18px]" data-testid="pay-go" disabled={busy} onClick={() => void save()}>{sign}{t("pay.go")}</Button><Button variant="ghost" className="h-11 !rounded-xl text-[15px]" onClick={onClose}>{t("close")}</Button></>}
      </div>
      <p className={cn("text-[13.5px]", dark ? "text-[#dcc9ba]" : "text-muted-foreground")}>{t("pay.how")}</p>
    </div>
  )
}
