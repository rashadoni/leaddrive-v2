"use client"

/** The dark band of an invoice: whose it is, how it stands, the one thing to do now, how much is left and how far it has come. */
import { useState, type ReactNode } from "react"
import { Bell, Check, Copy, FileText, Link2, Loader2, MessageCircle, Pencil, Phone, RotateCcw, Send, Upload } from "lucide-react"
import { formatDateTime } from "@/lib/format-date"
import Link from "next/link"
import { InvoiceForm, type InvoiceAct } from "../board/actions"
import { HERO, LIGHT, phoneText, QUIET, useInvoiceWords } from "../board/kit"
import { cn } from "@/lib/utils"
import type { Standing } from "@/lib/invoices/answers"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { ReplyForm, SaidFile, saidWords } from "./card-said"
import { cardStage, type CardAnswer, type CardInvoice, type CardState } from "./model"

const STAGES = ["draft", "sent", "opened", "paid"] as const

export function CardHero({ invoice, state, stands, answer, act, canWrite, inBooks, restorable, busy, onAct, onDone, onAskPaper, onCopyLink, onActDocument, onRestore, onDuplicate }: {
  invoice: CardInvoice; state: CardState; /** What the customer said on the page of the invoice. */ stands: Standing | null; /** What the customer wrote back to a reminder. */ answer: CardAnswer | null; act: InvoiceAct | null; canWrite: boolean
  /** The money of this invoice is taken in «Бухгалтерия»: nothing is recorded here. */
  inBooks: boolean
  restorable: boolean; busy: boolean
  onAct: (act: InvoiceAct | null) => void; onDone: () => void
  /** «Отдали сами»: the invoice becomes sent without a letter. */
  onAskPaper: () => void
  onCopyLink: () => void; onActDocument: () => void; onRestore: () => void; onDuplicate: () => void
}) {
  const words = useInvoiceWords()
  const { canWrite: mayLoad } = useFinanceAccess()
  const [replying, setReplying] = useState(false)
  const { t, money, day, locale } = words
  const { group, late } = state
  const last = invoice.reminders?.find((one) => one.status !== "failed")
  const lastPayment = invoice.payments[0]
  const said = stands ? saidWords(stands, words) : null
  const asksReply = stands?.answer.kind === "question" || (replying && stands?.answer.kind === "paid")
  const title = said ? said.title : group === "late" ? t("card.late", { days: late ?? 0 }) : group === "wait" ? (late === null ? t("card.noDay") : late >= 0 ? t("card.today") : t("card.left", { days: -late })) : t(`card.head.${invoice.status === "refunded" ? "refunded" : group}`)
  const sub = said ? said.sub : group === "late" ? `${t("card.lateSince", { day: day(invoice.dueDate?.slice(0, 10)) })} ${last ? t("card.lastReminder", { day: day(last.at) }) : t("card.neverReminded")}`
    : group === "wait" ? (invoice.viewedAt ? t("card.openedOn", { day: day(invoice.viewedAt) }) : t("card.notOpened"))
    : group === "paid" ? (lastPayment ? t("card.lastPayment", { day: day(lastPayment.paymentDate.slice(0, 10)) }) : "") : group === "off" ? t("card.offText") : t("card.draftText")
  const quote = (text: string, from: (string | null)[], at: string) => (
    <div className="mt-1 grid w-full gap-0.5 rounded-[4px_14px_14px_4px] border-l-4 border-[#6fd39d] bg-white/[0.08] px-4 py-2.5" data-testid="card-said"><span className="whitespace-pre-line text-base [overflow-wrap:anywhere]">{text}</span><small className="text-[13.5px] text-[#dcc9ba]">{[...from, formatDateTime(at, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(", ")}</small></div>
  )
  const press = (id: InvoiceAct, icon: ReactNode, main: boolean, label?: string) => <button key={id} type="button" className={cn(main ? LIGHT : QUIET, main && "max-[480px]:w-full", !main && "max-[480px]:flex-1")} data-testid={`card-${id}`} aria-expanded={act === id} onClick={() => onAct(id)}>{icon}{label ?? t(`act.${id}`)}</button>
  const link = <button key="link" type="button" className={cn(QUIET, "max-[480px]:flex-1")} data-testid="card-link" onClick={onCopyLink}><Link2 aria-hidden />{t("card.copyLink")}</button>
  const call = state.phone && !state.phone.includes("*") ? <a key="call" href={`tel:${state.phone.replace(/[^\d+]/g, "")}`} className={cn(QUIET, "max-[480px]:flex-1")}><Phone aria-hidden /><span className="max-[480px]:hidden">{phoneText(state.phone)}</span><span className="min-[481px]:hidden">{t("card.call")}</span></a> : null
  // The customer waits for a person: that comes before another reminder.
  const talk = answer?.conversationId && (group === "late" || group === "wait") ? <Link key="answer" href={`/inbox?conversation=${encodeURIComponent(answer.conversationId)}`} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-answer"><MessageCircle aria-hidden />{t("card.answer")}</Link> : null
  const pay = (main: boolean, label?: string) => (canWrite && !inBooks ? press("pay", <Check aria-hidden />, main, label) : null)
  const saidButtons: ReactNode[] | null = !stands ? null
    : stands.answer.kind === "question" || replying ? []
    : stands.answer.kind === "paid" ? [
      mayLoad && <Link key="statement" href="/finance/bank?job=bank-statement" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-statement"><Upload aria-hidden />{t("card.said.statement")}</Link>,
      pay(!mayLoad, t("card.said.came")),
      canWrite && <button key="none" type="button" className={cn(QUIET, "max-[480px]:flex-1")} data-testid="card-no-money" onClick={() => setReplying(true)}>{t("card.said.noMoney")}</button>,
    ]
    : stands.passed ? [canWrite ? press("remind", <Bell aria-hidden />, true) : link, pay(false), call]
    : [pay(true), canWrite ? press("remind", <Bell aria-hidden />, inBooks) : link]
  const buttons: ReactNode[] = saidButtons ? saidButtons : talk ? [talk, canWrite && !inBooks ? press("pay", <Check aria-hidden />, false) : null, canWrite ? press("remind", <Bell aria-hidden />, false) : link] : !canWrite ? (group === "late" || group === "wait" ? [link] : [])
    : group === "late" ? [press("remind", <Bell aria-hidden />, true), inBooks ? null : press("pay", <Check aria-hidden />, false), call]
    : group === "wait" ? [inBooks ? null : press("pay", <Check aria-hidden />, true), press("remind", <Bell aria-hidden />, inBooks), link]
    : group === "draft" ? [press("send", <Send aria-hidden />, true), <Link key="edit" href={`/invoices/${invoice.id}/edit`} className={QUIET}><Pencil aria-hidden />{t("card.change")}</Link>]
    : group === "paid" ? [<button key="act" type="button" className={LIGHT} data-testid="invoice-act" onClick={onActDocument}><FileText aria-hidden />{t("card.makeAct")}</button>, <button key="copy" type="button" className={QUIET} onClick={onDuplicate}><Copy aria-hidden />{t("card.duplicate")}</button>]
    : restorable ? [<button key="back" type="button" className={LIGHT} data-testid="invoice-restore" disabled={busy} onClick={onRestore}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}{t("card.restore")}</button>] : []
  const owed = group === "late" || group === "wait"
  const reached = cardStage(invoice, group)
  const days = [invoice.issueDate.slice(0, 10), invoice.sentAt, invoice.viewedAt, group === "paid" ? lastPayment?.paymentDate.slice(0, 10) ?? invoice.paidAt : null]
  return (
    <section className={HERO} data-testid="card-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,400px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-lg font-bold text-[#7a2c03]">{lettersOf(state.customer)}</span>
            <div className="min-w-0"><h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{invoice.company ? <Link href={`/companies/${invoice.company.id}`} className="underline-offset-4 hover:underline">{state.customer}</Link> : state.customer ?? t("noCustomer")}</h1><p className="text-[14.5px] text-[#dcc9ba] [overflow-wrap:anywhere]">{invoice.invoiceNumber}{invoice.title && ` · ${invoice.title}`}</p></div>
          </div>
          {act ? <div className="mt-2 grid gap-3"><InvoiceForm key={act} act={act} dark invoice={{ id: invoice.id, number: invoice.invoiceNumber, balance: group === "draft" ? invoice.totalAmount : invoice.balanceDue, total: invoice.totalAmount, currency: invoice.currency, dueDate: invoice.dueDate?.slice(0, 10) ?? null, late, person: state.person, email: state.email, phone: state.phone, language: invoice.documentLanguage, paidOn: stands?.answer.kind === "paid" ? stands.answer.day : null }} onClose={() => onAct(null)} onDone={onDone} />
            {act === "send" && group === "draft" && <p className="flex flex-wrap items-center gap-x-2 border-t border-white/15 pt-3 text-[14px] text-[#dcc9ba]">{t("card.gaveMyself")}<button type="button" data-testid="mark-sent" disabled={busy} onClick={onAskPaper} className="font-semibold text-[#fff8f2] underline underline-offset-4">{t("card.markSent")}</button></p>}</div>
            : <>
              <h2 className="mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="card-state">{title}</h2>
              {stands?.answer.kind === "question" && quote(`«${stands.answer.text}»`, [], stands.answer.at)}
              {!stands && answer && (group === "late" || group === "wait")
                ? quote(answer.text ? `«${answer.text.slice(0, 240)}»` : t("card.answered"), [answer.person, "WhatsApp"], answer.at)
                : sub && <p className="max-w-[60ch] text-[#dcc9ba]">{sub}</p>}
              {stands && <SaidFile invoiceId={invoice.id} answer={stands.answer} />}
              {stands && asksReply && canWrite && <ReplyForm key={stands.answer.id} invoiceId={invoice.id} language={invoice.documentLanguage} answer={stands.answer} onDone={() => { setReplying(false); onDone() }} onClose={stands.answer.kind === "question" ? null : () => setReplying(false)} />}
              {buttons.some(Boolean) && <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>}
            </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{t(owed ? "card.rest" : group === "paid" ? "card.paidSum" : "card.sum")}</span>
          <strong className="whitespace-nowrap text-[36px] font-bold leading-none tracking-[-0.035em] tabular-nums @[1010px]:text-[40px]" data-testid="card-rest">{money(owed ? invoice.balanceDue : invoice.totalAmount, invoice.currency)}</strong>
          <span aria-hidden className="mt-1 block h-3 overflow-hidden rounded-full bg-white/15"><i className="block h-full rounded-full bg-[#6fd39d] transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.min(100, (invoice.paidAmount / Math.max(invoice.totalAmount, 0.01)) * 100)}%` }} /></span>
          <dl className="grid grid-cols-2 gap-x-4 text-sm tabular-nums"><div><dt className="text-[#dcc9ba]">{t("card.paid")}</dt><dd className="font-semibold">{money(invoice.paidAmount, invoice.currency)}</dd></div><div><dt className="text-[#dcc9ba]">{t("card.whole")}</dt><dd className="font-semibold">{money(invoice.totalAmount, invoice.currency)}</dd></div></dl>
        </div>
      </div>
      <ol className="grid grid-cols-4 gap-[3px] bg-black/20" aria-label={t("card.way")}>
        {STAGES.map((stage, index) => {
          const passed = group !== "off" && (index < reached || group === "paid") && !(index === 2 && !invoice.viewedAt)
          const here = group !== "off" && index === reached && group !== "paid"
          return (
            <li key={stage} aria-current={here ? "step" : undefined} className={cn("-mr-[11px] flex min-h-[52px] items-center justify-center gap-2.5 bg-white/[0.07] px-3 py-1.5 text-center text-[12.5px] font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:px-6 @[760px]:text-[15px]", passed && "bg-[#1d5a41] text-[#d9f5e6]", here && "bg-[#ffe3cf] text-[#5a2003]")} style={{ clipPath: `polygon(0 0, calc(100% - ${index === 3 ? 0 : 14}px) 0, 100% 50%, calc(100% - ${index === 3 ? 0 : 14}px) 100%, 0 100%${index === 0 ? "" : ", 14px 50%"})` }}>
              {passed && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}
              <span>{t(`stage.${stage}`)}{days[index] && (passed || here) && <small className="block text-[12px] font-medium opacity-85 @[760px]:text-[13px]">{day(days[index])}</small>}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const lettersOf = (name: string | null) => (name ?? "").replace(/[«»"“”„]/g, "").trim().split(/\s+/).filter(Boolean).map((part) => [...part][0]).join("").slice(0, 2).toLocaleUpperCase("az") || "?"
