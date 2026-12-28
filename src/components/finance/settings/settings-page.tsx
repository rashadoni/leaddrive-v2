"use client"

/**
 * «Maliyyə parametrləri» (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй»): the invoice is changed on its
 * own sheet, the letter in the letter itself, and what «Finance» tells of goes where it is pressed to go. One page instead
 * of the two of the settings; both of their addresses lead here.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { CircleHelp } from "lucide-react"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { HelpButton } from "@/components/help/help-button"
import { PANEL, sumText } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import type { SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { askSettings, Go, SETTINGS_API, SETTINGS_PATH, useSettingsWords } from "./kit"
import { InvoiceTab } from "./invoice-tab"
import { LetterTab } from "./letter-tab"
import { NoticesTab } from "./notices-tab"

const TABS = ["invoice", "letter", "notices"] as const
type Tab = (typeof TABS)[number]
const tabOf = (value: string | null): Tab => (TABS as readonly (string | null)[]).includes(value) ? (value as Tab) : "invoice"

export function FinanceSettings() {
  const { t } = useSettingsWords()
  const params = useSearchParams()
  const [tab, setTab] = useState<Tab>(() => tabOf(params?.get("tab") ?? null))
  const [guide, setGuide] = useState(false)
  const [data, setData] = useState<FinanceSettingsData | null>(null)
  const [failed, setFailed] = useState(false)
  const [language, setLanguage] = useState<SheetLanguage | null>(null)
  const dirty = useRef<Partial<Record<Tab, boolean>>>({})
  const guard = useLeaveGuard(() => Object.values(dirty.current).some(Boolean))
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try { const next = await askSettings<FinanceSettingsData>(SETTINGS_API); if (mine === asked.current) { setData(next); setFailed(false) } } catch { if (mine === asked.current) setFailed(true) }
  }, [])
  useEffect(() => { void read() }, [read])
  const named = tabOf(params?.get("tab") ?? null)
  useEffect(() => { setTab(named) }, [named])
  const go = (next: Tab) => { setTab(next); window.history.pushState(null, "", next === "invoice" ? SETTINGS_PATH : `${SETTINGS_PATH}?tab=${next}`) }
  const invoiceDirty = useCallback((is: boolean) => { dirty.current.invoice = is }, [])
  const letterDirty = useCallback((is: boolean) => { dirty.current.letter = is }, [])
  const looked = language ?? data?.language ?? "az"

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="finance-settings">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight @max-[620px]:basis-full">{t("title")}<HelpButton slug="finance-settings" variant="label" /></h1>
        <div role="tablist" aria-label={t("title")} className="mr-auto flex rounded-[14px] bg-muted p-1 @max-[480px]:grid @max-[480px]:w-full @max-[480px]:grid-cols-3">
          {TABS.map((one) => <button key={one} type="button" role="tab" id={`tab-${one}`} aria-selected={tab === one} aria-controls={`panel-${one}`} data-crm-color-role="toggle" data-testid={`tab-${one}`} onClick={() => go(one)} className={cn("min-h-10 rounded-[10px] px-4 text-[15px] font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @max-[480px]:px-1.5 @max-[480px]:text-[14px]", tab === one && "bg-card text-foreground shadow-sm")}>{t(`tab.${one}`)}</button>)}
        </div>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" aria-expanded={guide} data-testid="settings-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
      </header>
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="settings-guide-text">
          {["old", "contracts", "who"].map((one) => <p key={one} className="text-[15px]"><b className="block font-semibold">{t(`guide.${one}`)}</b><span className="text-muted-foreground">{t(`guide.${one}Text`)}</span></p>)}
        </section>
      )}
      {failed && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" onClick={() => void read()}>{t("again")}</Button></p>}
      {!data && !failed && <div role="status" aria-label={t("loading")} className="h-[640px] animate-pulse rounded-3xl bg-[#3b2719]/80" />}
      {data && <>
        {/* What is being written on a tab outlives a look at another. */}
        <div role="tabpanel" id="panel-invoice" aria-labelledby="tab-invoice" hidden={tab !== "invoice"}><InvoiceTab data={data} language={looked} onLanguage={setLanguage} onSaved={read} onDirty={invoiceDirty} /></div>
        <div role="tabpanel" id="panel-letter" aria-labelledby="tab-letter" hidden={tab !== "letter"}><LetterTab data={data} language={looked} onLanguage={setLanguage} onSaved={read} onDirty={letterDirty} /></div>
        <div role="tabpanel" id="panel-notices" aria-labelledby="tab-notices" hidden={tab !== "notices"}><NoticesTab data={data} onSaved={read} /></div>
        {!data.empty && <Elsewhere data={data} />}
      </>}
      <LeaveGuardDialog guard={guard} title={t("leave.title")} description={t("leave.text")} confirmLabel={t("leave.yes")} />
    </div>
  )
}

/** What belongs to the same subject and is changed on a screen of its own: how it stands, and the way there. */
function Elsewhere({ data }: { data: FinanceSettingsData }) {
  const { t, locale } = useSettingsWords()
  const { reminders, consent, mail } = data.elsewhere
  const days = reminders.days.map((day) => (day === 0 ? t("elsewhere.onDay") : t(day < 0 ? "elsewhere.before" : "elsewhere.after", { days: Math.abs(day) }))).join(", ")
  const tiles = [
    { id: "reminders", href: "/invoices/whatsapp", icon: "/icons/documents/whatsapp.svg", text: reminders.on ? t("elsewhere.remindersOn", { when: days }) : t("elsewhere.remindersOff") },
    { id: "consent", href: "/finance/pay", icon: "/icons/accounting/pay.svg", text: consent === null ? t("elsewhere.consentNone") : consent === 0 ? t("elsewhere.consentAll") : t("elsewhere.consentFrom", { sum: sumText(consent, data.invoice.currency, locale).replace(/[.,]00(?=\u00a0)/, "") }) },
    ...(data.may.invoice ? [{ id: "mail", href: "/settings/smtp-settings", icon: "/icons/documents/mail.svg", text: t(`elsewhere.mail_${mail}`) }] : []),
  ]
  return (
    <section className="grid gap-2.5" data-testid="settings-elsewhere">
      <h2 className="px-1 text-[17px] font-bold tracking-tight">{t("elsewhere.title")}</h2>
      <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3 @[640px]:grid-cols-2", tiles.length === 3 && "@[1010px]:grid-cols-3")}>
        {tiles.map((one, index) => (
          <Link key={one.id} href={one.href} data-testid={`elsewhere-${one.id}`} className={cn(PANEL, "grid grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-3 !rounded-[18px] px-4 py-3.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", tiles.length === 3 && index === 2 && "@[640px]:@max-[1009px]:col-span-2")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={one.icon} alt="" className="h-10 w-10" />
            <span className="min-w-0"><b className="block font-semibold leading-snug">{t(`elsewhere.${one.id}`)}</b><small className="block text-[13.5px] leading-snug text-muted-foreground">{one.text}</small></span><Go />
          </Link>
        ))}
      </div>
    </section>
  )
}
