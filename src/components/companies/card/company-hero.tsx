"use client"

/** The dark band of a company: how things stand with it, what to do now, the money of its open deals. */
import type { ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Building2, FileText, Handshake, NotebookPen, Plus, UserPlus } from "lucide-react"
import { HERO, LIGHT, QUIET } from "@/components/invoices/board/kit"
import { useCardDays } from "@/components/tasks/card/kit"
import { numText } from "@/components/campaigns/card/model"
import { pipelineText } from "@/lib/companies/pipeline-text"
import { useStageLabel } from "@/lib/status-labels"
import { cn } from "@/lib/utils"
import { isOpenDeal, type CardDeal, type CompanyAct, type CompanyGroup } from "./model"

export function CompanyHero({ name, about, group, acts, deals, contacts, contracts, last, createdAt, onAct }: {
  name: string
  about: string
  group: CompanyGroup
  acts: CompanyAct[]
  deals: CardDeal[]
  contacts: number
  /** Contracts in force; null — this person does not see contracts. */
  contracts: number | null
  /** The newest entry of the history; undefined — not read (yet). */
  last: string | null | undefined
  createdAt: string
  onAct: (act: CompanyAct) => void
}) {
  const t = useTranslations("companies.card")
  const tc = useTranslations("companies")
  const locale = useLocale()
  const stageLabel = useStageLabel()
  const { day, moment } = useCardDays()
  const open = deals.filter(isOpenDeal)
  const single = open.length === 1 ? open[0] : null
  const money = pipelineText(open, (amount) => numText(amount, locale, 2))
  const priced = open.some((deal) => Number(deal.valueAmount) > 0)

  const sub = group === "quiet" ? t("quietText", { when: last ? day(last) : "" })
    : group === "deals" ? (single ? t("dealText", { name: single.name, stage: stageLabel(single.stage) }) : last === null ? t("nothingWritten") : t("dealsText"))
    : t(`${group}Text`)

  const LOOK: Record<CompanyAct, { icon: ReactNode; label: string; testId: string }> = {
    deals: { icon: <Handshake aria-hidden />, label: t(single ? "openDeal" : "showDeals"), testId: "company-act-deals" },
    person: { icon: <UserPlus aria-hidden />, label: tc("actions.addContact"), testId: "company-act-person" },
    deal: { icon: <Plus aria-hidden />, label: tc("newDeal"), testId: "company-action-deal" },
    contract: { icon: <FileText aria-hidden />, label: tc("actions.newContract"), testId: "company-action-contract" },
    record: { icon: <NotebookPen aria-hidden />, label: t("record"), testId: "company-act-record" },
  }
  const quiet = cn(QUIET, "whitespace-nowrap max-[480px]:flex-1 max-[480px]:gap-1.5 max-[480px]:px-2 max-[480px]:text-[14px]")
  const figures: { key: string; label: string; value: string }[] = [
    { key: "contacts", label: tc("kpiContacts"), value: numText(contacts, locale) },
    ...(contracts === null ? [] : [{ key: "contracts", label: t("liveContracts"), value: numText(contracts, locale) }]),
    { key: "last", label: t("lastEntry"), value: last ? moment(last) : "—" },
    { key: "since", label: t("since"), value: day(createdAt) },
  ]

  return (
    <section className={HERO} data-testid="company-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><Building2 className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" data-testid="company-name">{name}</h1>
              <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="company-about-line">{about}</p>
            </div>
          </div>
          <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", group === "quiet" && "text-[#ffb3a8]")} data-testid="company-state">
            {group === "deals" ? t("state.deals", { count: open.length }) : group === "contract" ? t("state.contract", { count: contracts ?? 0 }) : t(`state.${group}`)}
          </p>
          <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="company-sub">{sub}</p>
          {acts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2.5" data-tour-id="company-actions">
              {acts.map((act, index) => {
                const look = LOOK[act], className = index === 0 ? cn(LIGHT, "max-[480px]:w-full") : quiet
                if (act === "deals" && single) return <Link key={act} href={`/deals/${single.id}`} data-testid={look.testId} className={className}>{look.icon}{look.label}</Link>
                return <button key={act} type="button" data-testid={look.testId} className={className} onClick={() => onAct(act)}>{look.icon}{look.label}</button>
              })}
            </div>
          )}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0" data-tour-id="company-kpi">
          <span className="font-medium text-[#dcc9ba]">{t("openDeals")}</span>
          <strong className={cn("font-bold leading-tight tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere]", open.length > 0 && !priced ? "text-[22px]" : money.length > 14 ? "text-[24px]" : "text-[30px] @[1010px]:text-[34px]")} data-testid="company-money">
            {open.length > 0 && !priced ? t("noSum") : money}
          </strong>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
            {figures.map((figure) => (
              <div key={figure.key} className="min-w-0" data-testid={`company-figure-${figure.key}`}>
                <dt className="text-[#dcc9ba]">{figure.label}</dt>
                <dd className="font-semibold">{figure.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}
