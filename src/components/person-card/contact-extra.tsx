"use client"

/** What is looked at now and then: contracts, the identity document, the website, activity, what to offer. One opens at a time. */
import { useEffect, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { PersonDocumentPanel } from "@/components/contacts/person-document-panel"
import { ContactWebActivity } from "@/components/contacts/contact-web-activity"
import { PartyContracts, usePartyContracts } from "@/components/contracts/company-contracts"
import { formatDate } from "@/lib/format-date"
import { useCategoryLabel, useDavinciReason } from "@/lib/status-labels"
import { cn } from "@/lib/utils"
import { cardAmount, showBlock } from "./kit"

type PartId = "contracts" | "document" | "engagement" | "web" | "products" | "risk"

export function ContactExtra({ contactId, contactName, orgId, open: first, mayAi }: { contactId: string; contactName: string; orgId?: string; /** `?tab=contracts` opens the part it names. */ open?: string | null; mayAi: boolean }) {
  const t = useTranslations("personCard")
  const { rows, available } = usePartyContracts({ kind: "contact", id: contactId })
  const [open, setOpen] = useState<PartId | null>(null)
  useEffect(() => { if (first === "contracts" && available) { setOpen("contracts"); showBlock("extra") } }, [first, available])
  const parts: Array<{ id: PartId; label: string; count?: number }> = [
    ...(available ? [{ id: "contracts" as const, label: t("extra.contracts"), count: rows?.length ?? 0 }] : []),
    { id: "document", label: t("extra.document") },
    { id: "engagement", label: t("extra.engagement") },
    { id: "web", label: t("extra.web") },
    { id: "products", label: t("extra.products") },
    ...(mayAi ? [{ id: "risk" as const, label: t("extra.risk") }] : []),
  ]
  const body: Record<PartId, () => ReactNode> = {
    contracts: () => <PartyContracts party={{ kind: "contact", id: contactId }} rows={rows} />,
    document: () => <PersonDocumentPanel contactId={contactId} contactName={contactName} />,
    engagement: () => <Engagement contactId={contactId} />,
    web: () => <ContactWebActivity contactId={contactId} orgId={orgId} />,
    products: () => <Products contactId={contactId} />,
    risk: () => <AdvisorRecordWidget entityType="contact" entityId={contactId} orgId={orgId} title={t("extra.risk")} />,
  }
  return (
    <section id="card-extra" data-testid="card-extra" className="flex scroll-mt-24 flex-col gap-3">
      <h2 className="text-lg font-bold">{t("extra.title")}</h2>
      <div className="flex flex-wrap gap-2">
        {parts.map((part) => (
          <button
            key={part.id} type="button" data-crm-color-role="toggle" data-testid={`card-extra-${part.id}`} aria-expanded={open === part.id} onClick={() => setOpen(open === part.id ? null : part.id)}
            className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", open === part.id ? "border-foreground bg-foreground text-background" : "bg-card hover:border-foreground/30 hover:bg-muted/50")}
          >{part.label}{part.count ? <span className="tabular-nums opacity-75">{part.count}</span> : null}<ChevronDown aria-hidden className={cn("h-4 w-4 transition-transform", open === part.id && "rotate-180")} /></button>
        ))}
      </div>
      {open && <div data-testid="card-extra-open" className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">{body[open]()}</div>}
    </section>
  )
}

interface EngagementData { activities: Record<"calls" | "emails" | "meetings" | "notes" | "tasks", number>; email: { sent: number; openRate: number; clickRate: number }; lastActivity: { subject: string | null; date: string } | null }

function Engagement({ contactId }: { contactId: string }) {
  const t = useTranslations("contacts")
  const tc = useTranslations("common")
  const locale = useLocale()
  const [data, setData] = useState<EngagementData | null | undefined>(undefined)
  useEffect(() => {
    let stale = false
    fetch(`/api/v1/contacts/${contactId}/engagement`).then((res) => res.json()).then((body) => { if (!stale) setData(body.success ? body.data : null) }).catch(() => { if (!stale) setData(null) })
    return () => { stale = true }
  }, [contactId])
  if (data === undefined) return <Loader2 aria-hidden className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
  if (data === null) return <p className="text-[15px] text-muted-foreground">{t("noEngagementData")}</p>
  const figures: Array<[string, ReactNode]> = [
    [t("statCalls"), data.activities.calls], [t("statEmails"), data.activities.emails], [t("statMeetings"), data.activities.meetings], [t("statNotes"), data.activities.notes], [t("statTasks"), data.activities.tasks],
    ...(data.email.sent > 0 ? [[tc("sent"), data.email.sent], [t("openRate"), `${data.email.openRate}%`], [t("clickRate"), `${data.email.clickRate}%`]] as Array<[string, ReactNode]> : []),
  ]
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 @[640px]:grid-cols-4 @[1060px]:grid-cols-5">{figures.map(([label, value]) => <div key={label}><dd className="text-2xl font-bold tabular-nums">{value}</dd><dt className="text-sm text-muted-foreground">{label}</dt></div>)}</dl>
      {data.lastActivity && <p className="text-sm text-muted-foreground">{t("lastActivity")}: {[data.lastActivity.subject, formatDate(data.lastActivity.date, locale)].filter(Boolean).join(", ")}</p>}
    </div>
  )
}

interface Recommendation { productId: string; name: string; category: string; score: number; description?: string; reasonKey?: string; company?: string; reason: string; price?: number; currency?: string }

function Products({ contactId }: { contactId: string }) {
  const t = useTranslations("contacts")
  const locale = useLocale()
  const reason = useDavinciReason()
  const category = useCategoryLabel("products", ["service", "product", "addon", "consulting"])
  const [rows, setRows] = useState<Recommendation[] | null>(null)
  useEffect(() => {
    let stale = false
    fetch("/api/v1/ai/recommend", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contactId }) })
      .then((res) => res.json()).then((body) => { if (!stale) setRows(body.success ? body.data.recommendations || [] : []) }).catch(() => { if (!stale) setRows([]) })
    return () => { stale = true }
  }, [contactId])
  if (rows === null) return <p role="status" className="flex items-center gap-2 text-[15px] text-muted-foreground"><Loader2 aria-hidden className="h-4 w-4 animate-spin" />{t("loadingRecommendations")}</p>
  if (rows.length === 0) return <p className="text-[15px] text-muted-foreground">{t("noProductsForRecommendation")} {t("addProductsHint")}</p>
  return (
    <ul className="flex flex-col divide-y">
      {rows.map((row) => (
        <li key={row.productId} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-[1_1_260px]">
            <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{row.name}<Badge variant="outline">{category(row.category)}</Badge></span>
            {row.description && <span className="block text-sm leading-snug text-muted-foreground">{row.description}</span>}
            <span className="block text-sm leading-snug text-muted-foreground">{reason(row.reasonKey, row.company, row.reason)}</span>
          </span>
          <span className="shrink-0 text-right">
            {typeof row.price === "number" && <span className="block font-semibold tabular-nums">{cardAmount(row.price, row.currency || "AZN", locale)}</span>}
            <span className="text-sm text-muted-foreground">{t("matchScore", { score: row.score })}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
