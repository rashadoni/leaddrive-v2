"use client"

import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Copy, Loader2, Mail, MessageCircle, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PANEL } from "@/components/invoices/board/kit"
import { cn } from "@/lib/utils"
import { LETTER_WORDS, type ClientLocale, type QuoteSendChannel } from "@/lib/cpq/client-quote"

/**
 * «Отправить КП клиенту» on the quote card (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»).
 * Three ways, one link: a letter with the button «Open the quote» (and the PDF, if ticked), the manager's
 * own WhatsApp with the message ready, or the link alone to send anywhere. A panel on the page, not a
 * window: the offer the customer will see stays in view under it.
 *
 * What the panel opens with — the link, the deal's contact, the words in the customer's language — comes
 * from `GET /api/v1/quotes/[id]/send`; sending is `POST` there. A letter that was not handed to the mailer
 * leaves the quote as it was, and the panel says so.
 */

interface SendForm {
  link: string
  locale: ClientLocale
  seller: string
  person: { name: string | null; email: string | null; phone: string | null } | null
  subject: string
  message: string
  whatsappMessage: string
  refusal: string | null
  /** The quote's deal, or — without one — this customer's open deals it can be tied to. */
  deal?: { id: string; name: string } | null
  deals?: { id: string; name: string }[]
}

const TABS: { id: QuoteSendChannel; icon: React.ElementType }[] = [
  { id: "email", icon: Mail },
  { id: "whatsapp", icon: MessageCircle },
  { id: "link", icon: Copy },
]

