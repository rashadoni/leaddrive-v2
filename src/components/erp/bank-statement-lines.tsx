"use client"

/** The lines of a bank's statement (ERP card 034a): ready ones with one button for all, a question at a time for the others, and whether the bank and the books meet. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, Plus, Search } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { figure, GO, manat, OPERATION_DRAWING, useGlance, useOperationName } from "@/components/erp/payment-parts"
import { paymentPage } from "@/components/erp/payment-state"
import { erpRequest } from "@/components/erp/request"
import type { StatementWork, WorkLine } from "@/components/erp/statement-state"
import { Badge, Block, Picture, Pill, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { shortAccount } from "@/lib/erp/bank-accounts"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { OPERATION_FORMS, VAT_KINDS } from "@/lib/erp/payments"
import type { OwedParty } from "@/lib/erp/payments-store"
import { nameQuoted } from "@/lib/name-in-quotes"
import { cn } from "@/lib/utils"

const kindOf = (line: Pick<WorkLine, "direction">): "bank_in" | "bank_out" => (line.direction === "in" ? "bank_in" : "bank_out")
const dated = (day: string) => documentDateText(`${day}T00:00:00`).slice(0, 10)
const ROW = "flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl border-2 p-3"

function Sum({ line, small = false }: { line: Pick<WorkLine, "amount" | "direction">; small?: boolean }) {
  const into = line.direction === "in"
  return <b className={cn("whitespace-nowrap font-extrabold tabular-nums", !small && "text-lg", into && "text-emerald-700 dark:text-emerald-300")}>{into ? "+" : "−"}{manat(line.amount)}</b>
}

/** Whose money it is and what it does, in words. */
function useLineWords(work: StatementWork) {
  const t = useTranslations("erpWork.statement")
  const operationName = useOperationName()
  const glance = useGlance(work.data?.now.slice(0, 10))
  const place = (id: string | null) => { const one = work.data?.accounts.find((row) => row.id === id); return one ? `${one.bankName}, ${shortAccount(one.accountNumber)}` : "" }
  const who = (line: WorkLine) => line.offered?.counterpartyName || (line.offered ? operationName(kindOf(line), line.offered.operation) : "")
  const what = (line: WorkLine): string => {
    const offer = line.offered
    if (!offer) return ""
    if (!OPERATION_FORMS[offer.operation].settles) return offer.otherBankAccountId ? t(line.direction === "in" ? "what.fromOwn" : "what.toOwn", { place: place(offer.otherBankAccountId) }) : operationName(kindOf(line), offer.operation)
    const paid = line.lines.filter((one) => one.repay === "document"), rest = line.lines.filter((one) => one.repay === "none").reduce((all, one) => all + toUnits(one.amount, SCALE.money), 0n)
    const more = rest > 0n ? ` ${t("what.rest", { sum: manat(fromUnits(rest, SCALE.money)) })}` : ""
    if (!paid.length) return offer.invoices.length ? t("what.oldest") : t("what.advance")
    if (paid.length > 1) return `${t("what.several", { count: paid.length })}${more}`
    const invoice = offer.invoices.find((one) => one.documentId === paid[0].settlementDocumentId)
    if (!invoice) return ""
    const left = toUnits(invoice.left, SCALE.money) - toUnits(paid[0].amount, SCALE.money)
    return `${left > 0n ? t("what.part", { document: glance(invoice.document), left: manat(fromUnits(left, SCALE.money)) }) : t("what.whole", { document: glance(invoice.document) })}${more}`
  }
  return { who, what, glance }
}

