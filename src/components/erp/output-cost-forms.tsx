"use client"

/** What a person writes beside the cost of the workshop's output (ERP card 047b): an expense nobody counts here yet (rule D-5.18), and the work that is not finished (rule B-513). */
import { useEffect, useId, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { AccountChoice } from "@/components/erp/operation-parts"
import type { OutputWork } from "@/components/erp/output-cost"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { erpRequest } from "@/components/erp/request"
import { Block, Pill, Tile } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import type { OperationAccount } from "@/lib/erp/operations"
import type { OutputGroup, OutputView } from "@/lib/erp/output-view-store"
import { cn } from "@/lib/utils"

/** What is usually missing, and the account it comes from: the wages owed, the wear of the machines gathered; anything else is asked. */
const USUAL = { wages: "533.01", wear: "112.01.3", other: "" } as const
type Usual = keyof typeof USUAL
const PICTURES: Record<Usual, readonly [string, "warehouse" | "accounting"]> = { wages: ["party", "warehouse"], wear: ["cost", "warehouse"], other: ["fee", "accounting"] }
/** A sum above nothing, as the server takes it; null — not a sum. */
const sumOf = (text: string): string | null => { const read = readNumber(text); return read === null || toUnits(read, SCALE.money) <= 0n ? null : fromUnits(toUnits(read, SCALE.money), SCALE.money) }

export function AddExpense({ work, groups }: { work: OutputWork; groups: readonly OutputGroup[] }) {
  const t = useTranslations("erpWork.outputCost.add")
  const id = useId()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<Usual | null>(null)
  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [group, setGroup] = useState("")
  const [credit, setCredit] = useState<OperationAccount | null>(null)
  const [accounts, setAccounts] = useState<readonly OperationAccount[]>([])
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState("")
  const [key, setKey] = useState("")
  const asked = kind === "other"
  useEffect(() => {
    if (!asked || accounts.length) return
    let live = true
    erpRequest<{ accounts: OperationAccount[] }>("/operations/new").then((next) => { if (live) setAccounts(next.accounts.filter((one) => !one.group && !one.offBalance)) }, () => {})
    return () => { live = false }
  }, [asked, accounts.length])
  const named = groups.filter((one) => one.itemGroupId)
  const start = () => { setOpen(true); setKind(null); setName(""); setAmount(""); setGroup(""); setCredit(null); setTried(false); setFailed(""); setKey(crypto.randomUUID()) }
  const sum = sumOf(amount), from = kind === null ? "" : asked ? credit?.code ?? "" : USUAL[kind], called = kind === null ? "" : asked ? name.trim() : t(`kinds.${kind}.said`)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (!sum || !from || !called || work.busy) return
    const refused = await work.write({ action: "expense", name: called, amount: sum, credit: from, itemGroupId: group || null, key })
    setFailed(refused)
    if (!refused) setOpen(false)
  }
  if (!open) return <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={start} data-testid="expense-add"><Plus className="size-4" aria-hidden /> {t("open")}</Button>
  return (
    <form onSubmit={save} className="mt-3 space-y-3.5 rounded-2xl bg-muted/60 p-3.5" data-testid="expense-form">
      <p className="font-bold">{t("what")}</p>
      <div className="grid gap-2">{(Object.keys(USUAL) as Usual[]).map((one) => <Tile key={one} picture={PICTURES[one][0]} from={PICTURES[one][1]} name={t(`kinds.${one}.name`)} text={t(`kinds.${one}.text`)} on={kind === one} onPress={() => setKind(one)} small testId={`expense-${one}`} />)}</div>
      {kind && <>
        {asked && <div><label htmlFor={`${id}-name`} className="mb-1 block text-sm font-semibold">{t("name")}</label><Input id={`${id}-name`} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} placeholder={t("nameHint")} aria-invalid={(tried && !called) || undefined} className="h-11 bg-card" data-testid="expense-name" /></div>}
        <div><label htmlFor={`${id}-sum`} className="mb-1 block text-sm font-semibold">{t("sum")}</label><Input id={`${id}-sum`} inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0,00" aria-invalid={(tried && !sum) || undefined} className="h-11 bg-card text-right text-lg font-bold tabular-nums" data-testid="expense-sum" />{tried && !sum && <span className="mt-1 block text-sm text-destructive" role="alert">{t("noSum")}</span>}</div>
        {named.length > 0 && <div><p className="mb-1.5 text-sm font-semibold">{t("whose")}</p><div className="flex flex-wrap gap-2"><Pill on={group === ""} onPress={() => setGroup("")} testId="expense-all">{t("all")}</Pill>{named.map((one) => <Pill key={one.itemGroupId} on={group === one.itemGroupId} onPress={() => setGroup(one.itemGroupId)} testId={`expense-group-${one.itemGroupId}`}>{one.name}</Pill>)}</div></div>}
        {asked
          ? <AccountChoice side="credit" accounts={accounts} value={credit} onPick={setCredit} onClear={() => setCredit(null)} invalid={tried && !credit} testId="expense-account" />
          : <p className="text-sm leading-snug text-muted-foreground">{t("entry", { credit: from })}</p>}
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="expense-failed">{failed}</p>}
      </>}
      <div className="flex flex-wrap gap-2.5"><Button type="submit" disabled={!kind || work.busy} className="min-h-11 flex-1" data-testid="expense-save">{work.busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("save")}</Button><Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>{t("cancel")}</Button></div>
    </form>
  )
}

