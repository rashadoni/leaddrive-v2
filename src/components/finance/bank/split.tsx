"use client"

/**
 * One transfer for several invoices or bills (owner 2026-12-28, docs/mockups/bank-many — «Давай, строй»): the documents
 * are ticked, the bar above them shows how the money is divided, and what is left over is called by its name. The screen
 * divides with the server's own function (lib/finance/bank-statement/split.ts): what stands here is what will be written.
 */
import { useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Check, Loader2, Plus, RotateCcw, Search } from "lucide-react"
import { fieldClass } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { cents } from "@/lib/finance/open-items"
import { useBankLineDocuments } from "@/lib/finance/hooks"
import { divide, docKey, restWords, type PartKind, type RestWord, type Share } from "@/lib/finance/bank-statement/split"
import { foldText } from "@/lib/finance/money/money"
import type { BankCandidate, BankDecision, BankLine } from "@/lib/finance/types"
import { cn } from "@/lib/utils"
import { isRecorded, MONEY_TONE, useBankWords } from "./kit"

const LINK = "inline-flex min-h-8 items-center gap-1.5 self-start justify-self-start rounded-md text-[14.5px] font-semibold text-[#a53a06] underline decoration-[#e8b89a] underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300 dark:decoration-orange-300/40"
/** Whole documents in the shades of money that came, one paid in part — in the colour of what still waits. */
const WHOLE = ["#2b8a57", "#0f7f72", "#6f7d1c", "#a8620f"]
const IN_PART = "#b8690c"
const REST_LOOK = { background: "repeating-linear-gradient(-45deg, rgb(140 82 40 / .34) 0 7px, rgb(140 82 40 / .16) 7px 14px)" }
/** So many rows before «show the rest»; the ticked ones are always in sight. */
const ROWS = 7

/** What was just written: enough to say it and to take it back. */
export interface Divided { line: BankLine; docs: BankCandidate[]; shares: Share[]; rest: { word: RestWord; sum: number } | null }
export type SplitDecision = Extract<BankDecision, { kind: "split" }>

const lateDays = (due: string | null | undefined) => (due ? Math.floor((Date.now() - Date.parse(`${due}T00:00:00.000Z`)) / 86_400_000) : 0)