export function QuoteSendPanel({ quoteId, unsaved, onClose, onSent }: {
  quoteId: string
  /** The page holds changes that are not saved: the customer would be sent the saved offer, not this one. */
  unsaved: boolean
  onClose: () => void
  onSent: () => void | Promise<void>
}) {
  const t = useTranslations("quotesDetail.send")
  // The letter, its PDF and the customer's page speak the language picked here; it starts in the language the
  // sender works in (owner 2026-12-11: the CRM in Azerbaijani sent a Russian letter — the organization's).
  const uiLocale = useLocale()
  const [lang, setLang] = useState<ClientLocale>(uiLocale === "ru" || uiLocale === "en" ? uiLocale : "az")
  const firstRead = useRef(true)
  const [form, setForm] = useState<SendForm | null>(null)
  const [failed, setFailed] = useState(false)
  const [channel, setChannel] = useState<QuoteSendChannel>("email")
  const [to, setTo] = useState("")
  const [phone, setPhone] = useState("")
  const [subject, setSubject] = useState("")
  const [message, setMessage] = useState("")
  const [whatsappMessage, setWhatsappMessage] = useState("")
  const [attachPdf, setAttachPdf] = useState(true)
  // The deal that will follow this quote (owner 2026-12-14). One open deal of the customer is chosen at once.
  const [dealId, setDealId] = useState("")
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/v1/quotes/${quoteId}/send?lang=${lang}`)
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!alive) return
        if (!res.ok || !body?.data) {
          setFailed(true)
          return
        }
        const data = body.data as SendForm
        setForm(data)
        // Another language rewrites the words; the address and the number the manager typed stay.
        setSubject(data.subject)
        setMessage(data.message)
        setWhatsappMessage(data.whatsappMessage)
        if (firstRead.current) {
          firstRead.current = false
          if (data.deals?.length === 1) setDealId(data.deals[0].id)
          setTo(data.person?.email ?? "")
          setPhone(data.person?.phone ?? "")
          // Nobody to write a letter to, but a number is known: start where the manager can send at once.
          if (!data.person?.email && data.person?.phone) setChannel("whatsapp")
        }
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [quoteId, lang])

  const problemText = (code: string | null | undefined): string => {
    for (const key of [`error_${code ?? ""}`, `refusal_${code ?? ""}`]) if (t.has(key as never)) return t(key as never)
    return t("error_generic")
  }

  async function post(body: Record<string, unknown>): Promise<{ link: string; whatsappUrl: string | null } | null> {
    setSending(true)
    setProblem(null)
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, locale: lang, ...(dealId ? { dealId } : {}) }) })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.data) {
        setProblem(problemText(data?.code))
        return null
      }
      const deal = data.data.deal as { name: string } | null | undefined
      if (deal) toast.success(t("dealUpdated", { name: deal.name }))
      return data.data as { link: string; whatsappUrl: string | null }
    } catch {
      setProblem(t("error_generic"))
      return null
    } finally {
      setSending(false)
    }
  }

  async function sendLetter() {
    const sent = await post({ channel: "email", to: to.trim(), subject, message, attachPdf })
    if (!sent) return
    toast.success(t("sentEmail", { to: to.trim() }))
    await onSent()
  }

  async function openWhatsapp() {
    // Opened on the press itself — a window opened after the answer comes back is a pop-up the browser blocks.
    const tab = window.open("", "_blank")
    const sent = await post({ channel: "whatsapp", to: phone.trim(), message: whatsappMessage })
    if (!sent?.whatsappUrl) {
      tab?.close()
      return
    }
    if (tab) {
      tab.opener = null
      tab.location.href = sent.whatsappUrl
    } else {
      window.location.href = sent.whatsappUrl
    }
    toast.success(t("sentWhatsapp"))
    await onSent()
  }

  async function copyLink() {
    if (!form) return
    const copied = await navigator.clipboard.writeText(form.link).then(() => true, () => false)
    const sent = await post({ channel: "link" })
    if (!sent) return
    if (!copied) {
      // The link stays in the field under the hand: the panel is not closed over it.
      setProblem(t("copyFailed"))
      return
    }
    toast.success(t("sentLink"))
    await onSent()
  }

  const refusal = form?.refusal ? (t.has(`refusal_${form.refusal}` as never) ? t(`refusal_${form.refusal}` as never) : t("error_generic")) : null
  const blocked = refusal ?? (unsaved ? t("unsaved") : null)
  const person = form?.person?.name ?? null

  return (
    <section className={cn(PANEL, "p-4 sm:p-5")} data-testid="quote-send-panel" aria-labelledby="quote-send-title">
      <div className="mb-4">
        <h2 id="quote-send-title" className="text-base font-semibold">{t("title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("lead")}</p>
      </div>

      {failed ? (
        <p className="text-sm text-destructive" role="alert">{t("loadFailed")}</p>
      ) : !form ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("loading")}</p>
      ) : (
        <div className="space-y-4">
          <div role="tablist" aria-label={t("title")} className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
            {TABS.map(({ id, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={channel === id}
                data-quote-send-tab={id}
                onClick={() => { setChannel(id); setProblem(null) }}
                className={cn(
                  "flex h-9 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium transition-colors",
                  channel === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t(`tab_${id}` as never)}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2" data-testid="quote-send-language">
            <span className="text-sm text-muted-foreground">{t("language")}</span>
            <div role="radiogroup" aria-label={t("language")} className="inline-flex gap-1 rounded-lg bg-muted p-1">
              {(["az", "ru", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={lang === code}
                  data-quote-send-lang={code}
                  onClick={() => { if (code !== lang) { setLang(code); setProblem(null) } }}
                  className={cn(
                    "h-7 rounded-md px-3 text-xs font-semibold transition-colors",
                    lang === code ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`language_${code}` as never)}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted-foreground">{t("languageHint")}</span>
          </div>

          {form.deal ? (
            <p className="text-sm text-muted-foreground" data-testid="quote-send-deal">{t("dealFollows", { name: form.deal.name })}</p>
          ) : form.deals && form.deals.length > 0 ? (
            <div data-testid="quote-send-deal">
              <Label htmlFor="quote-send-deal-choice">{t("dealLabel")}</Label>
              <select id="quote-send-deal-choice" className="h-10 w-full max-w-xl rounded-md border border-input bg-background px-3 text-sm" value={dealId} onChange={(e) => { setDealId(e.target.value); setProblem(null) }}>
                <option value="">{t("dealNone")}</option>
                {form.deals.map((deal) => <option key={deal.id} value={deal.id}>{deal.name}</option>)}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">{dealId ? t("dealHint") : t("dealNoneHint")}</p>
            </div>
          ) : null}

          {blocked && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="quote-send-blocked">
              {blocked}
            </p>
          )}

          {channel === "email" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <Label htmlFor="quote-send-to">{t("to")}</Label>
                  <Input id="quote-send-to" type="email" inputMode="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.az" />
                  <p className="mt-1 text-xs text-muted-foreground">{person && form.person?.email ? t("toHintPerson", { name: person }) : t("toHintNone")}</p>
                </div>
                <div>
                  <Label htmlFor="quote-send-subject">{t("subject")}</Label>
                  <Input id="quote-send-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
                </div>
              </div>
              <div>
                <Label htmlFor="quote-send-message">{t("message")}</Label>
                <textarea id="quote-send-message" className="w-full rounded border bg-background p-2 text-sm" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} />
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 md:col-span-2">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  {t("buttonNote")}
                  <span className="rounded-md border border-border bg-muted px-2.5 py-1 text-xs font-semibold text-foreground">{LETTER_WORDS[form.locale].button}</span>
                </p>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} />
                  {t("attachPdf")}
                </label>
              </div>
            </div>
          )}

          {channel === "whatsapp" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="quote-send-phone">{t("phone")}</Label>
                <Input id="quote-send-phone" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+994 50 123 45 67" />
                <p className="mt-1 text-xs text-muted-foreground">{t("whatsappNote")}</p>
              </div>
              <div>
                <Label htmlFor="quote-send-wa-message">{t("whatsappMessage")}</Label>
                <textarea id="quote-send-wa-message" className="w-full rounded border bg-background p-2 text-sm" rows={4} value={whatsappMessage} onChange={(e) => setWhatsappMessage(e.target.value)} maxLength={4000} />
              </div>
            </div>
          )}

          {channel === "link" && (
            <div>
              <Label htmlFor="quote-send-link">{t("linkLabel")}</Label>
              <Input id="quote-send-link" readOnly value={form.link} onFocus={(e) => e.currentTarget.select()} data-testid="quote-send-link" />
              <p className="mt-1 text-xs text-muted-foreground">{t("linkNote")}</p>
            </div>
          )}

          {problem && <p className="text-sm text-destructive" role="alert" data-testid="quote-send-problem">{problem}</p>}

          <div className="flex flex-wrap items-center gap-2">
            {channel === "email" && (
              <Button onClick={sendLetter} disabled={sending || !!blocked || !to.trim()} data-testid="quote-send-submit">
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                {t("sendEmail")}
              </Button>
            )}
            {channel === "whatsapp" && (
              <Button onClick={openWhatsapp} disabled={sending || !!blocked || !phone.trim()} data-testid="quote-send-submit">
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-2 h-4 w-4" />}
                {t("openWhatsapp")}
              </Button>
            )}
            {channel === "link" && (
              <Button onClick={copyLink} disabled={sending || !!blocked} data-testid="quote-send-submit">
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Copy className="mr-2 h-4 w-4" />}
                {t("copyLink")}
              </Button>
            )}
            <Button variant="ghost" onClick={onClose} disabled={sending}>{t("notNow")}</Button>
          </div>
        </div>
      )}
    </section>
  )
}
