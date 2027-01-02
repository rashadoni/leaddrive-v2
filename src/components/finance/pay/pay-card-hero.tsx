"use client"

/** The dark band of a payment: to whom, how it stands, the one thing to do now, how much is left and how far it has come. */
import { useState } from "react"
import Link from "next/link"
import { Bell, Check, Copy, Eye, Landmark, Loader2, Pencil, Phone, RotateCcw, Scale, Send, X } from "lucide-react"
import { Choice, fieldClass, HERO, Labelled, LIGHT, phoneText, QUIET } from "@/components/invoices/board/kit"
import { consentState } from "@/lib/finance/pay/board"
import type { PayCard } from "@/lib/finance/pay/card"
import { cn } from "@/lib/utils"
import { useBooksOpen } from "../books-strip"
import { usePayWords } from "./kit"
import { PayNow } from "./pay-now"

export type HeroForm = "pay" | "refuse"
export type ConsentPress = "yes" | "no" | "back" | "remind"

export function PayCardHero({ card, form, canWrite, onForm, onDone, onConsent, onSend, onRestore }: {
  card: PayCard; form: HeroForm | null; canWrite: boolean
  onForm: (form: HeroForm | null) => void; onDone: () => void
  onConsent: (answer: ConsentPress, reason?: string) => Promise<void>; onSend: () => Promise<void>; onRestore: () => Promise<void>
}) {
  const words = usePayWords()
  const { t, money, day, books } = words
  const booksOpen = useBooksOpen()
  const [busy, setBusy] = useState(false)
  const { row, supplier } = card
  const { group, late, consent } = row
  const once = async (act: () => Promise<void>) => { setBusy(true); try { await act() } finally { setBusy(false) } }
  const edit = `/finance/pay/new?of=${row.key}`
  const last = card.payments[0]
  // Whether somebody else is to answer: nobody agrees to what they raised themselves.
  const answers = canWrite && !row.own

  const title = {
    late: () => t("card.late", { days: late ?? 0 }),
    week: () => (late === 0 ? t("card.today") : late === null ? t("card.canPay") : t("card.left", { days: -late })),
    later: () => (late === null ? t("card.canPay") : t("card.left", { days: -late })),
    ask: () => t(answers ? "card.yourConsent" : "card.waits"),
    new: () => t(row.kind === "eqaime" ? "card.unseen" : "card.draft"), paid: () => t("card.paid"), no: () => t("card.refused"), off: () => t("card.off"),
  }[group]()
  const due = row.dueDate ? (late !== null && late > 0 ? t("state.late", { days: late }) : t("state.until", { day: day(row.dueDate) })) : null
  const sub = {
    ask: () => [
      answers ? card.addedBy && t("card.sentBy", { name: card.addedBy }) : t("card.waitsFor", { name: card.approver ?? t("card.management") }), due && `${due}.`,
      answers && supplier.last && t("card.lastTime", { sum: money(supplier.last.amount, row.currency), day: day(supplier.last.at) }),
    ],
    new: () => [`${t(`source.${row.source}`)}, ${day(row.day)}.`],
    paid: () => [last ? t(last.confirmed ? "card.bankSays" : "card.bankWill") : null],
    no: () => [`${[consent.by, consent.at && day(consent.at)].filter(Boolean).join(", ")}: ${consent.reason ?? ""}`],
    off: () => [t("card.offText")],
    late: () => agreed(), week: () => agreed(), later: () => agreed(),
  }[group]().filter(Boolean).join(" ")
  function agreed() {
    if (consent.state !== "given") return [t("card.noConsent")]
    return [consent.by ? t("card.agreed", { name: consent.by, day: day(consent.at) }) : t("card.agreedNoName")]
  }

  const mark = (icon: React.ReactNode) => (busy ? <Loader2 className="animate-spin" aria-hidden /> : icon)
  const press = (id: string, icon: React.ReactNode, act: () => void, main = false, pressed?: boolean) => <button key={id} type="button" className={cn(main ? LIGHT : QUIET, "text-base", main && "max-[480px]:w-full", !main && "max-[480px]:flex-1")} data-testid={`card-${id}`} disabled={busy} aria-expanded={pressed} onClick={act}>{main ? mark(icon) : icon}{t(`act.${id}`)}</button>
  const call = card.requisites.phone && !card.requisites.phone.includes("*") ? <a key="call" href={`tel:${card.requisites.phone.replace(/[^\d+]/g, "")}`} className={cn(QUIET, "text-base max-[480px]:flex-1")}><Phone aria-hidden /><span className="max-[480px]:hidden">{phoneText(card.requisites.phone)}</span><span className="min-[481px]:hidden">{t("act.call")}</span></a> : null
  // Its debt is kept in the accounting: it is paid there, and one paid here is still to be written there.
  const unheard = group === "paid" && !!row.books && row.books.left > 0
  const there = row.books && booksOpen ? <Link key="there" href={row.books.payHref} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-pay-there"><Landmark aria-hidden />{books(unheard ? "pay.cardWrite" : "pay.cardAct")}</Link> : null
  // It does not agree with its order: the way to the payment leads through the strip below.
  const payIt = row.books ? there : card.purchase?.check.blocked ? <a key="order" href="#pay-order" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-order"><Scale aria-hidden />{t("act.checkOrder")}</a> : press("pay", <Landmark aria-hidden />, () => onForm("pay"), true)
  const buttons = !canWrite ? [there && (["late", "week", "later"].includes(group) || unheard) ? there : null, call] : {
    late: () => [payIt, call], week: () => [payIt, call], later: () => [payIt, call],
    ask: () => (answers ? [press("agree", <Check aria-hidden />, () => void once(() => onConsent("yes")), true), press("refuse", <X aria-hidden />, () => onForm("refuse"), false, form === "refuse"), call] : [press("remind", <Bell aria-hidden />, () => void once(() => onConsent("remind")), true), call]),
    new: () => [
      row.kind === "order" ? press("send", <Send aria-hidden />, () => void once(onSend), true) : <Link key="check" href={edit} className={LIGHT} data-testid="card-check"><Eye aria-hidden />{t("act.checkAdd")}</Link>,
      row.kind === "order" ? <Link key="fix" href={edit} className={cn(QUIET, "text-base")}><Pencil aria-hidden />{t("edit")}</Link> : null,
    ],
    paid: () => [unheard ? there : null, <Link key="again" href={`/finance/pay/new?copy=${row.key}`} className={cn(unheard && there ? QUIET : LIGHT, "text-base")}><Copy aria-hidden />{t("more.again")}</Link>],
    no: () => [<Link key="fix" href={edit} className={LIGHT} data-testid="card-fix"><Pencil aria-hidden />{t("act.fixSend")}</Link>, answers ? press("back", <RotateCcw aria-hidden />, () => void once(() => onConsent("back"))) : null],
    off: () => [row.kind === "bill" ? press("restore", <RotateCcw aria-hidden />, () => void once(onRestore), true) : null],
  }[group]()

  const paidWhole = group === "paid"
  const step = group === "no" || group === "new" || group === "off" ? 0 : group === "ask" ? 1 : paidWhole ? (last?.confirmed || (row.books && row.payment?.confirmed) ? 4 : 3) : 2
  // The order in the way says «no consent needed» only when the rule says so.
  const needed = row.kind === "order" || consentState({ total: row.total, currency: row.currency, approvedAt: null, refusedAt: null }, card.rule, card.own) === "asked" || consent.state !== "none"
  const way = [
    { id: "came", sub: day(row.day) },
    { id: needed ? "consent" : "noConsent", sub: consent.state === "given" && consent.at ? day(consent.at) : "" },
    { id: "payment", sub: paidWhole && (last || row.payment) ? day(last?.at ?? row.payment!.at) : row.paid > 0 ? t("way.inParts") : "" },
    { id: "bank", sub: paidWhole && last?.confirmed ? day(last.confirmed.at) : paidWhole && !last && row.payment?.confirmed ? day(row.payment.at) : "" },
  ]
  const sum = money(paidWhole ? row.total : row.balance, row.currency)
  // A sum in millions still has to fit a phone: it steps down before it would be cut.
  const sumClass = sum.length > 13 ? "text-4xl @[560px]:text-5xl" : "text-5xl"
  return (
    <section className={HERO} data-testid="card-hero" data-group={group}>
      <div className="grid gap-6 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
        <div className="grid content-start gap-4">
          <div className="flex items-center gap-4">
            <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] font-bold text-[#7a2c03]">{lettersOf(row.party.name)}</span>
            <div className="min-w-0"><h1 className="font-bold [overflow-wrap:anywhere]">{row.party.companyId ? <Link href={`/companies/${row.party.companyId}`} className="underline-offset-4 hover:underline">{row.party.name}</Link> : row.party.name}</h1><p className="text-sm text-[#dcc9ba] [overflow-wrap:anywhere]">{row.number} · {row.title}</p></div>
          </div>
          {/* How much is the first thing read; how it stands comes under it, and the one thing to do under that. */}
          <div>
            <span className="text-[#dcc9ba]">{t(paidWhole ? "card.paidSum" : "card.toPay")}</span>
            <strong className={cn("mt-1 block whitespace-nowrap font-bold leading-none tracking-[-0.035em] tabular-nums", sumClass)} data-testid="card-rest">{sum}</strong>
          </div>
          {form === "pay" ? <PayNow dark row={row} accounts={card.accounts} envelopes={card.envelopes} onDone={onDone} onClose={() => onForm(null)} />
            : form === "refuse" ? <RefuseForm busy={busy} onClose={() => onForm(null)} onGo={(reason) => void once(() => onConsent("no", reason))} />
            : <>
              <div className="grid gap-1">
                <h2 className={cn("text-balance text-xl font-bold leading-tight", TITLE_TONE[group])} data-testid="card-state">{title}</h2>
                {sub && <p className="max-w-[72ch] text-sm text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="card-sub">{sub}</p>}
                {row.books && <p className="max-w-[72ch] text-sm text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="card-books">{unheard ? books("pay.unheard", { sum: money(row.books.left, row.currency) }) : books(group === "paid" ? "pay.cardPaid" : "pay.card", { number: row.books.number })}</p>}
              </div>
              {buttons.some(Boolean) && <div className="flex flex-wrap gap-2">{buttons}</div>}
            </>}
        </div>
        <div className="grid content-center gap-4 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-8 @[760px]:pt-0">
          <dl className="grid grid-cols-2 gap-4 tabular-nums"><div><dt className="text-sm text-[#dcc9ba]">{t("card.already")}</dt><dd className="font-semibold text-[#8be0b2]">{money(row.paid, row.currency)}</dd></div><div><dt className="text-sm text-[#dcc9ba]">{t("card.whole")}</dt><dd className="font-semibold">{money(row.total, row.currency)}</dd></div></dl>
          <span aria-hidden className="block h-4 overflow-hidden rounded-full bg-white/15"><i className="block h-full rounded-full bg-[#6fd39d] transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.min(100, (row.paid / Math.max(row.total, 0.01)) * 100)}%` }} /></span>
        </div>
      </div>
      <ol className="grid grid-cols-4 gap-[3px] bg-black/20" aria-label={t("way.name")}>
        {way.map((one, index) => {
          const passed = index < step
          const here = index === step && !["no", "off"].includes(group)
          return (
            <li key={one.id} aria-current={here ? "step" : undefined} className={cn("-mr-[11px] flex min-h-14 items-center justify-center gap-2 bg-white/[0.07] px-1 py-2 text-center text-sm font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:px-6 @[760px]:text-base", passed && "bg-[#1d5a41] text-[#d9f5e6]", here && "bg-[#ffe3cf] text-[#5a2003]")} style={{ clipPath: `polygon(0 0, calc(100% - ${index === 3 ? 0 : 14}px) 0, 100% 50%, calc(100% - ${index === 3 ? 0 : 14}px) 100%, 0 100%${index === 0 ? "" : ", 14px 50%"})` }}>
              {passed && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}
              <span><span className="@[560px]:hidden">{t(`way.short.${one.id}`)}</span><span className="hidden @[560px]:inline">{t(`way.${one.id}`)}</span>{one.sub && <small className="block whitespace-nowrap text-sm font-medium tracking-tight opacity-85">{one.sub}</small>}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** What waits for somebody stands out; what is settled does not. */
const TITLE_TONE: Record<PayCard["row"]["group"], string> = {
  late: "text-[#ffb98f]", ask: "text-[#ffd9a0]", week: "", later: "", new: "", paid: "text-[#8be0b2]", no: "", off: "",
}

/** «Niyə?»: one of three common reasons or the person's own words — whoever raised it reads them. */
function RefuseForm({ busy, onGo, onClose }: { busy: boolean; onGo: (reason: string) => void; onClose: () => void }) {
  const { t } = usePayWords()
  const [why, setWhy] = useState<"budget" | "price" | "wrong" | null>(null)
  const [text, setText] = useState("")
  const [asked, setAsked] = useState(false)
  const reason = text.trim() || (why ? t(`refuse.${why}`) : "")
  return (
    <div className="mt-2 grid gap-3.5" data-testid="refuse-form">
      <Labelled dark label={t("refuse.why")} problem={asked && !reason ? t("refused.REASON_NEEDED") : null}><Choice dark label={t("refuse.why")} value={why} onChange={setWhy} options={(["budget", "price", "wrong"] as const).map((id) => ({ id, label: t(`refuse.${id}`) }))} /></Labelled>
      <textarea rows={2} maxLength={1000} value={text} data-testid="refuse-text" aria-label={t("refuse.own")} placeholder={t("refuse.own")} onChange={(event) => setText(event.target.value)} className={cn(fieldClass(true), "resize-y leading-relaxed [field-sizing:content]")} />
      <div className="flex flex-wrap gap-2.5"><button type="button" className={LIGHT} data-testid="refuse-go" disabled={busy} onClick={() => { setAsked(true); if (reason) onGo(reason) }}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}{t("act.refuse")}</button><button type="button" className={QUIET} onClick={onClose}>{t("close")}</button></div>
    </div>
  )
}

const lettersOf = (name: string) => name.replace(/[«»"“”„]/g, "").trim().split(/\s+/).filter(Boolean).map((part) => [...part][0]).join("").slice(0, 2).toLocaleUpperCase("az") || "?"
