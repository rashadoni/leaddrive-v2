"use client"

/** The sections of «Finance» by whose money it is, each with what is in it now. */
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { dayText, PANEL, sumText } from "@/components/invoices/board/kit"
import type { FinancePanel } from "@/lib/finance/panel-types"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"

interface Tile { id: string; icon: string; href: string; note: string }

export function PanelWall({ data }: { data: FinancePanel }) {
  const t = useTranslations("finance.panel.wall")
  const locale = useLocale()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const { tiles } = data
  const vat = tiles.vat
  const vatDays = vat?.due ? Math.round((Date.parse(vat.due) - Date.parse(data.today)) / 86_400_000) : 0
  const vatNote = !vat ? "" : !vat.setUp ? t("vatStart")
    : vat.state === "questions" ? t("vatQuestions", { count: vat.questions, days: Math.max(vatDays, 0) }) : t(vat.state === "ready" ? "vatReady" : vat.state === "sent" ? "vatSent" : vat.state === "running" ? "vatRunning" : "vatCheck")
  const groups: { id: string; tiles: Tile[] }[] = [
    { id: "customers", tiles: checkPermission(role, "invoices", "read") ? [
      { id: "invoices", icon: "/icons/accounting/in.svg", href: "/invoices", note: tiles.receivables.open ? t("unpaid", { count: tiles.receivables.open }) : t("allPaid") },
      { id: "recurring", icon: "/icons/kabinet/clock.svg", href: "/invoices?view=monthly", note: tiles.recurring.count ? t("schedules", { count: tiles.recurring.count }) : t("notYet") },
    ] : [] },
    { id: "suppliers", tiles: [
      { id: "pay", icon: "/icons/accounting/pay.svg", href: "/finance/pay", note: tiles.payables.open ? t("open", { count: tiles.payables.open }) : t("allPaid") },
      { id: "monthly", icon: "/icons/accounting/term.svg", href: "/finance/pay?view=monthly", note: tiles.monthly.count ? t("payments", { count: tiles.monthly.count }) : t("notYet") },
    ] },
    { id: "money", tiles: [
      { id: "bank", icon: "/icons/accounting/bank.svg", href: "/finance/bank", note: tiles.bank.accounts ? t(tiles.bank.desk ? "accountsDesk" : "accounts", { count: tiles.bank.accounts }) : t("addAccount") },
      { id: "forecast", icon: "/icons/accounting/term.svg", href: "/finance/forecast", note: t("forecastText") },
      { id: "funds", icon: "/icons/accounting/cash.svg", href: "/finance?tab=funds", note: tiles.funds.count ? t("fundsHave", { count: tiles.funds.count, sum: tiles.funds.sums.map((one) => sumText(one.amount, one.currency, locale)).join(" + ") }) : t("notYet") },
    ] },
    { id: "tax", tiles: [
      { id: "eqaime", icon: "/icons/documents/archive.svg", href: "/finance?tab=e-qaime", note: tiles.eqaime.unchecked ? t("unchecked", { count: tiles.eqaime.unchecked }) : tiles.eqaime.readAt ? t("readOn", { day: dayText(tiles.eqaime.readAt.slice(0, 10), locale) }) : t("notYet") },
      { id: "risks", icon: "/icons/kabinet/approvals.svg", href: "/finance?tab=e-qaime&view=risks", note: t("risksText") },
      ...(vat ? [{ id: "vat", icon: "/icons/accounting/vatacc.svg", href: "/finance?tab=vat", note: vatNote }] : []),
    ] },
  ]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5 @[420px]:grid-cols-2 @[1010px]:grid-cols-4" data-tour-id="finance-wall" data-testid="panel-wall">
      {groups.filter((group) => group.tiles.length > 0).map((group) => (
        <section key={group.id} className={cn(PANEL, "grid content-start gap-1 px-2 pb-2 pt-3.5")}>
          <h2 className="px-2 pb-0.5 text-[15px] font-bold text-muted-foreground">{t(group.id)}</h2>
          {group.tiles.map((tile) => (
            <Link key={tile.id} href={tile.href} data-testid={`panel-tile-${tile.id}`} className="flex min-h-[62px] items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={tile.icon} alt="" className="h-8 w-8 shrink-0 @[760px]:h-9 @[760px]:w-9" />
              <span className="min-w-0"><b className="block text-[15px] font-semibold leading-snug">{t(tile.id)}</b><small className="block text-[13.5px] leading-snug text-muted-foreground">{tile.note}</small></span>
            </Link>
          ))}
        </section>
      ))}
    </div>
  )
}
