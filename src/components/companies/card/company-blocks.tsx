"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Globe, Handshake, Loader2, Mail, MapPin, MessageSquare, NotebookPen, Phone, Plus, TicketCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ClickToCallButton } from "@/components/call-widget"
import { BrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { useDealChangeWords } from "@/components/deals/deal-change-words"
import { PANEL, phoneText } from "@/components/invoices/board/kit"
import { Row } from "@/components/campaigns/card/campaign-blocks"
import { numText } from "@/components/campaigns/card/model"
import { channelName } from "@/components/person-card/kit"
import { Block, useCardDays } from "@/components/tasks/card/kit"
import { CompanyActivityNote } from "@/components/companies/company-activity-note"
import { BANK_FIELDS } from "@/lib/companies/bank-requisites"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { useStageLabel } from "@/lib/status-labels"
import { cn } from "@/lib/utils"
import { callLength, callStatusKey, changeOf, siteHref, type CardDeal, type TimelineEntry } from "./model"

const WAIT = <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground motion-reduce:animate-none" /></div>

function Failed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("companies.card")
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" data-testid="company-read-failed">
      {t("readFailed")}<Button type="button" variant="outline" className="h-11" onClick={onRetry}>{t("retry")}</Button>
    </div>
  )
}

/** Under the band on every tab: how to reach the company. A field this role may not see is not named. */
export function CompanyReach({ company, isVisible, mayCall, onEdit }: {
  company: { id: string; name: string; phone: string | null; email: string | null; website: string | null; address: string | null; city: string | null; country: string | null }
  isVisible: (field: string) => boolean
  mayCall: boolean
  /** Null — may not change the company. */
  onEdit: (() => void) | null
}) {
  const t = useTranslations("companies.card")
  const phone = isVisible("phone") ? company.phone : null
  const email = isVisible("email") ? company.email : null
  const website = isVisible("website") ? company.website : null
  const place = [isVisible("city") && company.city, isVisible("country") && company.country].filter(Boolean).join(", ")
  const item = "flex min-h-11 min-w-0 items-center gap-2.5"
  const icon = "h-4 w-4 shrink-0 text-muted-foreground"
  const site = website ? siteHref(website) : null
  const siteText = website?.replace(/^https?:\/\//i, "").replace(/\/$/, "")
  if (!phone && !email && !website && !place && !onEdit) return null
  return (
    <section className={cn(PANEL, "flex flex-wrap items-center gap-x-7 gap-y-1 px-4 py-2 text-[15px] @[640px]:px-5")} data-testid="company-reach">
      {phone && (
        <div className={cn(item, "flex-wrap gap-y-1")}>
          <Phone className={icon} aria-hidden /><a href={`tel:${phone}`} className="font-semibold tabular-nums hover:underline">{phoneText(phone)}</a>
          <ClickToCallButton phone={phone} companyId={company.id} contactName={company.name} className="h-11 w-11" />
          {/* A call in the browser is the one «Söhbət analitikası» records; it renders nothing where browser calls are not on. */}
          {mayCall && <BrowserCallAction companyId={company.id} phone={phone} />}
        </div>
      )}
      {email && <div className={item}><Mail className={icon} aria-hidden /><a href={`mailto:${email}`} className="min-w-0 hover:underline [overflow-wrap:anywhere]">{email}</a></div>}
      {website && (
        <div className={item}>
          <Globe className={icon} aria-hidden />
          {site ? <a href={site} target="_blank" rel="noopener noreferrer" className="min-w-0 text-primary hover:underline [overflow-wrap:anywhere]">{siteText}</a> : <span className="min-w-0 [overflow-wrap:anywhere]">{website}</span>}
        </div>
      )}
      {place && <div className={item}><MapPin className={icon} aria-hidden /><span>{place}</span></div>}
      {!phone && !email && onEdit && (
        <div className={cn(item, "flex-wrap text-muted-foreground")}>
          {t("noReach")}<button type="button" onClick={onEdit} data-testid="company-reach-add" className="min-h-11 font-semibold text-primary hover:underline">{t("addReach")}</button>
        </div>
      )}
    </section>
  )
}

export interface AboutCompany {
  description: string | null; voen: string | null; director: string | null; address: string | null; industry: string | null; country: string | null
  employeeCount: number | null; annualRevenue: number | null; creditLimit: number | null; creditCurrency: string | null; status: string; category: string
  manager?: { id: string; name: string | null } | null
  slaPolicy?: { id: string; name: string } | null
  bankName?: string | null; bankCode?: string | null; bankSwift?: string | null; bankAccount?: string | null; bankVoen?: string | null; bankCorrAccount?: string | null
}

/** Who the company is on paper. Only what is filled in: a column of «—» says nothing. */
export function CompanyAbout({ company, status, category, currency, mayWrite, isVisible }: {
  company: AboutCompany; status: string; category: string | null; currency: string | null; mayWrite: boolean; isVisible: (field: string) => boolean
}) {
  const t = useTranslations("companies.card")
  const tl = useTranslations("companies")
  const tc = useTranslations("common")
  const tv = useTranslations("companyVoen")
  const tb = useTranslations("companyBank")
  const locale = useLocale()
  const seen = <T,>(field: string, value: T | null | undefined): T | null => (isVisible(field) && value ? value : null)
  const revenue = seen("annualRevenue", company.annualRevenue)
  const rows: [string, string, ReactNode][] = [
    ["voen", "VÖEN", seen("voen", company.voen)],
    ["director", tv("director"), seen("director", company.director)],
    ["address", tc("address"), seen("address", company.address)],
    ["industry", tc("industry"), seen("industry", company.industry)],
    ["country", tc("country"), seen("country", company.country)],
    ["employees", tc("employees"), seen("employeeCount", company.employeeCount)],
    ["revenue", tc("annualRevenue"), revenue ? `${numText(Number(revenue), locale, 2)} ${currency ?? ""}`.trim() : null],
  ]
  const work: [string, string, ReactNode][] = [
    ["manager", t("manager"), company.manager?.name],
    ["status", tc("status"), status],
    ["category", tl("categoryFilter"), category],
    // What the company may owe and how fast it is answered: for those who also see it in the form.
    ["sla", t("sla"), mayWrite ? company.slaPolicy?.name : null],
    ["credit", t("credit"), mayWrite && company.creditLimit != null ? `${numText(Number(company.creditLimit), locale, 2)} ${company.creditCurrency || (currency ?? "")}`.trim() : null],
  ]
  const bank: [string, string, ReactNode][] = BANK_FIELDS.map((field) => [field, tb(field), company[field]])
  const list = (items: [string, string, ReactNode][]) => items.filter(([, , value]) => value).map(([key, label, value]) => <Row key={key} label={label} testId={`company-row-${key}`}>{value}</Row>)
  const paper = list(rows), bankRows = list(bank)
  const description = seen("description", company.description)
  return (
    <Block title={tl("about")} testId="company-about">
      {description && <p className="mb-2 whitespace-pre-line [overflow-wrap:anywhere]">{description}</p>}
      {paper.length > 0 && <div className="border-b pb-2 mb-2">{paper}</div>}
      <div>{list(work)}</div>
      {bankRows.length > 0 && <div className="mt-2 border-t pt-2"><h3 className="py-1 font-semibold">{tb("title")}</h3>{bankRows}</div>}
    </Block>
  )
}

const STAGE_COLORS: Record<string, string> = {
  LEAD: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200",
  QUALIFIED: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  PROPOSAL: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  NEGOTIATION: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
  WON: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200",
  LOST: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
}
function Stage({ stage }: { stage: string }) {
  const stageLabel = useStageLabel()
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-semibold", STAGE_COLORS[canonicalDealStage(stage)] ?? "bg-muted text-foreground")}>{stageLabel(stage)}</span>
}

/** The company's deals: open ones on the overview, all of them on their tab. */
export function CompanyDeals({ title, deals, onNew, side, testId }: { title: string; deals: CardDeal[]; onNew: (() => void) | null; side?: ReactNode; testId?: string }) {
  const t = useTranslations("companies")
  const locale = useLocale()
  const { day } = useCardDays()
  return (
    <Block title={title} testId={testId} side={side ?? (onNew && <Button className="h-11" onClick={onNew} data-testid="company-new-deal"><Plus className="mr-1.5 h-4 w-4" />{t("newDeal")}</Button>)}>
      {deals.length === 0 ? <p className="text-muted-foreground">{t("noDeals")}</p> : (
        <ul className="-mx-2">
          {deals.map((deal) => (
            <li key={deal.id}>
              <Link href={`/deals/${deal.id}`} data-testid="company-deal" className="flex min-h-14 items-center justify-between gap-4 rounded-xl px-2 py-2 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="font-semibold leading-snug [overflow-wrap:anywhere]">{deal.name}</span>
                  <span><Stage stage={deal.stage} /></span>
                </span>
                <span className="grid shrink-0 text-right">
                  <span className="font-bold tabular-nums">{Number(deal.valueAmount) > 0 ? `${numText(Number(deal.valueAmount), locale, 2)} ${deal.currency}` : "—"}</span>
                  <span className="text-[13px] text-muted-foreground">{day(deal.createdAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}

const TICKET_STATUS: Record<string, string> = { new: "statusNew", open: "statusOpen", in_progress: "statusInProgress", waiting: "statusWaiting", resolved: "statusResolved", closed: "statusClosed" }

/** An entry of the history in the reader's words: the server names calls, letters and statuses in English. */
function useEntryWords(deals: CardDeal[]) {
  const t = useTranslations("companies.card")
  const kind = useTranslations("personCard.feed.kind")
  const types = useTranslations("companyActivity.types")
  const tickets = useTranslations("tickets")
  const call = useTranslations("voip.statusLabels")
  const dealChangeWords = useDealChangeWords()
  const locale = useLocale()
  return (entry: TimelineEntry): { title: string; sub: string } => {
    const meta = entry.meta ?? {}, inbound = meta.direction === "inbound"
    const said = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ")
    if (entry.type === "call") {
      const way = t(inbound ? "callIn" : "callOut")
      const number = entry.title === "Call" ? null : phoneText(entry.title)
      return { title: way, sub: said(number, meta.status && call(callStatusKey(meta.status)), callLength(meta.duration)) }
    }
    if (entry.type === "email") return { title: entry.title === "Email" ? kind(inbound ? "emailIn" : "emailOut") : entry.title, sub: kind(inbound ? "emailIn" : "emailOut") }
    if (entry.type === "message") {
      const way = kind(inbound ? "messageIn" : "messageOut", { channel: channelName(meta.channel) || t("message") })
      return entry.title === meta.channel || entry.title === "Message" ? { title: way, sub: "" } : { title: entry.title, sub: way }
    }
    if (entry.type === "ticket") return { title: entry.title, sub: said(t("ticket"), meta.status && (TICKET_STATUS[meta.status] ? tickets(TICKET_STATUS[meta.status]) : meta.status)) }
    if (entry.type === "deal") {
      const deal = deals.find((one) => one.id === entry.id)
      return { title: entry.title, sub: said(t("deal"), deal ? Number(deal.valueAmount) > 0 && `${numText(Number(deal.valueAmount), locale, 2)} ${deal.currency}` : entry.subtitle) }
    }
    const change = changeOf(entry)
    const type = meta.activityType ?? ""
    const word = ["note", "call", "email", "meeting"].includes(type) ? types(type) : type === "task" ? t("task") : t("entry")
    if (change) return { title: dealChangeWords(change) ?? entry.title, sub: "" }
    return entry.title === type ? { title: word, sub: entry.subtitle ?? "" } : { title: entry.title, sub: said(word, entry.subtitle) }
  }
}

const TINT = {
  deal: "bg-[#ffe3cf] text-[#8a3503] dark:bg-[#4a2510] dark:text-[#ffcfae]", ticket: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  call: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200", email: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  message: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200", activity: "bg-muted text-foreground",
} as const
const ICON = { deal: Handshake, ticket: TicketCheck, call: Phone, email: Mail, message: MessageSquare, activity: NotebookPen } as const

export function CompanyEntries({ entries, deals }: { entries: TimelineEntry[]; deals: CardDeal[] }) {
  const words = useEntryWords(deals)
  const { moment } = useCardDays()
  return (
    <ul className="-mx-2">
      {entries.map((entry) => {
        const { title, sub } = words(entry), Icon = ICON[entry.type]
        const href = entry.type === "deal" ? `/deals/${entry.id}` : entry.type === "ticket" ? `/tickets/${entry.id}` : null
        const body = <>
          <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", TINT[entry.type])}><Icon className="h-4 w-4" /></span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-semibold leading-snug [overflow-wrap:anywhere]">{title}</span>
            {(sub || entry.meta?.stage) && <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{sub}{entry.meta?.stage && <Stage stage={entry.meta.stage} />}</span>}
          </span>
          <span className="shrink-0 pt-0.5 text-right text-[13px] text-muted-foreground max-[480px]:max-w-[5.5rem]">{moment(entry.date)}</span>
        </>
        const row = "flex min-h-12 items-start gap-3 rounded-xl px-2 py-2"
        return (
          <li key={`${entry.type}-${entry.id}`} data-testid="company-entry" data-type={entry.type}>
            {href ? <Link href={href} className={cn(row, "hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{body}</Link> : <div className={row}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}

/** What happened with the company, newest first. `timeline` null — being read. */
export function CompanyHistory({ companyId, orgId, timeline, failed, deals, mayRecord, noteOpen, onNoteOpen, onSaved, onRetry, first, onAll }: {
  companyId: string; orgId?: string; timeline: TimelineEntry[] | null; failed: boolean; deals: CardDeal[]
  mayRecord: boolean; noteOpen: boolean; onNoteOpen: (open: boolean) => void; onSaved: () => void | Promise<void>; onRetry: () => void
  /** On the overview: only so many, and the way to all of them. */
  first?: number; onAll?: () => void
}) {
  const t = useTranslations("companies.card")
  const shown = first ? timeline?.slice(0, first) : timeline
  return (
    <Block
      title={t(first ? "lastEntries" : "history")} testId={first ? "company-last-entries" : "company-history"}
      side={first ? (timeline && timeline.length > first ? <button type="button" onClick={onAll} className="min-h-11 shrink-0 font-semibold text-primary hover:underline">{t("showAll")}</button> : undefined)
        : mayRecord && !noteOpen ? <CompanyActivityNote companyId={companyId} orgId={orgId} onSaved={onSaved} open={false} onOpenChange={onNoteOpen} /> : undefined}
    >
      {!first && mayRecord && noteOpen && <div className="mb-4"><CompanyActivityNote companyId={companyId} orgId={orgId} onSaved={onSaved} open onOpenChange={onNoteOpen} /></div>}
      {failed ? <Failed onRetry={onRetry} /> : !shown ? WAIT : shown.length === 0 ? <p className="text-muted-foreground">{t("emptyHistory")}</p> : <CompanyEntries entries={shown} deals={deals} />}
    </Block>
  )
}

export interface CardCall { id: string; createdAt: string; direction: string | null; duration: number | null; status: string | null; contact?: { fullName: string | null } | null }

export function CompanyCalls({ calls, problem, onRetry }: { calls: CardCall[] | null; problem: "failed" | "closed" | null; onRetry: () => void }) {
  const t = useTranslations("companies")
  const tk = useTranslations("companies.card")
  const status = useTranslations("voip.statusLabels")
  const { moment } = useCardDays()
  return (
    <Block title={t("callHistory")} testId="company-calls">
      {problem === "closed" ? <p className="text-muted-foreground" data-testid="company-calls-closed">{tk("callsClosed")}</p> : problem ? <Failed onRetry={onRetry} /> : calls === null ? WAIT : calls.length === 0 ? <p className="text-muted-foreground">{t("noCalls")}</p> : (
        <ul className="-mx-2">
          {calls.map((call) => {
            const key = callStatusKey(call.status), missed = key === "noAnswer" || key === "failed" || key === "busy"
            return (
              <li key={call.id} data-testid="company-call" className="flex min-h-12 items-start gap-3 px-2 py-2">
                <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", missed ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200" : TINT.call)}><Phone className="h-4 w-4" /></span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="font-semibold leading-snug">{tk(call.direction === "inbound" ? "callIn" : "callOut")}</span>
                  <span className="text-sm text-muted-foreground">
                    <span className={cn(missed && "text-red-700 dark:text-red-400")}>{status(key)}</span>
                    {callLength(call.duration) && ` · ${callLength(call.duration)}`}
                    {call.contact?.fullName && ` · ${call.contact.fullName}`}
                  </span>
                </span>
                <span className="shrink-0 pt-0.5 text-right text-[13px] text-muted-foreground max-[480px]:max-w-[5.5rem]">{moment(call.createdAt)}</span>
              </li>
            )
          })}
        </ul>
      )}
    </Block>
  )
}
