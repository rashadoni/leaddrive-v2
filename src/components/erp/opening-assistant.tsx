"use client"

/** «Qalıqların daxil edilməsi köməkçisi» as the program shows it (ERP card 042, rule A-78): the chart of accounts with what is entered, folded onto the groups, and the two totals. */
import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Search } from "lucide-react"
import { BeginSteps, SectionHead } from "@/components/erp/opening-parts"
import { sectionPage } from "@/components/erp/opening-state"
import { figure, GO } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { BLOCK } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DOCUMENT_PAGES, documentDateText } from "@/lib/erp/documents"
import { ADVANCES_VAT_ACCOUNT, BUDGET_ACCOUNT, openingMoment, type AssistantRow } from "@/lib/erp/opening-balances"
import type { OpeningHome } from "@/lib/erp/opening-balances-store"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

/** What nearly everyone enters; the rest of the chart is one tick away. */
const EVERYDAY: ReadonlySet<string> = new Set(["205.01", "211.01", ADVANCES_VAT_ACCOUNT, "221.01", "223.01", "241.03", "243.01", BUDGET_ACCOUNT, "531.01", "543.01"])

export function OpeningAssistant({ home, live, signed, organizations, looks, mayWrite, onDay }: { home: OpeningHome; live: boolean; signed: boolean; organizations: ReactNode; looks: ReactNode; mayWrite: boolean; onDay: () => void }) {
  const s = useTranslations("erpWork.opening.assistant")
  const router = useRouter()
  const [tab, setTab] = useState<"accounts" | "sales">("accounts")
  const [whole, setWhole] = useState(false)
  const [search, setSearch] = useState("")
  /** The first account nothing is entered for: the button always leads somewhere. */
  const [picked, setPicked] = useState<string | null>(() => home.table.find((one) => EVERYDAY.has(one.code) && !isSum(one.debit) && !isSum(one.credit))?.code ?? "531.01")
  const { table, totals } = home
  const shown = useMemo(() => {
    const words = foldWallText(search.trim())
    if (words) return table.filter((one) => one.code.startsWith(search.trim()) || foldWallText(one.name).includes(words))
    if (whole) return table
    // The accounts an organization in manats begins with, and every one that has something, with the groups over it.
    return table.filter((one) => EVERYDAY.has(one.code) || isSum(one.debit) || isSum(one.credit))
  }, [search, table, whole])
  const row = table.find((one) => one.code === picked) ?? null
  const pageOf = (one: AssistantRow | null) => (!one?.section ? null : one.section === "goods" ? (home.goods.documents.length === 1 ? `${DOCUMENT_PAGES.opening}/${home.goods.documents[0].id}` : home.goods.documents.length ? DOCUMENT_PAGES.opening : `${DOCUMENT_PAGES.opening}/new`) : sectionPage(one.section, home.legalEntityId))
  const href = pageOf(row)
  const sales = home.sections.find((one) => one.section === "sales_vat")
  return (
    <section className={cn(BLOCK, "space-y-4")} data-testid="opening-assistant">
      <SectionHead picture="opening" title={s("title")} looks={<>{organizations}{looks}</>} guide="opening"
        text={<>{s("organization")}: <b className="text-foreground">{home.legalEntityName}</b> · {s("day")}: {mayWrite ? <button type="button" onClick={onDay} className={cn("font-semibold tabular-nums hover:underline", GO)} data-testid="assistant-day">{documentDateText(openingMoment(home.openingOn!)).slice(0, 10)}</button> : documentDateText(openingMoment(home.openingOn!)).slice(0, 10)}</>} />
      {!live && <BeginSteps at="enter" organization={home.legalEntityId} finished={signed ? ["check"] : []} />}
      <div className="flex flex-wrap gap-x-1 border-b" role="tablist">{(["accounts", "sales"] as const).map((one) => <button key={one} type="button" role="tab" aria-selected={tab === one} onClick={() => setTab(one)} data-testid={`assistant-tab-${one}`} className={cn("-mb-px min-h-11 border-b-[3px] px-3.5 font-bold", tab === one ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>{s(`tabs.${one}`)}</button>)}</div>
      {tab === "sales" ? (
        <div className="space-y-3" data-testid="assistant-sales">
          <Button asChild><Link href={sectionPage("sales_vat", home.legalEntityId)} data-testid="assistant-enter-sales">{s("enterSales")}</Link></Button>
          <table className="w-full max-w-xl text-sm"><thead><tr className="border-b text-left text-xs font-semibold text-muted-foreground"><th className="px-3 py-2">{s("state")}</th><th className="px-3 py-2 text-right">{s("net")}</th></tr></thead><tbody><tr className="border-b"><td className="px-3 py-2.5">{s("allVat")}</td><td className="px-3 py-2.5 text-right tabular-nums">{sales && isSum(sales.total) ? figure(sales.total) : ""}</td></tr></tbody></table>
          <p className="text-sm text-muted-foreground">{s("salesText")}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button disabled={!href} onClick={() => { if (href) router.push(href) }} data-testid="assistant-enter">{s("enter")}</Button>
            <span className="relative min-w-0 flex-1 basis-56 sm:max-w-xs"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={s("find")} aria-label={s("find")} className="pl-9" autoComplete="off" data-testid="assistant-search" /></span>
            <label className="inline-flex min-h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={whole} onChange={(event) => setWhole(event.target.checked)} className="size-4 accent-primary" data-testid="assistant-whole" /> {s("whole")}</label>
          </div>
          {row && !row.section && <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm" data-testid="assistant-no-section">{s("noSection")} <Link href="/accounting/operations/new" className={cn("font-semibold hover:underline", GO)}>{s("byHand")}</Link></p>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm tabular-nums" data-testid="assistant-table">
              <thead><tr className="border-b text-left text-xs font-semibold text-muted-foreground"><th className="px-3 py-2">{s("account")}</th><th className="px-3 py-2">{s("name")}</th><th className="px-3 py-2 text-right">{s("debit")}</th><th className="px-3 py-2 text-right">{s("credit")}</th></tr></thead>
              <tbody>
                {!shown.length && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">{s("nothing")}</td></tr>}
                {shown.map((one) => (
                  <tr key={one.code} data-testid={`account-${one.code}`} aria-selected={picked === one.code} onClick={() => setPicked(one.code)} onDoubleClick={() => { const to = pageOf(one); if (to) router.push(to) }}
                    className={cn("cursor-pointer border-b hover:bg-muted/50", one.group && "font-bold", picked === one.code && "bg-primary/10 hover:bg-primary/10")}>
                    <td className="whitespace-nowrap px-3 py-2"><button type="button" onClick={() => setPicked(one.code)} className="rounded font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{one.code}</button></td>
                    <td className="px-3 py-2" style={{ paddingLeft: `${0.75 + one.depth * 0.9}rem` }}>{one.name}</td><td className="whitespace-nowrap px-3 py-2 text-right">{isSum(one.debit) ? figure(one.debit) : ""}</td><td className="whitespace-nowrap px-3 py-2 text-right">{isSum(one.credit) ? figure(one.credit) : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t-2 font-extrabold" data-testid="assistant-totals"><td className="whitespace-nowrap px-3 py-3">{s("total")}</td><td /><td className="whitespace-nowrap px-3 py-3 text-right" data-testid="assistant-debit">{figure(totals.debit)}</td><td className="whitespace-nowrap px-3 py-3 text-right" data-testid="assistant-credit">{figure(totals.credit)}</td></tr></tfoot>
            </table>
          </div>
          {isSum(totals.difference) && <p className="text-sm text-muted-foreground" data-testid="assistant-difference">{s("difference", { sum: `${figure(totals.difference)} ₼` })}</p>}
        </>
      )}
    </section>
  )
}