/** «Кто заплатил?»: the ones who owe first, or anyone found by a word. */
function Who({ line, work }: { line: WorkLine; work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; parties: OwedParty[] } | null>(null)
  const query = new URLSearchParams({ side: line.direction === "in" ? "customer" : "supplier", ...(search.trim() ? { search: search.trim() } : {}) }).toString()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => { erpRequest<{ parties: OwedParty[] }>(`/payments/parties?${query}`).then((read) => { if (live) setFound({ of: query, parties: read.parties }) }).catch(() => { if (live) setFound({ of: query, parties: [] }) }) }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [query, search])
  const parties = found?.of === query ? found.parties.slice(0, search.trim() ? 6 : 3) : null
  // What is typed, or the one the bank names: a card may be opened for it when the list has nobody of that name.
  const fresh = search.trim() || line.party
  const isNew = work.data?.mayAdd && fresh.length > 1 && parties !== null && !parties.some((one) => one.name.toLowerCase() === fresh.toLowerCase())
  return (
    <div className="grid gap-2">
      <span className="relative block"><Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("findParty")} aria-label={t("findParty")} className="min-h-11 bg-card pl-10" autoComplete="off" data-testid={`who-search-${line.id}`} /></span>
      {parties?.map((one) => (
        <button key={one.id} type="button" disabled={work.busy} onClick={() => void work.name(line.id, one.id)} data-testid={`who-${line.id}-${one.id}`} className="flex min-h-11 items-center gap-3 rounded-xl border bg-card px-3 py-2 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Badge name={one.name} round size="sm" /><span className="min-w-0 flex-1 break-words font-semibold leading-snug">{one.name}</span>{/[1-9]/.test(one.debt) && <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(one.debt)}</span>}
        </button>
      ))}
      {parties?.length === 0 && <p className="text-sm text-muted-foreground" data-testid={`who-nothing-${line.id}`}>{t("nobody")}</p>}
      {isNew && (
        <button type="button" disabled={work.busy} onClick={() => void work.add(line.id, fresh)} data-testid={`who-new-${line.id}`} className="flex min-h-11 items-center gap-3 rounded-xl border border-dashed bg-card px-3 py-2 text-left font-semibold leading-snug text-orange-800 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">
          <Plus className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-words">{t("newParty", { name: fresh, quoted: nameQuoted(fresh) })}</span>
        </button>
      )}
    </div>
  )
}
/** «За какую накладную?» */
function Which({ line, work, all = false }: { line: WorkLine; work: StatementWork; /** Not only the ones with this sum. */ all?: boolean }) {
  const t = useTranslations("erpWork.statement")
  const { glance } = useLineWords(work)
  const invoices = (line.offered?.invoices ?? []).filter((one) => all || toUnits(one.left, SCALE.money) === toUnits(line.amount, SCALE.money)).slice(0, 8)
  const picked = line.answer.documentIds ?? (all ? line.offered?.documentIds ?? [] : [])
  return (
    <div className="grid gap-2">
      {invoices.map((one) => (
        <button key={one.documentId} type="button" aria-pressed={picked.includes(one.documentId)} onClick={() => work.answer(line.id, { documentIds: [one.documentId] })} data-testid={`which-${line.id}-${one.documentId}`}
          className={cn("flex min-h-11 items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-2 text-left font-semibold transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", picked.includes(one.documentId) && "border-primary bg-primary/10")}>
          <span className="min-w-0 leading-snug">{glance(one.document)}</span><span className="whitespace-nowrap tabular-nums">{manat(one.left)}</span>
        </button>
      ))}
      <Pill on={line.answer.documentIds?.length === 0} onPress={() => work.answer(line.id, { documentIds: [] })} testId={`which-${line.id}-oldest`}>{t("fromOldest")}</Pill>
    </div>
  )
}
const Contracts = ({ line, work }: { line: WorkLine; work: StatementWork }) => (
  <div className="flex flex-wrap gap-2">{line.offered?.contracts.map((one) => <Pill key={one.id} on={line.answer.contractId === one.id} onPress={() => work.answer(line.id, { contractId: one.id })} testId={`contract-${line.id}-${one.id}`}>{one.name}</Pill>)}</div>
)
const Said = ({ line }: { line: WorkLine }) => { const t = useTranslations("erpWork.statement"); return <p className="break-words text-sm leading-snug text-muted-foreground">{t("bankSays", { text: line.said || "—" })}</p> }
/** The payment opened whole, with what the bank wrote in it: another operation, a divided sum, a tax. */
const Whole = ({ line, children }: { line: WorkLine; children: ReactNode }) => (
  <Link href={`${paymentPage(kindOf(line))}?line=${encodeURIComponent(line.id)}`} className="inline-flex min-h-10 items-center rounded-full border bg-card px-4 text-sm font-semibold text-muted-foreground transition-colors hover:border-foreground/30" data-testid={`whole-${line.id}`}>{children}</Link>
)

