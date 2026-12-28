"use client"

/**
 * What one does with an invoice without leaving where one stands: «Xatırlat», «Ödənildi», «Göndər». The same three forms
 * open under a row of the list and in the dark band of the invoice's own page (docs/mockups/invoices).
 */
import { useEffect, useId, useState } from "react"
import { Check, Loader2, Mail, Send } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { typedNumber } from "@/lib/clm/contract-documents"
import { invoicePaymentBody } from "@/lib/invoices/payment-request"
import { invoiceText, reminderLocale, reminderText } from "@/lib/invoices/reminder-words"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { cn } from "@/lib/utils"
import { askInvoices, Choice, fieldClass, Labelled, LIGHT, localDay, phoneText, QUIET, useInvoiceWords } from "./kit"

/** What the forms need of an invoice, from a row of the list or from its page. */
export interface ActionInvoice {
  id: string
  number: string
  balance: number
  total: number
  currency: string
  dueDate: string | null
  late: number | null
  person: string | null
  email: string | null
  phone: string | null
  /** The language of the document: the customer reads it. */
  language?: string | null
  /** The day the customer says they paid on: the form of the payment starts with it. */
  paidOn?: string | null
}
export type InvoiceAct = "remind" | "pay" | "send"
interface FormProps { invoice: ActionInvoice; dark?: boolean; onDone: () => void; onClose: () => void }

export function InvoiceForm({ act, ...props }: FormProps & { act: InvoiceAct }) {
  return act === "pay" ? <PayForm {...props} /> : <WriteForm act={act} {...props} />
}

function Foot({ dark, busy, icon, label, onGo, onClose, testId }: { dark?: boolean; busy: boolean; icon: React.ReactNode; label: string; onGo: () => void; onClose: () => void; testId: string }) {
  const { t } = useInvoiceWords()
  const sign = busy ? <Loader2 className="animate-spin" aria-hidden /> : icon
  return (
    <div className="flex flex-wrap items-center gap-2">
      {dark
        ? <><button type="button" className={LIGHT} data-testid={testId} disabled={busy} onClick={onGo}>{sign}{label}</button><button type="button" className={QUIET} onClick={onClose}>{t("close")}</button></>
        : <><Button className="h-11 !rounded-xl px-5 text-[15px] [&_svg]:size-[18px]" data-testid={testId} disabled={busy} onClick={onGo}>{sign}{label}</Button><Button variant="ghost" className="h-11 !rounded-xl text-[15px]" onClick={onClose}>{t("close")}</Button></>}
    </div>
  )
}

const METHODS = ["bank_transfer", "cash", "card", "other"] as const

