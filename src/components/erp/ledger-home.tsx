"use client"

/**
 * «Отчёты» of the accountant (ERP card 028; the owner's pictures docs/mockups/erp-reports): six questions a person asks, the
 * program's name of the report under each; the settings kept under a name — «Мои отчёты»; whether the books agree.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, ChevronRight, Loader2 } from "lucide-react"
import { LedgerPage, LINK, monthText, Refused, REPORT_PICTURES } from "@/components/erp/ledger-parts"
import { ledgerAddress, ledgerQuery, REPORTS_PAGE, thisMonth, useLedgerStart, type LedgerStart } from "@/components/erp/ledger-state"
import { signed } from "@/components/erp/operation-parts"
import { erpRequest, warehouseRequest } from "@/components/erp/request"
import { BLOCK, Picture, Tag } from "@/components/erp/work-parts"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import type { LedgerReportData } from "@/lib/erp/ledger-reports-store"
import type { StockReportData } from "@/lib/erp/report-sheet"
import type { StockCheck } from "@/lib/erp/stock-reports"
import { cn } from "@/lib/utils"

const ASKS = ["balance", "account", "card", "analysis", "subkonto", "journal"] as const
/** Debts, money and the papers of the cash desk (card 037): each has its own page. */
const MONEY_ASKS = { debts: ["party", `${REPORTS_PAGE}/debts`], money: ["accounting/bank", `${REPORTS_PAGE}/money`], unpaid: ["sale", `${REPORTS_PAGE}/unpaid`], cashBook: ["accounting/cash", "/accounting/cash/book"] } as const

