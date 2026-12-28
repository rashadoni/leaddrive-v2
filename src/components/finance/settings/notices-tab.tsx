"use client"

/**
 * «Bildirişlər»: the five things «Finance» tells of, each with where it goes; beside them — what comes, in the very words the
 * notice is sent with (lib/notifications/crm-notice-text.ts). Every press is saved at once.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Bell, Check, Loader2, Mail, Send } from "lucide-react"
import { toast } from "sonner"
import { Choice, fieldClass, HERO, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { FINANCE_NOTIF_ROWS, type FinanceNotifChannel, type FinanceNotifRow } from "@/lib/finance/notification-settings"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { billPaymentLetter, customerAnswerLetter, overduePaymentsLetter, payConsentLetter, upcomingDeadlinesLetter, type FinanceLetterText } from "@/lib/notifications/crm-notice-text"
import type { SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { askSettings, NOTICES_API, useSettingsWords, Widget } from "./kit"
import { TelegramCard } from "./telegram-card"

const ICON: Record<FinanceNotifRow, string> = { overdue: "/icons/documents/deadline.svg", advance: "/icons/kabinet/clock.svg", answers: "/icons/kabinet/ask.svg", paymentOrders: "/icons/accounting/pay.svg", billPayments: "/icons/accounting/in.svg" }
const CHANNELS = [{ id: "inApp", icon: Bell }, { id: "telegram", icon: Send }, { id: "email", icon: Mail }] as const
const DAYS = [1, 3, 7, 14]
type Notices = FinanceSettingsData["notices"]

/** An invented example, worded by the functions that word the real notice. */
function example(row: FinanceNotifRow, currency: string, today: string, days: number, language: SheetLanguage): FinanceLetterText {
  const day = (shift: number) => { const at = new Date(`${today}T00:00:00.000Z`); at.setUTCDate(at.getUTCDate() + shift); return at }
  switch (row) {
    case "overdue": return overduePaymentsLetter({ of: "invoices", rows: [{ number: "INV-2026-00118", party: "«Sahil Kafe» MMC", amount: 1180, currency, dueDate: day(-20) }, { number: "INV-2026-00127", party: "«Xəzər Otel» MMC", amount: 2950, currency, dueDate: day(-6) }] })
    case "advance": return upcomingDeadlinesLetter({ days, toPay: [{ number: "48", party: "«Mərkəz Ofis» MMC", amount: 1770, currency, dueDate: day(days) }], awaiting: [{ number: "INV-2026-00139", party: "«Çinar Klinika» MMC", amount: 4130, currency, dueDate: day(Math.max(1, days - 1)) }] })
    case "answers": return customerAnswerLetter({ said: "later", number: "INV-2026-00141", customer: "«Sahil Kafe» MMC", amount: 2360, currency, day: day(7).toISOString().slice(0, 10), text: null, file: null })
    case "paymentOrders": return payConsentLetter({ party: "«Texno Anbar» MMC", about: { az: "Printer", ru: "Принтер", en: "Printer" }[language], amount: 5900, currency, state: "asked", by: null, reason: null, number: "2251" })
    case "billPayments": return billPaymentLetter({ number: "815", vendor: "«Rəngli Çap» MMC", paid: 1416, remaining: 0, currency })
  }
}