/** «Осталась незаконченная работа?»: how much of what a group has spent goes to the next month; what nothing was made of goes by itself, and is said. */
export function UnfinishedWork({ work, view }: { work: OutputWork; view: OutputView }) {
  const t = useTranslations("erpWork.outputCost.unfinished")
  const groups = view.groups.filter((one) => one.itemGroupId && one.made), idle = view.groups.filter((one) => !one.made && /[1-9]/.test(one.cost))
  const said = groups.filter((one) => one.unfinished && /[1-9]/.test(one.unfinished))
  const [open, setOpen] = useState(false)
  if (!groups.length && !idle.length) return null
  return (
    <Block title={t(said.length ? "titleSaid" : "title")} testId="output-unfinished">
      <p className="-mt-1.5 text-sm leading-snug text-muted-foreground">{t("text")}</p>
      {idle.length > 0 && <ul className="mt-3 grid gap-2">{idle.map((one) => <li key={`${one.account}|${one.itemGroupId}`} className="flex items-baseline justify-between gap-3 rounded-xl bg-primary/8 px-3.5 py-2.5" data-testid="unfinished-idle"><span className="min-w-0 text-sm leading-snug">{one.itemGroupId ? t("idle", { name: one.name }) : t("idleAll")}</span><b className="whitespace-nowrap tabular-nums">{manat(one.cost)}</b></li>)}</ul>}
      {(open || said.length > 0) && <ul className="mt-3 grid gap-2.5">{(open ? groups : said).map((one) => <GroupWork key={`${one.account}|${one.itemGroupId}|${one.unfinished}`} one={one} work={work} />)}</ul>}
      {!open && groups.length > said.length && work.mayWrite && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={() => setOpen(true)} data-testid="unfinished-open">{t("open")}</Button>}
    </Block>
  )
}
function GroupWork({ one, work }: { one: OutputGroup; work: OutputWork }) {
  const t = useTranslations("erpWork.outputCost.unfinished")
  const id = useId()
  const [text, setText] = useState(one.unfinished && /[1-9]/.test(one.unfinished) ? figure(one.unfinished) : "")
  const [failed, setFailed] = useState("")
  const empty = !text.trim(), sum = empty ? null : sumOf(text), wrong = !empty && sum === null
  const changed = !wrong && (sum ?? "0.00") !== (one.unfinished ?? "0.00")
  const save = async () => { if (changed && !work.busy) setFailed(await work.write({ action: "unfinished", account: one.account, itemGroupId: one.itemGroupId, amount: sum })) }
  return (
    <li className="rounded-2xl bg-muted/60 p-3.5" data-testid={`unfinished-${one.itemGroupId}`}>
      <label htmlFor={id} className="block leading-snug"><b>{one.name}</b><span className="block text-sm text-muted-foreground">{t("gathered", { sum: manat(one.cost) })}</span></label>
      {work.mayWrite
        ? <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void save() }}><Input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} placeholder={t("none")} aria-invalid={wrong || one.over || undefined} className="h-11 min-w-0 flex-1 bg-card text-right font-bold tabular-nums" data-testid={`unfinished-sum-${one.itemGroupId}`} /><Button type="submit" variant={changed ? "default" : "outline"} disabled={!changed || work.busy} className="min-h-11" data-testid={`unfinished-save-${one.itemGroupId}`}>{t("save")}</Button></form>
        : <b className="mt-1 block tabular-nums">{one.unfinished ? manat(one.unfinished) : "—"}</b>}
      {(failed || wrong || one.over) && <p className="mt-1.5 text-sm text-destructive" role="alert">{failed || t(wrong ? "notSum" : "over")}</p>}
      {!failed && !wrong && !one.over && one.unfinished && /[1-9]/.test(one.unfinished) && !changed && <p className={cn("mt-1.5 text-sm", GO)}>{t("goes")}</p>}
    </li>
  )
}