export function LedgerHome() {
  const t = useTranslations("erpWork.ledger")
  const names = useTranslations("erpReports.names")
  const locale = useLocale()
  const { start, failed } = useLedgerStart()
  const month = start && thisMonth(start.today)
  const saved = start?.saved.slice(0, 6) ?? []
  const { has } = useOrgModules()
  // The invoices are of «Финансы»: a company without them is offered the cash book at once.
  const money = (["debts", "money", has("finance") ? "unpaid" : "cashBook"] as const).map((one) => [one, ...MONEY_ASKS[one]] as const)
  const asks = [["forms", "documents/signed", `${REPORTS_PAGE}/forms`] as const, ...money, ...ASKS.map((one) => [one, REPORT_PICTURES[one], `${REPORTS_PAGE}/${one}`] as const)]
  return (
    <LedgerPage picture="turnover" title={t("titles.home")} text={t("homeText")} guide="ledger" back={{ href: "/accounting", label: t("books") }} testId="ledger-home"
      side={start && month && <span className="rounded-2xl bg-muted/60 px-4 py-2.5" data-testid="home-now"><span className="block text-sm text-muted-foreground">{start.organizations.length === 1 ? start.organizations[0].name : t("allOrganizations")}</span><b className="block leading-tight">{monthText(month, locale)}</b></span>}>
      {failed && <Refused text={failed} />}
      {/* The one question that looks at everything at once stands over the others (ERP card 048). */}
      <Link href={`${REPORTS_PAGE}/express`} data-testid="ask-express" className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-transparent transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
        <Picture name="count" /><span className="min-w-0 flex-1 basis-56"><b className="block text-lg font-extrabold leading-tight">{t("asks.express.name")}</b><span className="block leading-snug text-muted-foreground">{t("asks.express.text")}</span></span><span className="text-sm font-semibold text-muted-foreground">{names("express")}</span>
      </Link>
      <div className="grid gap-4 @[40rem]:grid-cols-2 @[66rem]:grid-cols-3" data-testid="home-asks">
        {asks.map(([one, picture, href]) => (
          <Link key={one} href={href} data-testid={`ask-${one}`} className={cn(BLOCK, "flex flex-col gap-3 border-2 border-transparent transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
            <span className="flex items-center gap-3.5"><Picture name={picture} /><b className="min-w-0 text-lg font-extrabold leading-tight">{t(`asks.${one}.name`)}</b></span>
            <span className="leading-snug text-muted-foreground">{t(`asks.${one}.text`)}</span>
            <span className="mt-auto border-t pt-2.5 text-sm font-semibold text-muted-foreground">{names(one)}</span>
          </Link>
        ))}
      </div>
      {start && month && (
        <div className="grid items-stretch gap-4 @[52rem]:grid-cols-2">
          <section className={BLOCK} data-testid="home-mine">
            <h2 className="mb-3.5 text-lg font-bold leading-tight">{t("mine")}</h2>
            {saved.length === 0 ? <p className="leading-snug text-muted-foreground">{t("mineNone")}</p> : (
              <div className="grid gap-2.5">
                {saved.map((one) => (
                  <Link key={one.id} href={ledgerAddress(one.report, { ...month, organization: "", settings: one.settings })} data-testid={`mine-${one.id}`} className="flex items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Picture name={REPORT_PICTURES[one.report]} size="sm" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.name}</b><span className="block text-sm text-muted-foreground">{[one.settings.account, names(one.report), !one.mine && one.authorName].filter(Boolean).join(" · ")}</span></span><ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                ))}
              </div>
            )}
          </section>
          <Agreement start={start} />
        </div>
      )}
    </LedgerPage>
  )
}

/** «Сходится ли учёт»: the two sides of this month; the totals against their lines and the warehouse against the books, for whoever sees them. */
function Agreement({ start }: { start: LedgerStart }) {
  const t = useTranslations("erpWork.ledger")
  const { has } = useOrgModules()
  const warehouse = has("warehouse") && start.costFrom !== null
  /** undefined — being read, null — not told to this person. */
  const [balance, setBalance] = useState<LedgerReportData | null | undefined>()
  const [check, setCheck] = useState<StockCheck | null | undefined>()
  useEffect(() => {
    let live = true
    const month = thisMonth(start.today)
    erpRequest<{ report: LedgerReportData }>(`/reports/balance?${ledgerQuery({ ...month, organization: "", settings: NO_SETTINGS })}`).then((answer) => { if (live) setBalance(answer.report) }).catch(() => { if (live) setBalance(null) })
    if (warehouse) warehouseRequest<{ report: StockReportData }>(`/reports/check?${new URLSearchParams({ date: start.today })}`).then((answer) => { if (live) setCheck(answer.report.check ?? null) }).catch(() => { if (live) setCheck(null) })
    return () => { live = false }
  }, [start.today, warehouse])
  const [debit, credit] = [balance?.table?.total.money.debit || "0.00", balance?.table?.total.money.credit || "0.00"]
  const even = toUnits(debit, SCALE.money) === toUnits(credit, SCALE.money)
  const broken = check ? check.totals.quantity + check.totals.value : 0
  const line = (key: string, good: boolean, name: string, text: string, href: string) => (
    <div key={key} className={cn("flex items-center gap-3 rounded-2xl p-3", good ? "bg-muted/60" : "bg-primary/10")} data-testid={`agrees-${key}`}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-full text-white", good ? "bg-emerald-600" : "bg-orange-600")} aria-hidden>{good ? <Check className="size-5" /> : <b className="text-lg">!</b>}</span>
      <span className="min-w-0 flex-1"><b className="block leading-snug">{name}</b><span className="block text-sm text-muted-foreground">{text}</span></span>
      {good ? <Tag tone="good">{t("agrees")}</Tag> : <Link href={href} className={LINK} data-testid={`agrees-${key}-look`}>{t("look")}</Link>}
    </div>
  )
  return (
    <section className={BLOCK} data-testid="home-agrees">
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-lg font-bold leading-tight">{t("agreement")}</h2><Link href={`${REPORTS_PAGE}/books`} className={cn(LINK, "text-sm")} data-testid="agrees-all">{t("agreementAll")}</Link></div>
      <div className="grid gap-2.5">
        {balance && line("sides", even, t("sides"), even ? t("sidesText", { sum: signed(debit) }) : t("sidesDiffer", { debit: signed(debit), credit: signed(credit) }), "/accounting/not-reflected")}
        {warehouse && check && line("totals", broken === 0, t("totals"), broken ? t("totalsBrokenText", { count: broken }) : t("totalsHoldText"), "/warehouse/reports/check")}
        {warehouse && check && line("stock", check.differ === 0, t("stockAndBooks"), check.differ ? t("stockDiffer", { count: check.differ }) : t("stockAgrees", { count: check.compared }), "/warehouse/reports/check")}
        {(balance === undefined || warehouse && check === undefined) && <p className="flex items-center gap-2 p-3 text-muted-foreground"><Loader2 className="size-5 animate-spin" aria-hidden /> {t("comparing")}</p>}
        {balance === null && <p className="p-3 text-muted-foreground">{t("notCompared")}</p>}
        {start.costFrom === null && <p className="p-3 text-sm text-muted-foreground">{t("costNotKept")} <Link href="/accounting/cost" className={LINK}>{t("chooseMonth")}</Link></p>}
      </div>
    </section>
  )
}