function PayForm({ invoice, dark, onDone, onClose }: FormProps) {
  const words = useInvoiceWords()
  const { t } = words
  const { canDelete } = useInvoiceAccess()
  const id = useId()
  const [sum, setSum] = useState(() => words.money(invoice.balance, invoice.currency).replace(/\s*[^\d\s.,\u00a0]+$/, "").trim())
  const [when, setWhen] = useState<"today" | "yesterday" | "other">(() => (!invoice.paidOn || invoice.paidOn >= localDay() ? "today" : invoice.paidOn === localDay(-1) ? "yesterday" : "other"))
  const [date, setDate] = useState(() => (invoice.paidOn && invoice.paidOn < localDay(-1) ? invoice.paidOn : localDay(-2)))
  const [method, setMethod] = useState<(typeof METHODS)[number]>("bank_transfer")
  const [reference, setReference] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async () => {
    const amount = Math.round((typedNumber(sum) ?? Number.NaN) * 100) / 100
    if (!(amount > 0)) return setProblem(t("pay.sumNeeded"))
    if (amount > invoice.balance) return setProblem(t("pay.tooMuch", { left: words.money(invoice.balance, invoice.currency) }))
    setProblem(null)
    setBusy(true)
    try {
      const paymentDate = when === "today" ? localDay() : when === "yesterday" ? localDay(-1) : date
      const payment = await askInvoices<{ id: string }>(`/api/v1/invoices/${invoice.id}/payments`, "POST", invoicePaymentBody({ amount, method, paymentDate, reference, notes: "" }))
      const left = Math.round((invoice.balance - amount) * 100) / 100
      const takeBack = canDelete && payment?.id ? {
        label: t("undo"),
        onClick: () => { void askInvoices(`/api/v1/invoices/${invoice.id}/payments/${payment.id}`, "DELETE").then(() => { toast.success(t("pay.takenOff")); onDone() }, (error) => toast.error(words.refusal(error))) },
      } : undefined
      toast.success(left > 0 ? t("pay.part", { sum: words.money(amount, invoice.currency), left: words.money(left, invoice.currency) }) : t("pay.whole", { number: invoice.number }), { duration: 8000, action: takeBack })
      onDone()
    } catch (error) {
      setProblem(words.refusal(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4" data-testid="invoice-pay">
      <div className="grid gap-4 @[620px]:grid-cols-2">
        <Labelled dark={dark} label={t("pay.much")} htmlFor={`${id}-sum`} problem={problem}>
          <input id={`${id}-sum`} data-testid="pay-sum" inputMode="decimal" autoComplete="off" value={sum} aria-invalid={!!problem} onChange={(event) => { setSum(event.target.value); setProblem(null) }} onKeyDown={(event) => { if (event.key === "Enter") void save() }} className={fieldClass(dark, !!problem)} />
        </Labelled>
        <Labelled dark={dark} label={t("pay.when")}>
          <Choice dark={dark} label={t("pay.when")} value={when} onChange={setWhen} options={[{ id: "today", label: t("today") }, { id: "yesterday", label: t("yesterday") }, { id: "other", label: t("pay.otherDay") }]} />
          {when === "other" && <input type="date" aria-label={t("pay.otherDay")} data-testid="pay-date" value={date} max={localDay()} onChange={(event) => setDate(event.target.value)} className={cn(fieldClass(dark), "mt-1", dark && "[color-scheme:dark]")} />}
        </Labelled>
      </div>
      <Labelled dark={dark} label={t("pay.how")}>
        <Choice dark={dark} label={t("pay.how")} value={method} onChange={setMethod} options={METHODS.map((way) => ({ id: way, label: t(`method.${way}`) }))} />
      </Labelled>
      <Labelled dark={dark} label={t("pay.reference")} htmlFor={`${id}-ref`}>
        <input id={`${id}-ref`} value={reference} maxLength={200} autoComplete="off" onChange={(event) => setReference(event.target.value)} className={fieldClass(dark)} />
      </Labelled>
      <Foot dark={dark} busy={busy} icon={<Check aria-hidden />} label={t("pay.go")} testId="pay-go" onGo={() => void save()} onClose={onClose} />
    </div>
  )
}

interface Way { working: boolean; way: "whatsapp" | "email"; why: string | null; sentence: string | null }

/** «Xatırlat» and «Göndər»: by letter from the company's mail, in WhatsApp from its own number, or in that of the person who presses. */
function WriteForm({ act, invoice, dark, onDone, onClose }: FormProps & { act: "remind" | "send" }) {
  const words = useInvoiceWords()
  const { t } = words
  const reason = useTranslations("invoiceWhatsapp")
  const id = useId()
  const [channel, setChannel] = useState<"email" | "whatsapp">(invoice.email || !invoice.phone ? "email" : "whatsapp")
  const known = { email: invoice.email ?? "", whatsapp: phoneText(invoice.phone) }
  const [to, setTo] = useState(known)
  const locale = reminderLocale(invoice.language)
  const facts = { number: invoice.number, balance: invoice.balance, currency: invoice.currency, dueDate: invoice.dueDate, late: (invoice.late ?? 0) > 0 }
  // The letter with the invoice says its own words, so there the person only adds; WhatsApp has none but these.
  const [texts, setTexts] = useState(() => act === "remind" ? { email: reminderText(facts, locale), whatsapp: reminderText(facts, locale) } : { email: "", whatsapp: invoiceText(facts, locale) })
  const text = texts[channel]
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Where the company writes from its own number, the form shows the very message that goes; it cannot be changed.
  const [company, setCompany] = useState<Way | null>(null)
  useEffect(() => {
    if (act !== "remind") return
    let live = true
    askInvoices<Way>(`/api/v1/invoices/${invoice.id}/remind`).then((way) => { if (live && way?.working) { setCompany(way); if (way.way === "whatsapp") setChannel("whatsapp") } }, () => {})
    return () => { live = false }
  }, [act, invoice.id])
  const own = channel === "whatsapp" && company?.way === "whatsapp" ? company : null

  const byCompany = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const answer = await askInvoices<{ instead: boolean }>(`/api/v1/invoices/${invoice.id}/remind`, "POST", { channel: "whatsapp", by: "company" })
      if (answer?.instead) toast.warning(t("write.wentLetter"))
      else toast.success(t("write.wentWhatsapp"))
      onDone()
    } catch (error) {
      setProblem(words.refusal(error))
    } finally {
      setBusy(false)
    }
  }
  const go = async () => {
    const address = to[channel].trim()
    if (!address) return setProblem(t(channel === "email" ? "refused.NO_EMAIL" : "refused.NO_PHONE"))
    setProblem(null)
    setBusy(true)
    // Opened on the press itself: a window opened after the answer is a pop-up the browser blocks.
    const tab = channel === "whatsapp" ? window.open("", "_blank") : null
    try {
      // A number the person may not see is shown masked and never sent back: the server reads its own.
      const changed = address !== known[channel] ? address : undefined
      const message = text.trim() || undefined
      const answer = act === "remind"
        ? await askInvoices<{ whatsappUrl: string | null }>(`/api/v1/invoices/${invoice.id}/remind`, "POST", { channel, message, to: changed })
        : await askInvoices<{ whatsappUrl: string | null }>(`/api/v1/invoices/${invoice.id}/send`, "POST", channel === "email" ? { recipientEmail: address, message } : { channel, to: changed, message })
      if (channel === "whatsapp" && answer?.whatsappUrl) {
        if (tab) tab.location.href = answer.whatsappUrl
        else window.location.assign(answer.whatsappUrl)
      }
      toast.success(channel === "whatsapp" ? t("write.opened") : t(act === "remind" ? "write.reminded" : "write.sent", { email: address }))
      onDone()
    } catch (error) {
      tab?.close()
      setProblem(words.refusal(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4" data-testid={`invoice-${act}`}>
      <Labelled dark={dark} label={t(act === "remind" ? "write.howRemind" : "write.howSend")}>
        <Choice
          dark={dark} label={t(act === "remind" ? "write.howRemind" : "write.howSend")} value={channel} onChange={(next) => { setChannel(next); setProblem(null) }}
          options={[
            { id: "email", label: t("write.email"), icon: <Mail aria-hidden className="text-orange-600" /> },
            // eslint-disable-next-line @next/next/no-img-element
            { id: "whatsapp", label: "WhatsApp", icon: <img src="/icons/documents/whatsapp.svg" alt="" className="h-5 w-5" /> },
          ]}
        />
      </Labelled>
      {own ? (
        <Labelled dark={dark} label={`${invoice.person ? t("write.toPerson", { name: invoice.person }) : t("write.to")}${known.whatsapp ? `, ${known.whatsapp}` : ""}`} problem={problem}>
          <p data-testid="write-fixed" className={cn("rounded-xl border px-3.5 py-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]", dark ? "border-white/20 bg-black/20" : "bg-card")}>{own.sentence}</p>
          <p className={cn("text-[13px]", dark ? "text-[#dcc9ba]" : "text-muted-foreground")}>{t("write.fixed")}</p>
        </Labelled>
      ) : <>
        <Labelled dark={dark} label={invoice.person ? t("write.toPerson", { name: invoice.person }) : t("write.to")} htmlFor={`${id}-to`} problem={problem}>
          <input id={`${id}-to`} data-testid="write-to" value={to[channel]} inputMode={channel === "email" ? "email" : "tel"} autoComplete="off" aria-invalid={!!problem} placeholder={channel === "email" ? "ad@sirket.az" : "+994 50 000 00 00"} onChange={(event) => { setTo({ ...to, [channel]: event.target.value }); setProblem(null) }} className={fieldClass(dark, !!problem)} />
        </Labelled>
        <Labelled dark={dark} label={t(act === "remind" || channel === "whatsapp" ? "write.text" : "write.textOptional")} htmlFor={`${id}-text`}>
          <textarea id={`${id}-text`} data-testid="write-text" value={text} rows={act === "remind" ? 3 : 2} maxLength={2000} placeholder={act === "send" ? t("write.textPlaceholder") : undefined} onChange={(event) => setTexts(act === "remind" ? { email: event.target.value, whatsapp: event.target.value } : { ...texts, [channel]: event.target.value })} className={cn(fieldClass(dark), "resize-y text-[15px] leading-relaxed [field-sizing:content]")} />
          <p className={cn("text-[13px]", dark ? "text-[#dcc9ba]" : "text-muted-foreground")}>{t(channel === "email" ? "write.withFile" : "write.withLink")}</p>
        </Labelled>
        {channel === "whatsapp" && company?.why && <p className={cn("text-[14px]", dark ? "text-[#ffe3cf]" : "text-amber-800 dark:text-amber-300")} data-testid="write-why">{reason(`why.${company.why}`)}</p>}
      </>}
      <Foot dark={dark} busy={busy} icon={<Send aria-hidden />} label={t(own ? "write.goRemind" : channel === "whatsapp" ? "write.openWhatsapp" : act === "remind" ? "write.goRemind" : "write.goSend")} testId="write-go" onGo={() => void (own ? byCompany() : go())} onClose={onClose} />
    </div>
  )
}