export function StatementSteps({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const data = work.data!
  const shelves = [
    { key: "ready", count: work.ready.length, picture: "in" }, { key: "questions", count: work.questions.length + work.later.length + work.same.length, picture: "other" }, { key: "done", count: work.done.length, picture: "bank" },
  ] as const
  const nothing = !work.ready.length && !work.questions.length && !work.later.length && !work.same.length
  return (
    <>
      <div className="grid grid-cols-1 gap-3 @[46rem]:grid-cols-3" data-testid="statement-shelves">
        {shelves.map((one, index) => (
          <div key={one.key} data-testid={`shelf-${one.key}`} className={cn("flex items-center gap-3.5 rounded-2xl border-2 bg-card p-3.5 shadow-xs", one.count && index < 2 && shelves.findIndex((row) => row.count) === index ? "border-primary" : "border-transparent")}>
            <Picture name={one.picture} from="accounting" /><div className="min-w-0 flex-1"><b className="block leading-snug">{t(`shelves.${one.key}.name`)}</b><span className="text-sm leading-snug text-muted-foreground">{t(`shelves.${one.key}.text`)}</span></div><b className="text-3xl font-extrabold tabular-nums">{one.count}</b>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 items-start gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="grid min-w-0 grid-cols-1 gap-4">
          {work.written > 0 && <p className="rounded-2xl bg-emerald-600/12 px-4 py-3 font-semibold text-emerald-900 dark:text-emerald-200" role="status" data-testid="statement-written">{t("written", { count: work.written })}</p>}
          {work.ready.length > 0 && <Ready work={work} />}
          {work.same.length > 0 && <Same work={work} />}
          {work.questions.length > 0 && <Questions work={work} />}
          {work.later.length > 0 && <Block title={t("later")} testId="statement-later"><ul className="grid gap-2">{work.later.map((line) => <li key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-muted/60 px-3.5 py-2.5"><span className="min-w-0 flex-1 basis-48 truncate">{line.said}</span><Sum line={line} small /><Button variant="ghost" className={cn("min-h-9", GO)} onClick={() => work.answer(line.id, { later: false })}>{t("answerNow")}</Button></li>)}</ul></Block>}
          {nothing && <Block testId="statement-all-done"><div className="flex items-center gap-4"><Picture name="bank" from="accounting" size="lg" /><div><h2 className="text-xl font-bold leading-tight">{t("allDone")}</h2><p className="text-muted-foreground">{t("allDoneText")}</p></div></div></Block>}
          {data.more > 0 && <p className="text-sm text-muted-foreground" data-testid="statement-more-lines">{t("moreLines", { count: data.more })}</p>}
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4"><Meets work={work} />{work.done.length > 0 && <Done work={work} />}</div>
      </div>
    </>
  )
}

/** «Есть ли НДС?» for all of them at once: the program does not fill it in, a person says it (rule D-27). */
function VatOfAll({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const words = useTranslations("erpWork.payment")
  if (!work.ready.some((line) => line.needsVat)) return null
  const buyers = work.data!.split && work.chosen.some((line) => line.offered?.operation === "customer_payment")
  return (
    <div className={cn("mb-4 rounded-2xl bg-primary/10 p-3.5", work.missing && "ring-2 ring-destructive")} data-testid="statement-vat">
      <b className="mb-2.5 block">{t("vatOfAll")}</b>
      <div className="flex flex-wrap gap-2">
        {VAT_KINDS.map((one) => <Pill key={one} on={work.vatForAll === one} onPress={() => work.setVatForAll(one)} testId={`all-${one}`}>{t(`vatAll.${one}`)}</Pill>)}
        <Pill on={work.vatForAll === "each"} onPress={() => work.setVatForAll("each")} testId="all-each">{t("vatAll.each")}</Pill>
      </div>
      {work.missing && <div className="mt-2.5"><FieldProblem text={t(work.vatForAll === "each" ? "vatMissingEach" : "vatMissing")} testId="statement-vat-missing" /></div>}
      {buyers && (
        <button type="button" role="switch" aria-checked={work.vatDue} onClick={() => work.setVatDue(!work.vatDue)} data-testid="statement-vat-due" className="mt-3 flex w-full items-center gap-3 rounded-xl bg-card px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1"><b className="block leading-snug">{t("vatDue")}</b><span className="block text-sm leading-snug text-muted-foreground">{words(work.vatDue ? "vatDueOn" : "vatDueOff")}</span></span>
          <span className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", work.vatDue ? "bg-primary" : "bg-muted-foreground/30")} aria-hidden><span className={cn("absolute top-1 size-5 rounded-full bg-white transition-[left]", work.vatDue ? "left-6" : "left-1")} /></span>
        </button>
      )}
    </div>
  )
}

function Ready({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const words = useTranslations("erpWork.payment")
  const { who, what } = useLineWords(work)
  const { day } = useDays(work.data!.now.slice(0, 10), true)
  const [open, setOpen] = useState("")
  const single = new Set(work.lines.map((line) => line.day)).size <= 1
  return (
    <Block testId="statement-ready">
      <VatOfAll work={work} />
      <ul className="grid grid-cols-1 gap-2.5">{work.ready.map((line) => {
        const on = !line.answer.off, drawing = OPERATION_DRAWING[line.offered!.operation]
        return (
          <li key={line.id} className={cn(ROW, on ? "border-primary/60 bg-primary/5" : "border-transparent bg-muted/60", line.refused && "border-destructive/60")} data-testid={`line-${line.id}`}>
            <button type="button" role="checkbox" aria-checked={on} aria-label={who(line)} onClick={() => work.answer(line.id, { off: on })} data-testid={`take-${line.id}`} className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className={cn("grid size-7 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-white" : "border-border bg-card")}>{on && <Check className="size-4" aria-hidden />}</span></button>
            {line.offered!.counterpartyId && line.needsVat ? <Badge name={who(line)} round size="sm" /> : <Picture name={drawing[1]} from={drawing[0]} size="sm" />}
            <div className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{who(line)}</b><span className="block break-words leading-snug" data-testid={`what-${line.id}`}>{what(line)}</span><Said line={line} /></div>
            <div className="ml-auto text-right"><Sum line={line} /><span className="block text-sm text-muted-foreground" data-testid={`vat-of-${line.id}`}>{[single ? "" : day(line.day), line.needsVat ? (line.vatKind ? words(`vatKinds.${line.vatKind}`) : "") : t("noVat")].filter(Boolean).join(" · ")}</span>
              <button type="button" className={cn("mt-0.5 min-h-8 text-sm font-semibold hover:underline", GO)} aria-expanded={open === line.id} onClick={() => setOpen(open === line.id ? "" : line.id)} data-testid={`change-${line.id}`}>{t(open === line.id ? "close" : "change")}</button></div>
            <div className="flex w-full flex-wrap items-center gap-2 empty:hidden">
              {work.vatForAll === "each" && line.needsVat && VAT_KINDS.map((one) => <Pill key={one} on={line.vatKind === one} onPress={() => work.answer(line.id, { vatKind: one })} testId={`vat-${line.id}-${one}`}>{words(`vatKinds.${one}`)}</Pill>)}
            </div>
            {open === line.id && (
              <div className="grid w-full gap-4 border-t pt-3 @[46rem]:grid-cols-2" data-testid={`changes-${line.id}`}>
                {line.needsVat && line.offered!.invoices.length > 0 && <div><b className="mb-2 block">{t("which")}</b><Which line={line} work={work} all /></div>}
                {line.offered!.counterpartyId && <div><b className="mb-2 block">{t(line.direction === "in" ? "whoPaid" : "whomPaid")}</b><Who line={line} work={work} /></div>}
                <div className="@[46rem]:col-span-2"><Whole line={line}>{t("openWhole")}</Whole></div>
              </div>
            )}
            {line.refused && <div className="w-full"><FieldProblem text={line.refused} testId={`refused-${line.id}`} /></div>}
          </li>
        )
      })}</ul>
      <WriteButton work={work} />
    </Block>
  )
}
function WriteButton({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  if (!work.data!.mayWrite) return <p className="mt-4 text-sm text-muted-foreground" data-testid="statement-read-only">{t("readOnly")}</p>
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button className="min-h-11 rounded-full px-7 max-sm:w-full" disabled={work.busy || !work.chosen.length} onClick={() => void work.write()} data-testid="statement-write">{work.busy && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}{t("write", { count: work.chosen.length })}</Button>
      <span className="text-sm text-muted-foreground">{t("nothingYet")}</span>
    </div>
  )
}

function Questions({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  return (
    <Block title={t("questions", { count: work.questions.length })} testId="statement-questions">
      <div className="grid grid-cols-1 gap-3 @[46rem]:grid-cols-2">{work.questions.map((line) => (
        <div key={line.id} className="grid content-between gap-3 rounded-2xl bg-muted/60 p-4 only:@[46rem]:col-span-2" data-testid={`question-${line.id}`} data-ask={line.ask}>
          <div>
            <div className="mb-1 flex items-start justify-between gap-3"><b className="text-lg leading-snug">{t(line.ask === "who" ? (line.offered?.operation === "bank_fee" ? "whoseFee" : line.direction === "in" ? "whoPaid" : "whomPaid") : line.ask === "which" ? "which" : "contract")}</b><Sum line={line} /></div>
            {line.ask !== "who" && <p className="font-semibold leading-snug">{line.offered?.counterpartyName}</p>}<Said line={line} />
          </div>
          <div className="grid gap-2.5">
            {line.ask === "who" ? <Who line={line} work={work} /> : line.ask === "which" ? <Which line={line} work={work} /> : <Contracts line={line} work={work} />}
            <div className="flex flex-wrap gap-2"><Whole line={line}>{t(line.ask === "who" ? "notPayment" : "openWhole")}</Whole><Pill on={false} onPress={() => work.answer(line.id, { later: true })} testId={`later-${line.id}`}>{t("putAside")}</Pill></div>
          </div>
        </div>
      ))}</div>
    </Block>
  )
}

/** A payment typed by hand that is this very line: tied, it is not written a second time (rule D-37b). */
function Same({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const { day } = useDays(work.data!.now.slice(0, 10), true)
  return (
    <Block title={t("sameTitle", { count: work.same.length })} testId="statement-same">
      <ul className="grid gap-2.5">{work.same.map((line) => (
        <li key={line.id} className={cn(ROW, "border-transparent bg-muted/60")} data-testid={`same-${line.id}`}>
          <div className="min-w-0 flex-1 basis-56"><Link href={`${paymentPage(line.payment!.kind, line.payment!.id)}`} className={cn("font-bold hover:underline", GO)}>{t("sameAs", { number: line.payment!.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(line.payment!.date) })}</Link>{line.payment!.counterpartyName && <span className="block leading-snug">{line.payment!.counterpartyName}</span>}<Said line={line} /></div>
          <Sum line={line} />
          <div className="flex w-full flex-wrap gap-2"><Button className="min-h-10 rounded-full px-5" disabled={work.busy || !work.data!.mayWrite} onClick={() => void work.tie(line.id, line.payment!.id)} data-testid={`tie-${line.id}`}>{t("tie")}</Button><Pill on={false} onPress={() => work.answer(line.id, { other: true })} testId={`other-${line.id}`}>{t("notSame")}</Pill></div>
        </li>
      ))}</ul>
    </Block>
  )
}

/** «Сходится с банком?»: the bank's own figures and what the books will have (rule D-37g). It names a difference and holds nothing. */
function Meets({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const { day } = useDays(work.data!.now.slice(0, 10), true)
  const { statement } = work.data!
  const check = statement?.check
  if (!statement) return null
  const period = statement.from === statement.to ? day(statement.to) : `${dated(statement.from)} – ${dated(statement.to)}`
  if (!check) return <Block title={t("meets")} testId="statement-meets"><p className="text-muted-foreground">{t("noFigures")}</p></Block>
  const differs = toUnits(check.differs, SCALE.money) !== 0n
  return (
    <Block title={t("meets")} testId="statement-meets">
      <p className="-mt-2 mb-3 text-sm text-muted-foreground">{period}</p>
      <dl className="grid gap-2.5">
        {([["opening", figure(check.opening)], ["came", `+${figure(check.came)}`], ["went", `−${figure(check.went)}`]] as const).map(([key, sum]) => <div key={key} className="flex justify-between gap-3"><dt className="text-muted-foreground">{t(`figures.${key}`)}</dt><dd className="whitespace-nowrap font-semibold tabular-nums">{sum}</dd></div>)}
        <div className="flex justify-between gap-3 border-t pt-2.5"><dt className="font-bold">{t("figures.closing")}</dt><dd className="whitespace-nowrap font-extrabold tabular-nums">{figure(check.closing)}</dd></div>
      </dl>
      {differs ? <p className="mt-3.5 rounded-xl bg-primary/10 p-3 leading-snug" data-testid="statement-differs">{t("differs", { books: manat(fromUnits(toUnits(check.books, SCALE.money) + toUnits(check.waiting, SCALE.money), SCALE.money)), sum: manat(check.differs.replace("-", "")) })}</p> : (
        <div className="mt-3.5 flex items-start gap-2.5 rounded-xl bg-emerald-600/12 p-3 text-emerald-900 dark:text-emerald-200" data-testid="statement-agrees"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-3.5" aria-hidden /></span><span className="leading-snug">{t(toUnits(check.waiting, SCALE.money) === 0n && !work.ready.length && !work.questions.length ? "agrees" : "willAgree")}</span></div>
      )}
    </Block>
  )
}

function Done({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const [all, setAll] = useState(false)
  const shown = all ? work.done : work.done.slice(0, 5)
  return (
    <Block title={t("done")} testId="statement-done">
      <ul className="grid gap-2.5">{shown.map((line) => (
        <li key={line.id} className="flex items-center justify-between gap-3"><div className="min-w-0"><Link href={paymentPage(line.payment!.kind, line.payment!.id)} className={cn("block break-words font-semibold leading-snug hover:underline", GO)}>{line.payment!.counterpartyName || t("payment", { number: line.payment!.number.replace(/^.*?-?0*(\d+)$/, "$1") })}</Link><span className="text-sm text-muted-foreground">{t("payment", { number: line.payment!.number.replace(/^.*?-?0*(\d+)$/, "$1") })}</span></div><Sum line={line} small /></li>
      ))}</ul>
      {work.done.length > shown.length && <Button variant="ghost" className={cn("mt-2 min-h-9 px-0", GO)} onClick={() => setAll(true)}>{t("showAll", { count: work.done.length })}</Button>}
    </Block>
  )
}

/** «Cədvəl»: the same lines as a table of the accountant, with the same button under it. */
export function StatementSheet({ work }: { work: StatementWork }) {
  const t = useTranslations("erpWork.statement")
  const words = useTranslations("erpWork.payment")
  const operationName = useOperationName()
  const { what } = useLineWords(work)
  const cell = "px-3 py-2.5 align-top"
  return (
    <>
      <Block>
        <VatOfAll work={work} />
        <div className="overflow-x-auto"><table className="w-full min-w-[72rem] text-sm" data-testid="statement-table">
          <thead><tr className="border-b text-left text-muted-foreground">{(["take", "date", "operation", "party", "amount", "pays", "vat", "purpose", "document"] as const).map((one) => <th key={one} className={cn("px-3 py-2 font-medium", one === "amount" && "text-right")}>{one === "take" ? <span className="sr-only">{t("sheet.take")}</span> : t(`sheet.${one}`)}</th>)}</tr></thead>
          <tbody>{work.lines.map((line) => {
            const waits = work.ready.includes(line), on = waits && !line.answer.off
            return (
              <tr key={line.id} className={cn("border-b last:border-0", line.refused && "bg-destructive/5")} data-testid={`row-${line.id}`}>
                <td className={cell}>{waits && <input type="checkbox" checked={on} aria-label={line.offered?.counterpartyName || line.said} onChange={() => work.answer(line.id, { off: on })} className="size-4 accent-orange-600" data-testid={`take-${line.id}`} />}</td>
                <td className={cn(cell, "whitespace-nowrap tabular-nums")}>{dated(line.day)}</td>
                <td className={cell}>{operationName(kindOf(line), line.payment?.operation ?? line.offered!.operation)}</td>
                <td className={cell}>{line.state === "offer" && line.ask === "who" ? <Who line={line} work={work} /> : line.payment?.counterpartyName || line.offered?.counterpartyName}</td>
                <td className={cn(cell, "whitespace-nowrap text-right font-semibold tabular-nums")}>{line.direction === "in" ? "" : "−"}{figure(line.amount)}</td>
                <td className={cell}>{line.state === "done" ? "" : line.ask === "which" ? <Which line={line} work={work} /> : line.ask === "contract" ? <Contracts line={line} work={work} /> : line.ask ? "" : what(line)}{line.refused && <FieldProblem text={line.refused} testId={`refused-${line.id}`} />}</td>
                <td className={cell}>{waits && line.needsVat ? <select value={line.vatKind ?? ""} aria-label={t("sheet.vat")} disabled={Boolean(work.vatForAll && work.vatForAll !== "each")} data-testid={`vat-${line.id}`} className="min-h-9 rounded-lg border bg-card px-2" onChange={(event) => { work.setVatForAll("each"); work.answer(line.id, { vatKind: (event.target.value || null) as WorkLine["vatKind"] }) }}><option value="">—</option>{VAT_KINDS.map((one) => <option key={one} value={one}>{words(`vatKinds.${one}`)}</option>)}</select> : null}</td>
                <td className={cn(cell, "min-w-52 max-w-80 break-words")}>{line.said}</td>
                <td className={cn(cell, "whitespace-nowrap")}>{line.payment ? <><Link href={paymentPage(line.payment.kind, line.payment.id)} className={cn("font-semibold hover:underline", GO)}>{line.payment.number}</Link>{line.state === "same" && !line.answer.other && <span className="ml-2 inline-flex gap-2"><Button size="sm" variant="outline" disabled={work.busy || !work.data!.mayWrite} onClick={() => void work.tie(line.id, line.payment!.id)} data-testid={`tie-${line.id}`}>{t("tie")}</Button></span>}</> : <Tag tone={line.ask ? "hot" : "plain"}>{t(line.ask ? "sheet.asks" : "sheet.waits")}</Tag>}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
        <WriteButton work={work} />
      </Block>
      <Meets work={work} />
    </>
  )
}