export function SplitAsk({ line, canWrite, busy, problem, onSave, onBack }: {
  line: BankLine
  canWrite: boolean
  busy: boolean
  problem: string | null
  onSave: (decision: SplitDecision, divided: Divided) => void
  /** Opened by hand beside another question: the way back to it. */
  onBack: (() => void) | null
}) {
  const words = useBankWords()
  const { t, money, day } = words
  const plus = line.direction === "in"
  const guess = line.split ?? null
  // A line divided before asks only about the rest: the document of exactly that sum, when there is one.
  const single = !guess && line.written && line.suggestions[0]?.reasons.includes("amount") && line.suggestions[0].kind !== "order" && line.suggestions[0].kind !== "executedOrder" ? line.suggestions[0].candidate : null
  const [adding, setAdding] = useState(false)
  const { data: all } = useBankLineDocuments(line.id, !guess || adding)
  const [added, setAdded] = useState<BankCandidate[]>([])
  const [ticked, setTicked] = useState<string[] | null>(null)
  const [rest, setRest] = useState<RestWord | null>(null)
  const [must, setMust] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [whole, setWhole] = useState(false)
  const restRef = useRef<HTMLDivElement>(null)

  const offered = guess?.docs ?? (all ?? []).filter((doc) => doc.own)
  const docs = [...offered, ...added.filter((doc) => !offered.some((one) => docKey(one) === docKey(doc)))]
  const proposed = guess?.on ?? (single ? [docKey(single)] : [])
  const on = ticked ?? proposed
  const chosen = docs.filter((doc) => on.includes(docKey(doc)))
  const { shares, rest: left } = divide(line.amount, chosen)
  const shareOf = new Map(shares.map((share) => [share.key, share]))
  const changed = ticked !== null && [...ticked].sort().join() !== [...proposed].sort().join()
  const count = chosen.length
  const asksRest = left > 0 && (count > 0 || !!line.written)

  const tick = (doc: BankCandidate) => {
    const key = docKey(doc)
    setNote(null)
    setMust(false)
    if (on.includes(key)) { setTicked(on.filter((one) => one !== key)); return }
    if (left <= 0) { setNote(t("split.spent")); return }
    // A payment written by hand is this money whole, or not this money.
    if (isRecorded(doc) && doc.amount > left) { setNote(t("split.notWhole")); return }
    take([...on, key], [...chosen, doc])
  }
  /** One due earlier takes the money first: whichever is left without any is not paid by this transfer. */
  const take = (keys: string[], list: BankCandidate[]) => {
    const empty = divide(line.amount, list).shares.filter((share) => share.amount <= 0).map((share) => share.key)
    setTicked(keys.filter((one) => !empty.includes(one)))
    if (empty.length > 0) setNote(t("split.dropped", { numbers: list.filter((one) => empty.includes(docKey(one))).map((one) => one.number ?? one.about ?? "").join(", ") }))
  }
  const add = (doc: BankCandidate) => {
    setAdding(false)
    setAdded([...added, doc])
    if (left > 0 && !(isRecorded(doc) && doc.amount > left)) { setNote(null); take([...on, docKey(doc)], [...chosen, doc]) } else setNote(t("split.spent"))
  }
  const save = () => {
    if (asksRest && !rest) { setMust(true); restRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); return }
    onSave(
      { kind: "split", parts: chosen.map((doc) => ({ kind: doc.kind as PartKind, id: doc.id, amount: shareOf.get(docKey(doc))!.amount })), rest: asksRest ? rest : null },
      { line, docs: chosen, shares, rest: asksRest ? { word: rest!, sum: left } : null },
    )
  }

  const title = count === 0 ? (line.written ? t("split.titleRest", { sum: money(line.amount, line.currency) }) : t(plus ? "split.titleIn" : "split.titleOut")) : count === 1 ? t("split.titleOne") : t("split.title", { count })
  const shown = whole || docs.length <= ROWS + 1 ? docs : docs.filter((doc, index) => index < ROWS || on.includes(docKey(doc)))

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3.5" data-testid="split-ask">
      <h2 className="text-balance text-[22px] font-bold leading-tight tracking-tight" data-testid="split-title">{title}</h2>
      {!!line.written && <p className="text-[14.5px]" data-testid="split-written">{t("split.written", { sum: money(line.written, line.currency), left: money(line.amount, line.currency) })}</p>}
      <p className="max-w-[64ch] text-muted-foreground" data-testid="split-why">{t(guess && !changed ? `split.why.${guess.why}` : "split.why.hand")}</p>

      <div className="grid gap-2.5 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3.5 dark:border-orange-500/40 dark:bg-orange-500/15" aria-live="polite" data-testid="split-bar">
        <div className="flex h-[30px] gap-[3px] overflow-hidden rounded-[11px]" role="img" aria-label={t("split.bar")}>
          {/* What was written before is a part of the same money. */}
          {!!line.written && <span className="min-w-1 rounded-md bg-stone-400 dark:bg-stone-500" style={{ flex: `${line.written} 1 0` }} />}
          {shares.filter((share) => share.amount > 0).map((share, index) => (
            <span key={share.key} className="grid min-w-1 place-items-center overflow-hidden whitespace-nowrap rounded-md @container text-[13px] font-bold text-white transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none" style={{ flex: `${share.amount} 1 0`, background: share.left > 0 ? IN_PART : WHOLE[index % WHOLE.length] }}>
              <span className="hidden max-w-full truncate px-2 @[104px]:block">{docs.find((doc) => docKey(doc) === share.key)?.number}</span>
            </span>
          ))}
          {left > 0 && <span className="grid min-w-1 place-items-center overflow-hidden whitespace-nowrap rounded-md @container text-[13px] font-bold text-orange-950 transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none dark:text-orange-100" style={{ ...REST_LOOK, flex: `${left} 1 0` }}><span className="hidden px-2 @[84px]:block">{money(left, line.currency)}</span></span>}
        </div>
        <p className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 text-[15px] font-medium">
          <span>{t(plus ? "split.came" : "split.went")}: <b className="whitespace-nowrap font-bold tabular-nums">{money(cents(line.amount + (line.written ?? 0)), line.currency)}</b></span>
          {left > 0 ? <span data-testid="split-left">{t("split.unshared")}: <b className={cn("whitespace-nowrap font-bold tabular-nums", MONEY_TONE.wait)}>{money(left, line.currency)}</b></span> : <b className={MONEY_TONE.good} data-testid="split-all">{t("split.all")}</b>}
        </p>
      </div>

      <ul className="grid grid-cols-[minmax(0,1fr)] gap-[7px]" aria-label={t("split.open")}>
        {shown.map((doc) => {
          const key = docKey(doc)
          const share = shareOf.get(key)
          const days = lateDays(doc.due)
          return (
            <li key={key}>
              <label data-testid="split-doc" data-key={key} className={cn("grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-px rounded-2xl border px-3.5 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", share ? "border-orange-200 bg-orange-50/50 dark:border-orange-500/40 dark:bg-orange-500/10" : "hover:border-foreground/30 hover:bg-muted/40")}>
                {/* The kit's checkbox stands in a box of its own: the place in the grid is given to a box around it. */}
                <span className="row-span-3 grid place-items-center @[620px]:row-span-2 [&>span]:h-6 [&>span]:w-6"><Checkbox checked={!!share} disabled={!canWrite || busy} onCheckedChange={() => tick(doc)} aria-label={`${words.candidate(doc)}, ${money(doc.amount, doc.currency)}`} className="h-6 w-6 rounded-lg" /></span>
                <b className="text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere]">{doc.number ?? ""}{doc.about ? `${doc.number ? ", " : ""}${doc.about}` : ""}{doc.own === false && doc.party ? ` (${doc.party})` : ""}</b>
                <b className="whitespace-nowrap text-right text-base font-bold tabular-nums tracking-tight">{money(doc.amount, doc.currency)}</b>
                <small className={cn("col-span-2 text-[13.5px] leading-snug @[620px]:col-span-1", !isRecorded(doc) && days > 0 ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground")}>
                  {isRecorded(doc) ? t("split.recorded", { day: day(doc.day) }) : !doc.due ? t("split.noDue") : days > 0 ? t("split.late", { days }) : t("split.due", { day: day(doc.due) })}
                </small>
                {share && <small className={cn("col-start-2 col-end-4 text-[13.5px] font-semibold leading-snug @[620px]:col-start-3 @[620px]:text-right", share.left > 0 ? MONEY_TONE.wait : MONEY_TONE.good)} data-testid="split-share">{share.left > 0 ? t("split.part", { sum: money(share.amount, line.currency), left: money(share.left, line.currency) }) : t("split.whole")}</small>}
              </label>
            </li>
          )
        })}
      </ul>
      {shown.length < docs.length && <button type="button" className={LINK} data-testid="split-more" onClick={() => setWhole(true)}>{t("split.more", { count: docs.length - shown.length })}</button>}
      {note && <p role="status" data-testid="split-note" className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-[14.5px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">{note}</p>}

      {canWrite && (adding || (!guess && docs.length === 0)
        ? <AddDocument docs={(all ?? []).filter((doc) => !docs.some((one) => docKey(one) === docKey(doc)))} loading={!all} onAdd={add} />
        : <button type="button" className={LINK} data-testid="split-add" onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden />{t(plus ? "split.addIn" : "split.addOut")}</button>)}

      {canWrite && asksRest && (
        <div ref={restRef} data-testid="split-rest" className={cn("grid gap-3 rounded-2xl bg-amber-50 px-4 py-3.5 transition-shadow dark:bg-amber-500/15", must && !rest && "ring-2 ring-amber-700 dark:ring-amber-400")}>
          <b className="text-[17px] font-semibold">{t("split.restTitle", { sum: money(left, line.currency) })}</b>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("split.restTitle", { sum: money(left, line.currency) })}>
            {restWords(line.direction).map((word) => (
              <button key={word} type="button" data-crm-color-role="toggle" data-testid={`split-rest-${word}`} aria-pressed={rest === word} disabled={busy} onClick={() => { setRest(word); setMust(false) }} className={cn("min-h-11 rounded-xl border bg-card px-3.5 py-1.5 text-left text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", rest === word ? "border-orange-700 bg-orange-50 text-orange-900 dark:border-orange-400 dark:bg-orange-500/20 dark:text-orange-200" : "hover:border-foreground/40")}>{t(plus ? `split.restIn.${word as "advance"}` : `split.restOut.${word as "advance"}`)}</button>
            ))}
          </div>
          {must && !rest && <p role="alert" className="text-[14.5px] font-medium">{t("split.restFirst")}</p>}
        </div>
      )}

      {problem && <p role="alert" data-testid="question-problem" className="rounded-xl bg-red-50 px-3.5 py-2 text-[14.5px] font-medium text-red-900 dark:bg-red-950/40 dark:text-red-200">{problem}</p>}
      {canWrite && (count > 0 || asksRest
        ? <Button data-crm-accent="" className="h-12 justify-self-start !rounded-xl px-6 text-base max-[480px]:w-full" disabled={busy} data-testid="split-save" onClick={save}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{count === 0 ? t("split.saveRest") : count === 1 ? t("split.saveOne") : t("split.save", { count })}</Button>
        : <p className="text-muted-foreground">{t("split.tick")}</p>)}
      {onBack && <button type="button" className={LINK} data-testid="split-back" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden />{t("goBack")}</button>}
    </div>
  )
}

/** The documents of everybody else: a person can own two companies and pay for both at once. */
function AddDocument({ docs, loading, onAdd }: { docs: BankCandidate[]; loading: boolean; onAdd: (doc: BankCandidate) => void }) {
  const words = useBankWords()
  const { t, money } = words
  const [search, setSearch] = useState("")
  const wanted = foldText(search).split(/\s+/).filter(Boolean)
  const shown = docs.filter((doc) => { const text = foldText(`${doc.number ?? ""} ${doc.party ?? ""} ${doc.about ?? ""} ${doc.amount.toFixed(2)} ${doc.amount.toFixed(2).replace(".", ",")}`); return wanted.every((word) => text.includes(word)) })
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5" data-testid="split-adding">
      <span className="text-sm font-medium text-muted-foreground">{t("split.addWhich")}</span>
      {docs.length > 5 && <label className={cn(fieldClass(), "flex items-center gap-2 py-0 @[760px]:max-w-[340px]")}><Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("split.find")} aria-label={t("split.find")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" /></label>}
      {loading ? <div role="status" aria-label={t("loading")} className="h-12 animate-pulse rounded-xl bg-muted" /> : shown.length === 0 && <p className="text-muted-foreground">{t("split.none")}</p>}
      <ul className="grid gap-1.5">
        {shown.slice(0, 8).map((doc) => (
          <li key={docKey(doc)}><button type="button" data-testid="split-add-one" onClick={() => onAdd(doc)} className="flex min-h-11 w-full items-center justify-between gap-3.5 rounded-xl border bg-card px-3.5 py-2 text-left font-medium transition-colors hover:border-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0 [overflow-wrap:anywhere]">{doc.party ? `${doc.party}, ` : ""}{doc.number ?? doc.about}</span><b className="whitespace-nowrap tabular-nums">{money(doc.amount, doc.currency)}</b></button></li>
        ))}
      </ul>
    </div>
  )
}

/** What has been written, document by document, with one way back for all of it. */
export function SplitDone({ divided, more, busy, onNext, onUndo }: { divided: Divided; more: boolean; busy: boolean; onNext: () => void; onUndo: () => void }) {
  const words = useBankWords()
  const { t, money, day } = words
  const { line, docs, shares, rest } = divided
  const plus = line.direction === "in"
  const row = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-t py-2.5 first:border-t-0"
  return (
    <div className="mx-1.5 grid grid-cols-[minmax(0,1fr)] justify-items-start gap-4" data-testid="split-done">
      <h2 className="flex items-center gap-3 text-[22px] font-bold leading-tight tracking-tight"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"><Check className="h-5 w-5" aria-hidden /></span>{docs.length > 0 ? t("split.done", { count: docs.length }) : t("split.doneRest")}</h2>
      <ul className="w-full max-w-[720px]">
        {shares.map((share) => {
          const doc = docs.find((one) => docKey(one) === share.key)!
          return (
            <li key={share.key} className={row}>
              <b className="font-semibold [overflow-wrap:anywhere]">{doc.number ?? ""}{doc.about ? `${doc.number ? ", " : ""}${doc.about}` : ""}</b><b className="whitespace-nowrap text-right font-bold tabular-nums">{money(share.amount, line.currency)}</b>
              <small className="text-[13.5px] text-muted-foreground">{t("split.payDay", { day: day(isRecorded(doc) ? doc.day : line.bookedAt) })}</small>
              <small className={cn("text-right text-[13.5px] font-semibold", share.left > 0 ? MONEY_TONE.wait : MONEY_TONE.good)}>{share.left > 0 ? t("split.still", { left: money(share.left, line.currency) }) : t("split.paid")}</small>
            </li>
          )
        })}
        {rest && (
          <li className={row}>
            <b className="font-semibold">{t(`cat.${rest.word}`)}</b><b className="whitespace-nowrap text-right font-bold tabular-nums">{money(rest.sum, line.currency)}</b>
            {rest.word === "advance" && <small className="text-[13.5px] text-muted-foreground">{t(plus ? "split.advanceIn" : "split.advanceOut")}</small>}
          </li>
        )}
      </ul>
      <div className="flex flex-wrap gap-2.5">
        <Button className="h-11 !rounded-xl text-[15px]" data-testid="split-next" onClick={onNext}>{t(more ? "split.nextQuestion" : "split.finish")}{more && <ArrowRight aria-hidden />}</Button>
        <Button variant="outline" className="h-11 !rounded-xl text-[15px]" disabled={busy} data-testid="split-undo" onClick={onUndo}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}{t("split.undoAll")}</Button>
      </div>
    </div>
  )
}