export function NoticesTab({ data, onSaved }: { data: FinanceSettingsData; onSaved: () => Promise<void> }) {
  const words = useSettingsWords()
  const { t, refusal } = words
  const may = data.may.notices
  const [notices, setNotices] = useState<Notices>(data.notices)
  const [row, setRow] = useState<FinanceNotifRow>("overdue")
  const [connecting, setConnecting] = useState(false)
  useEffect(() => { setNotices(data.notices) }, [data.notices])
  const telegram = data.telegram.state === "connected"
  const card = useRef<HTMLDivElement>(null)

  /** The press shows at once; refused — it goes back. One after another, so that the last press is the last saved. */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const put = (body: Record<string, unknown>, next: Notices) => {
    const before = notices
    setNotices(next)
    queue.current = queue.current.then(() => askSettings(NOTICES_API, "PUT", body)).catch((error: unknown) => { setNotices(before); toast.error(refusal(error)) })
  }
  const press = (one: FinanceNotifRow, channel: FinanceNotifChannel) => {
    setRow(one)
    if (channel === "telegram" && !telegram) {
      setConnecting(true)
      return void requestAnimationFrame(() => card.current?.scrollIntoView?.({ behavior: "smooth", block: "center" }))
    }
    const now = notices.rows[one]
    const channels = now.includes(channel) ? now.filter((other) => other !== channel) : [...now, channel]
    put({ [one]: { enabled: channels.length > 0, channels } }, { ...notices, rows: { ...notices.rows, [one]: channels } })
    if (channel === "email" && channels.includes("email") && !notices.email) document.getElementById("notice-email")?.focus()
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @[1010px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" data-testid="settings-notices">
      <section className={cn(PANEL, "px-4 @[760px]:px-6")}>
        {!may && <p className="pt-4 text-[14.5px] text-muted-foreground">{t("notices.reader")}</p>}
        <div className="divide-y">
          {FINANCE_NOTIF_ROWS.map((one) => (
            <div key={one} className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2.5 py-4 @[520px]:grid-cols-[42px_minmax(0,1fr)]" data-testid={`notice-${one}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ICON[one]} alt="" className="h-10 w-10 @max-[519px]:hidden" />
              <div className="grid gap-2.5">
                <div><h2 className="text-[17px] font-bold leading-snug tracking-tight">{t(`notices.${one}`)}</h2><p className="text-[14.5px] leading-snug text-muted-foreground">{t(`notices.${one}Text`)}</p></div>
                {one === "advance" && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><span className="text-[14.5px] font-semibold">{t("notices.days")}</span>
                    {may ? <Choice label={t("notices.days")} value={String(notices.days)} onChange={(days) => { setRow(one); put({ advance: { daysBeforeDeadline: Number(days) } }, { ...notices, days: Number(days) }) }} options={[...new Set([...DAYS, notices.days])].sort((a, b) => a - b).map((days) => ({ id: String(days), label: String(days) }))} /> : <b>{notices.days}</b>}
                  </div>
                )}
                <div role="group" aria-label={t(`notices.${one}`)} className="flex flex-wrap gap-2">
                  {CHANNELS.map(({ id, icon: Icon }) => {
                    const on = notices.rows[one].includes(id) && (id !== "telegram" || telegram) && (id !== "email" || !!notices.email)
                    return (
                      <button key={id} type="button" data-crm-color-role="toggle" aria-pressed={on} disabled={!may} data-testid={`notice-${one}-${id}`} onClick={() => press(one, id)} onFocus={() => setRow(one)}
                        className={cn("inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default @max-[480px]:flex-1 [&_svg]:h-[18px] [&_svg]:w-[18px]",
                          on ? "border-emerald-700 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-card text-muted-foreground enabled:hover:border-foreground/40")}>
                        {on ? <Check aria-hidden /> : <Icon aria-hidden />}{t(`notices.${id}`)}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @[640px]:@max-[1009px]:grid-cols-2">
        <Preview text={example(row, data.invoice.currency, data.today, notices.days, data.language)} language={data.language} group={data.telegram.group} />
        <div ref={card}><TelegramCard telegram={data.telegram} may={may} mayBot={data.may.invoice} open={connecting} onOpen={setConnecting} onChanged={onSaved} /></div>
        <EmailCard email={notices.email} may={may} onSaved={onSaved} />
      </div>
    </div>
  )
}

function Preview({ text, language, group }: { text: FinanceLetterText; language: FinanceSettingsData["language"]; group: string | null }) {
  const { t } = useSettingsWords()
  const words = text(language)
  return (
    <section className={cn(HERO, "p-4 @[640px]:@max-[1009px]:row-span-2 @[760px]:p-5")} data-testid="notice-preview">
      <h2 className="text-[17px] font-bold tracking-tight">{t("notices.preview")}</h2>
      <div className="mt-3 grid gap-2.5 rounded-[18px] bg-[#e9dfd3] p-3 text-[#1f1a16]">
        <p className="flex items-center gap-2.5 text-[14.5px] font-semibold"><span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-[#c8450c] text-[14px] font-bold text-white">{(group ?? "L").replace(/[«»"]/g, "").slice(0, 1).toLocaleUpperCase("az")}</span><span className="min-w-0 [overflow-wrap:anywhere]">{group ?? "LeadDrive"}</span></p>
        <div key={words.title} lang={language} className="grid gap-2 rounded-[15px] rounded-bl-[5px] bg-white px-3.5 py-3 text-[14.5px] leading-snug motion-safe:animate-in motion-safe:fade-in">
          <b className="font-semibold">{words.title}</b>
          {words.groups.map((one, index) => (
            <div key={index} className="grid gap-1">{one.heading && <b className="font-semibold">{one.heading}</b>}
              {one.lines.map((line, at) => <p key={at} className="[overflow-wrap:anywhere]">{line.icon ?? "•"} {line.text}{line.sum && <b className="whitespace-nowrap font-semibold">{line.sum}</b>}{line.note}</p>)}
            </div>
          ))}
          <span className="text-[#a83e06] underline underline-offset-4">{words.open}</span>
        </div>
      </div>
      <p className="mt-3 text-[14px] leading-snug text-[#dcc9ba]">{t("notices.previewText")}</p>
    </section>
  )
}

function EmailCard({ email, may, onSaved }: { email: string; may: boolean; onSaved: () => Promise<void> }) {
  const { t, refusal } = useSettingsWords()
  const [typed, setTyped] = useState(email)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ReactNode>(null)
  useEffect(() => { setTyped(email) }, [email])
  const save = async () => {
    setBusy(true); setProblem(null)
    try { await askSettings(NOTICES_API, "PUT", { recipientEmail: typed.trim() }); await onSaved(); toast.success(t("done")) } catch (error) { setProblem(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <Widget icon="/icons/documents/mail.svg" title={t("email.title")} testId="notice-email-card">
      <p className="text-[14.5px] leading-snug text-muted-foreground">{t("email.text")}</p>
      {may ? (
        <form className="grid gap-2" noValidate onSubmit={(event) => { event.preventDefault(); void save() }}>
          <input id="notice-email" data-testid="notice-email" type="email" inputMode="email" aria-label={t("email.label")} className={fieldClass(false, !!problem)} value={typed} placeholder="maliyye@…" onChange={(event) => { setProblem(null); setTyped(event.target.value) }} />
          {problem && <p role="alert" data-testid="field-problem" className="text-sm font-medium text-red-700 dark:text-red-400">{problem}</p>}
          <Button type="submit" variant="outline" className="h-11 justify-self-start !rounded-xl px-4 text-[15px]" disabled={busy || typed.trim() === email} data-testid="notice-email-save">{busy && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t("save")}</Button>
        </form>
      ) : <b className="font-semibold [overflow-wrap:anywhere]">{email || t("value.none")}</b>}
    </Widget>
  )
}
