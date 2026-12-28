"use client"

/**
 * «WhatsApp xatırlatmaları» (owner 2026-12-28, docs/mockups/whatsapp-reminders — «Давай, строй»): the CRM reminds of unpaid
 * invoices from the company's own number. One switch; what the customer reads; what came of it; who answered; what goes
 * today. What is shown as «going» is decided by the job's own rules on the server.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft, Bell, Check, CircleHelp, CirclePause, Coins, Loader2, Mail, MessageCircle, Send } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import { defaultCurrencyCode } from "@/lib/currency"
import { addDays } from "@/lib/invoices/reminder-plan"
import type { ReminderLocale } from "@/lib/invoices/reminder-words"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import type { PageRow, WhatsappPage } from "@/lib/invoices/whatsapp/page-store"
import { costWords } from "@/lib/invoices/whatsapp/price"
import { reminderSentence, REMINDER_LOCALES } from "@/lib/invoices/whatsapp/texts"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import { ROW_BUTTON, rowClass } from "../board/invoice-row"
import { askInvoices, Face, HERO, InvoiceRefused, LIGHT, PANEL, phoneText, QUIET, useInvoiceWords } from "../board/kit"
import { CardWidget } from "../card/card-widgets"
import { CustomerPhone } from "./phone"
import { WhenLine } from "./when-line"

const URL = "/api/v1/invoices/whatsapp"
const COLUMN = ["#ffe3cf", "#ffc05c", "#f58a3c", "#6fd39d"]
const SAID = ["NO_NUMBER", "BAD_DAYS", "ADMIN_ONLY", "NOT_WORKING", "NO_INVOICE", "WHATSAPP_FAILED"]

export function WhatsappReminders() {
  const t = useTranslations("invoiceWhatsapp")
  const words = useInvoiceWords()
  const { data: session } = useSession()
  const { canWrite } = useInvoiceAccess()
  const mayManage = canWrite && checkPermission(((session?.user as { role?: string } | undefined)?.role ?? "viewer") as Role, "settings", "write")
  const [page, setPage] = useState<WhatsappPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [guide, setGuide] = useState(false)
  const [tab, setTab] = useState<"messages" | "settings">("messages")
  const [days, setDays] = useState<number[] | null>(null)
  const [number, setNumber] = useState<string | null>(null)
  const [kind, setKind] = useState<"before" | "late">("before")
  const [language, setLanguage] = useState<ReminderLocale | null>(null)
  const [busy, setBusy] = useState(false)

  const asked = useRef(0)
  const show = useCallback((next: WhatsappPage) => { setPage(next); setDays(next.days); setNumber(next.channelConfigId ?? next.numbers[0]?.id ?? null); setFailed(false) }, [])
  const read = useCallback(async () => {
    const mine = ++asked.current
    try { const next = await askInvoices<WhatsappPage>(URL); if (mine === asked.current) show(next) } catch { if (mine === asked.current) setFailed(true) }
  }, [show])
  useEffect(() => { void read() }, [read])

  const refusal = (error: unknown) => (error instanceof InvoiceRefused && error.code && SAID.includes(error.code) ? t(`error.${error.code}`) : error instanceof InvoiceRefused && error.code === "NO_PHONE" ? t("error.NO_PHONE_SELF") : words.refusal(error))
  const save = async (change: { on?: boolean; channelConfigId?: string; days?: number[] }): Promise<boolean> => {
    // Whatever was being read before the press no longer speaks for the page.
    const mine = ++asked.current
    try { const next = await askInvoices<WhatsappPage>(URL, "PUT", change); if (mine === asked.current) show(next); return true } catch (error) { toast.error(refusal(error)); void read(); return false }
  }
  // A few presses in a row are one saving; before it is switched on nothing is saved, the days go with the switch.
  const later = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (later.current) clearTimeout(later.current) }, [])
  const setOn = page && page.state !== "off"
  const changeDays = (next: number[]) => {
    setDays(next)
    if (!setOn) return
    if (later.current) clearTimeout(later.current)
    later.current = setTimeout(() => { void save({ days: next }).then((done) => { if (done) toast.success(t("saved")) }) }, 900)
  }
  const changeNumber = (id: string) => {
    if (id === number) return
    setNumber(id)
    if (setOn) void save({ channelConfigId: id }).then((done) => { if (done) toast.success(t("saved")) })
  }
  const turn = async (on: boolean) => {
    setBusy(true)
    const done = await save(on ? { on: true, ...(number ? { channelConfigId: number } : {}), ...(days ? { days } : {}) } : { on: false })
    setBusy(false)
    if (!done) return
    if (!on) { setTab("messages"); toast.success(t("switchOff.done")) }
    window.scrollTo?.({ top: 0, behavior: "smooth" })
  }
  const test = async () => {
    setBusy(true)
    try { const sent = await askInvoices<{ phone: string }>(`${URL}/test`, "POST", { kind }); toast.success(t("see.tested", { phone: sent.phone })) } catch (error) { toast.error(refusal(error)) } finally { setBusy(false) }
  }

  const header = (
    <header className="flex flex-wrap items-center gap-2">
      <Button asChild variant="ghost" className="h-11 w-11 !rounded-xl px-0"><Link href="/invoices" aria-label={t("back")} data-testid="whatsapp-back"><ArrowLeft aria-hidden /></Link></Button>
      <h1 className="min-w-0 flex-1 text-2xl font-bold tracking-tight max-[640px]:basis-[calc(100%-60px)]">{t("title")}</h1>
      <HelpButton slug="invoice-whatsapp" variant="label" />
      <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" aria-expanded={guide} data-testid="whatsapp-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
    </header>
  )
  if (!page || !days) return (
    <div className="grid gap-4 @container">{header}
      {failed ? <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" onClick={() => void read()}>{words.t("again")}</Button></p>
        : <div role="status" aria-label={words.t("loading")} className="grid gap-4"><div className="h-80 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-64 animate-pulse rounded-[22px] bg-muted" /></div>}
    </div>
  )

  const currency = defaultCurrencyCode()
  const speaks = language ?? page.sampleLocale
  const picked = page.numbers.find((one) => one.id === number)
  const preview = (dark: boolean) => (
    <div className="grid content-center justify-items-center gap-3.5">
      <CustomerPhone company={page.company} number={picked?.phone ? phoneText(picked.phone) : picked?.name ?? null} text={reminderSentence(page.company, page.samples[kind], speaks)} locale={speaks} label={t("see.title")} />
      <div className="flex flex-wrap justify-center gap-2">
        <Seg dark={dark} label={t("see.kind")} value={kind} onChange={setKind} options={[{ id: "before", label: t("see.before") }, { id: "late", label: t("see.late") }]} />
        <Seg dark={dark} label={t("see.language")} value={speaks} onChange={setLanguage} options={REMINDER_LOCALES.map((id) => ({ id, label: id.toUpperCase() }))} />
      </div>
      {page.state === "working" && canWrite && <Button variant="outline" className="h-11 !rounded-xl text-[15px]" disabled={busy} data-testid="whatsapp-test" onClick={() => void test()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{t("see.test")}</Button>}
    </div>
  )
  const numbers = (
    <CardWidget testId="whatsapp-numbers" icon="/icons/documents/whatsapp.svg" title={t("number.title")}>
      {page.numbers.length === 0 ? <p className="text-[15px] text-muted-foreground">{t("off.noNumber")}</p> : (
        <div role="group" aria-label={t("number.title")} className="grid gap-2">
          {page.numbers.map((one) => (
            <button key={one.id} type="button" data-crm-color-role="toggle" data-testid="whatsapp-number" aria-pressed={one.id === number} disabled={!mayManage} onClick={() => changeNumber(one.id)}
              className={cn("flex min-h-[58px] items-center gap-3 rounded-2xl border px-3.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.id === number ? "border-orange-700 bg-orange-50 dark:border-orange-400 dark:bg-orange-500/15" : "bg-card hover:border-foreground/40")}>
              <span className="min-w-0 flex-1"><b className="block font-semibold leading-tight [overflow-wrap:anywhere]">{one.phone ? phoneText(one.phone) : one.name}</b>{one.phone && <span className="block truncate text-[13.5px] text-muted-foreground">{one.name}</span>}</span>
              {one.id === number && <Check className="h-5 w-5 shrink-0 text-orange-800 dark:text-orange-300" aria-hidden />}
            </button>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">{t("number.text")}</p>
      {mayManage && <Link href="/settings/channels" className="self-start rounded text-sm font-medium text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t("number.other")}</Link>}
    </CardWidget>
  )
  // The example's due day is the sample invoice's own: the dates under the days are the ones it would be written on.
  const line = <WhenLine days={days} dueOn={page.samples.before.dueDate ?? addDays(new Date().toISOString().slice(0, 10), 3)} disabled={!mayManage} onChange={changeDays} />
  const facts = (stacked: boolean) => (
    <dl className={cn(PANEL, "grid py-1.5", !stacked && "@[760px]:grid-cols-3")} data-testid="whatsapp-facts">
      {([["price", <Coins key="i" />, t("facts.priceText", { sum: costWords(page.priceUsd, currency, words.locale) })], ["letter", <Mail key="i" />, t("facts.letterText")], ["stops", <CirclePause key="i" />, t("facts.stopsText")]] as [string, ReactNode, string][]).map(([id, icon, value]) => (
        <div key={id} className="flex items-center gap-3 px-5 py-2.5">
          <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-muted text-muted-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]">{icon}</span>
          <div className="min-w-0"><dt className="text-[13px] text-muted-foreground">{t(`facts.${id}`)}</dt><dd className="text-[14.5px] font-medium leading-snug">{value}</dd></div>
        </div>
      ))}
    </dl>
  )
  // Without one number there is nothing to pick from: the way to connect it is the button above.
  const setup = <><div className={cn("grid gap-4", page.numbers.length > 0 && "@[1010px]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]")}>{line}{page.numbers.length > 0 && numbers}</div>{facts(false)}</>

  return (
    <div className="grid gap-4 @container" data-testid="whatsapp-reminders" data-state={page.state}>
      {header}
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="whatsapp-guide-text">
          {["who", "text", "stop"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
        </section>
      )}

      {page.state === "working" ? <>
        <Month page={page} canWrite={canWrite} currency={currency} />
        <div role="tablist" aria-label={t("title")} className="inline-flex gap-1 justify-self-start rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:w-full dark:bg-muted">
          {(["messages", "settings"] as const).map((id) => (
            <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`whatsapp-tab-${id}`} aria-selected={tab === id} onClick={() => setTab(id)}
              className={cn("min-h-10 flex-auto whitespace-nowrap rounded-[10px] px-4 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", tab === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >{t(`tab.${id}`)}</button>
          ))}
        </div>
        {tab === "messages" ? <Messages page={page} canWrite={canWrite} /> : (
          <div className="grid items-start gap-4 @[1010px]:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
            <div className="grid gap-4">
              {line}{numbers}
              {page.languages.filter((one) => one.state !== "approved").map((one) => <p key={one.locale} className="rounded-2xl bg-amber-50 px-4 py-3 text-[14.5px] text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" data-testid={`language-${one.locale}`}>{t(one.state === "refused" ? "language.refused" : "language.pending", { language: t(`language.${one.locale}`) })}</p>)}
              {mayManage && (
                <section className={cn(PANEL, "grid justify-items-start gap-2 p-5")}>
                  <h2 className="text-[18px] font-bold tracking-tight">{t("switchOff.title")}</h2><p className="text-[15px] text-muted-foreground">{t("switchOff.text")}</p>
                  <Button variant="outline" className="h-11 !rounded-xl text-[15px]" disabled={busy} data-testid="whatsapp-off" onClick={() => void turn(false)}>{t("switchOff.go")}</Button>
                </section>
              )}
            </div>
            <div className="grid gap-4">
              <section className={cn(PANEL, "grid gap-3 p-5")}><h2 className="text-[18px] font-bold tracking-tight">{t("see.title")}</h2>{preview(false)}</section>
              {facts(true)}
            </div>
          </div>
        )}
      </> : <>
        <section className={HERO} data-testid="whatsapp-hero">
          <div className="grid gap-6 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,350px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,430px)] @[1010px]:p-7">
            <div className="grid content-center justify-items-start gap-2.5">
              <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="whatsapp-headline">{t(`${page.state === "no_number" ? "noNumber" : page.state}.title`)}</h2>
              <p className="max-w-[56ch] text-[#dcc9ba]">{page.state === "off" && page.numbers.length === 0 ? t("off.noNumber") : t(`${page.state === "no_number" ? "noNumber" : page.state}.text`)}</p>
              {page.state === "waiting" && <p className="max-w-[56ch] text-[#dcc9ba]">{t.rich("waiting.letters", { b: (text) => <b className="font-semibold text-[#fff8f2]">{text}</b> })}</p>}
              <div className="mt-1.5 flex w-full flex-wrap gap-2.5">
                {!mayManage ? <p className="font-medium">{t("off.admin")}</p>
                  : page.numbers.length === 0 ? <Button asChild data-crm-accent="" className="h-[50px] !rounded-2xl px-5 text-base max-[480px]:w-full"><Link href="/settings/channels" data-testid="whatsapp-connect">{t("off.connect")}</Link></Button>
                  : page.state === "off" ? (
                    <Button data-crm-accent="" className="h-[50px] !rounded-2xl px-6 text-base max-[480px]:w-full" disabled={busy || !number} data-testid="whatsapp-on" onClick={() => void turn(true)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <img src="/icons/documents/whatsapp.svg" alt="" className="h-7 w-7" />}{t("off.go")}
                    </Button>
                  ) : <button type="button" className={QUIET} disabled={busy} data-testid="whatsapp-off" onClick={() => void turn(false)}>{t("switchOff.go")}</button>}
              </div>
              {page.state === "off" && page.numbers.length > 0 && <p className="max-w-[56ch] text-sm text-[#dcc9ba]">{t("off.note")}</p>}
            </div>
            {preview(true)}
          </div>
          {page.state === "waiting" && (
            <ol className="grid grid-cols-4 gap-[3px] bg-black/20">
              {(["number", "sent", "check", "works"] as const).map((step, index) => (
                <li key={step} aria-current={index === 2 ? "step" : undefined} className={cn("-mr-[11px] flex min-h-[52px] items-center justify-center gap-2 bg-white/[0.07] py-1.5 pl-5 pr-4 text-center text-[12.5px] font-semibold leading-tight text-[#dcc9ba] [clip-path:polygon(0_0,calc(100%-14px)_0,100%_50%,calc(100%-14px)_100%,0_100%,14px_50%)] first:[clip-path:polygon(0_0,calc(100%-14px)_0,100%_50%,calc(100%-14px)_100%,0_100%)] last:mr-0 last:[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,14px_50%)] @[760px]:text-[15px]", index < 2 && "bg-[#1d5a41] text-[#d9f5e6]", index === 2 && "bg-[#ffe3cf] text-[#5a2003]")}>
                  {index < 2 && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}{t(`step.${step}`)}
                </li>
              ))}
            </ol>
          )}
        </section>
        {setup}
      </>}
    </div>
  )
}

function Seg<T extends string>({ options, value, onChange, label, dark }: { options: { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string; dark: boolean }) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex gap-1 rounded-xl p-1", dark ? "bg-white/[0.08]" : "bg-[#efebe7] dark:bg-muted")}>
      {options.map((option) => (
        <button key={option.id} type="button" data-crm-color-role="toggle" data-choice={option.id} aria-pressed={option.id === value} onClick={() => onChange(option.id)}
          className={cn("min-h-9 rounded-[9px] px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", option.id === value ? (dark ? "bg-[#fff8f1] text-[#2a1c12]" : "bg-foreground text-background") : dark ? "text-[#dcc9ba] hover:text-white" : "text-muted-foreground hover:text-foreground")}
        >{option.label}</button>
      ))}
    </div>
  )
}

function Month({ page, canWrite, currency }: { page: WhatsappPage; canWrite: boolean; currency: string }) {
  const t = useTranslations("invoiceWhatsapp.month")
  const { locale } = useInvoiceWords()
  const { month } = page
  const bars: [string, number][] = [["sent", month.sent], ["arrived", month.arrived], ["read", month.read], ["paid", month.paid]]
  return (
    <section className={HERO} data-testid="whatsapp-month">
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,350px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,430px)] @[1010px]:p-7">
        <div className="grid content-center justify-items-start gap-2">
          <p className="text-[#dcc9ba]">{t("name")}</p>
          <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="month-title">{month.sent === 0 ? t("none") : t("title", { count: month.paid })}</h2>
          <p className="max-w-[56ch] text-[#dcc9ba]">{month.sent === 0 ? t("noneText") : t("cost", { count: month.sent, sum: costWords(month.costUsd, currency, locale) })}</p>
          {canWrite && page.toRemind > 0 && <Link href="/invoices?remind=1" className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="month-remind"><Bell aria-hidden />{t("remind")}<span className="border-l border-current pl-3 text-sm">{page.toRemind}</span></Link>}
        </div>
        {month.sent > 0 && (
          <dl className="grid grid-cols-4 items-end gap-1 border-t border-white/15 pt-4 @[760px]:content-center @[760px]:gap-2 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-6 @[760px]:pt-0">
            {bars.map(([id, count], index) => (
              <div key={id} className="flex flex-col items-center gap-1.5 px-1 text-center">
                <dd className="order-1 text-[15.5px] font-semibold tabular-nums" data-testid={`month-${id}`}>{count}</dd>
                <i aria-hidden className="order-2 w-full max-w-[66px] rounded-b rounded-t-[10px]" style={{ background: COLUMN[index], height: `${8 + (Math.min(count, month.sent) / month.sent) * 100}px` }} />
                <dt className="order-3 min-h-[2.5em] text-[13px] leading-tight text-[#dcc9ba]">{t(id)}</dt>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  )
}

function Messages({ page, canWrite }: { page: WhatsappPage; canWrite: boolean }) {
  const t = useTranslations("invoiceWhatsapp")
  const { t: board, money, day, locale, refusal } = useInvoiceWords()
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const turn = async (row: PageRow) => {
    const off = skipped.has(row.id)
    setBusy(row.id)
    try {
      await askInvoices(`/api/v1/invoices/${row.id}/reminder-plan`, "POST", { act: off ? "unskip" : "skip", day: row.day })
      setSkipped((before) => { const next = new Set(before); if (off) next.delete(row.id); else next.add(row.id); return next })
    } catch (error) { toast.error(refusal(error)) } finally { setBusy(null) }
  }
  const late = (row: PageRow) => ((row.late ?? 0) > 0 ? board("state.late", { days: row.late! }) : row.late === null ? board("state.noDay") : row.late === 0 ? board("state.today") : board("state.left", { days: -row.late }))
  const line = (row: PageRow, index: number, under: ReactNode, state: { tone: string; title: string; sub: string }, action: ReactNode) => (
    <div key={row.id} className={rowClass(index === 0)} data-testid="whatsapp-row" data-invoice={row.id}>
      <Face name={row.customer} />
      <Link href={`/invoices/${row.id}`} className="group min-w-[33%] flex-1 basis-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <b className="block text-[15.5px] font-semibold leading-snug underline-offset-4 group-hover:underline [overflow-wrap:anywhere]">{row.customer ?? board("noCustomer")}</b>{under}
      </Link>
      <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none">
        <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", state.tone)}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b>
        <span className="block text-[13.5px] leading-snug text-muted-foreground">{state.sub}</span>
      </div>
      <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(row.balance, row.currency)}</b><span className="block text-[13px] text-muted-foreground">{row.number}</span></div>
      {action}
    </div>
  )
  const who = (row: PageRow) => <span className="block text-[13.5px] leading-snug text-muted-foreground">{[row.person, phoneText(row.phone)].filter(Boolean).join(", ")}</span>
  const group = (id: string, title: string, count: number, rows: ReactNode[], text?: string) => rows.length > 0 && (
    <div key={id} data-testid={`whatsapp-${id}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pb-1.5 pt-4 @[760px]:px-3.5"><h2 className="text-[17px] font-bold tracking-tight">{title}</h2><span className="text-[14.5px] font-medium text-muted-foreground tabular-nums">{t("count", { count })}</span>{text && <p className="basis-full text-sm text-muted-foreground">{text}</p>}</div>
      {rows}
      {count > rows.length && <p className="px-3.5 pt-1.5 text-sm text-muted-foreground">{t("more", { count: count - rows.length })}</p>}
    </div>
  )
  const going = (row: PageRow, index: number) => {
    const off = skipped.has(row.id)
    const step = row.day! < 0 ? board("plan.before", { days: -row.day! }) : row.day === 0 ? board("plan.onDay") : board("plan.after", { days: row.day! })
    return line(row, index, who(row), off ? { tone: "text-muted-foreground", title: t("skipped"), sub: t("skippedBy") } : { tone: "text-amber-800 dark:text-amber-300", title: step, sub: row.way === "email" ? `${t("byLetter", { day: day(row.on) })}${row.why ? `: ${t(`why.${row.why}`)}` : ""}` : day(row.on) },
      canWrite ? <Button variant="outline" className={ROW_BUTTON} disabled={busy === row.id} data-testid="row-skip" onClick={() => void turn(row)}>{t(off ? "unskip" : "skip")}</Button> : <span className="hidden @[760px]:block" />)
  }
  const groups = [
    group("answered", t("answered.title"), page.answered.length, page.answered.map((row, index) => line(row, index,
      <span className="block text-[14.5px] leading-snug [overflow-wrap:anywhere]">{row.reply?.text ? `«${row.reply.text}»` : t("answered.hidden")}</span>,
      { tone: (row.late ?? 0) > 0 ? "text-red-700 dark:text-red-400" : "text-amber-800 dark:text-amber-300", title: late(row), sub: row.reply ? formatDateTime(row.reply.at, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "" },
      row.reply?.conversationId ? <Button asChild variant="outline" className={cn(ROW_BUTTON, "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300")}><Link href={`/inbox?conversation=${encodeURIComponent(row.reply.conversationId)}`} data-testid="row-answer"><MessageCircle aria-hidden />{t("answered.reply")}</Link></Button>
        : <Button asChild variant="outline" className={ROW_BUTTON}><Link href={`/invoices/${row.id}`}>{t("open")}</Link></Button>)), t("answered.text")),
    group("today", t("today"), page.todayCount, page.today.map(going)),
    group("next", t("next"), page.nextCount, page.next.map(going)),
    group("letters", t("letters.title"), page.letters.length, page.letters.map((row, index) => line(row, index, who(row),
      { tone: row.way === "email" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400", title: t(row.way === "email" ? "letters.went" : "letters.none"), sub: row.why ? t(`why.${row.why}`) : "" },
      <Button asChild variant="outline" className={ROW_BUTTON}><Link href={`/invoices/${row.id}`}>{t("open")}</Link></Button>))),
  ]
  return <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-testid="whatsapp-messages">{groups.some(Boolean) ? groups : <p className="px-4 py-10 text-center text-muted-foreground">{t("nothing")}</p>}</section>
}
