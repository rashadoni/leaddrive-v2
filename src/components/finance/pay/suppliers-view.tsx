"use client"

/** «Təchizatçılar»: whom the company owes and for how long, with their bills one press away. */
import { useState } from "react"
import Link from "next/link"
import { Eye, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Face, phoneText } from "@/components/invoices/board/kit"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { matches, suppliersOf, type PayRow } from "@/lib/finance/pay/board"
import { cn } from "@/lib/utils"
import { pagePath, PAY_TONE, payState, usePayWords } from "./kit"

export function SuppliersView({ rows, search }: { rows: readonly PayRow[]; search: string }) {
  const words = usePayWords()
  const { t, money } = words
  const [open, setOpen] = useState<string | null>(null)
  const suppliers = suppliersOf(search ? rows.filter((row) => matches(row, search)) : rows)
  if (suppliers.length === 0) return <p className="px-4 py-10 text-center text-muted-foreground" data-testid="suppliers-none">{t(search ? "nothingFound" : "suppliers.none")}</p>
  return (
    <div data-testid="suppliers">
      {suppliers.map((one, index) => {
        const shown = open === one.key
        const companyId = one.rows[0].party.companyId
        const late = one.late !== null && one.late > 0
        return (
          <div key={one.key}>
            <div className={rowClass(index === 0)} data-testid="supplier-row">
              <Face name={one.name} />
              <div className="min-w-[33%] flex-1 basis-0">
                {companyId ? <Link href={`/companies/${companyId}`} className="block truncate text-[15.5px] font-semibold underline-offset-4 hover:underline">{one.name}</Link> : <b className="block truncate text-[15.5px] font-semibold">{one.name}</b>}
                <span className="block truncate text-[13.5px] text-muted-foreground">{phoneText(one.phone)}</span>
              </div>
              <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none">
                <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", PAY_TONE[late ? "bad" : "good"])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{one.late === null ? t("state.noDay") : late ? t("suppliers.late", { days: one.late }) : one.late === 0 ? t("state.today") : t("state.left", { days: -one.late })}</b>
                <span className="block text-[13.5px] text-muted-foreground">{t("suppliers.open", { count: one.rows.length })}</span>
              </div>
              <div className="order-1 text-right tabular-nums @[760px]:order-none">{one.sums.map((sum) => <b key={sum.currency} className="block whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(sum.amount, sum.currency)}</b>)}</div>
              <Button variant="outline" className={ROW_BUTTON} aria-expanded={shown} data-testid="supplier-open" onClick={() => setOpen(shown ? null : one.key)}>{t(shown ? "close" : "suppliers.show")}</Button>
            </div>
            {shown && (
              <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 px-1.5 py-1 @[760px]:mx-2">
                {one.rows.map((row, place) => {
                  const state = payState(row, words)
                  return (
                    <div key={row.key} className={rowClass(place === 0)}>
                      <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-card text-muted-foreground"><FileText className="h-5 w-5" /></span>
                      <Link href={pagePath(row.key)} className="min-w-[33%] flex-1 basis-0 hover:underline"><b className="block truncate text-[15px] font-semibold">{row.number}</b><span className="block truncate text-[13.5px] text-muted-foreground">{row.title}</span></Link>
                      <b className={cn("order-2 flex-[1_1_calc(100%-176px)] text-[14.5px] font-semibold @[760px]:order-none", PAY_TONE[state.tone])}>{state.title}</b>
                      <b className="order-1 whitespace-nowrap text-right font-bold tabular-nums @[760px]:order-none">{money(row.balance, row.currency)}</b>
                      <Button asChild variant="outline" className={ROW_BUTTON}><Link href={pagePath(row.key)}><Eye aria-hidden />{t("act.open")}</Link></Button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
