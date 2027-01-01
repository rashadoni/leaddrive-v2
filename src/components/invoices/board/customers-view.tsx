"use client"

/** «Müştərilər»: who owes and for how long — what «Дебиторка» of the finance showed, with the invoices one press away. */
import { useState } from "react"
import Link from "next/link"
import { Eye, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { CustomerDebt } from "@/lib/invoices/board"
import { cn } from "@/lib/utils"
import { PHONE, rowClass, ROW_BUTTON, stateWords, TONE } from "./invoice-row"
import { Face, phoneText, useInvoiceWords } from "./kit"

const SHARE = ["bg-[#b9afa7]", "bg-[#ffc05c]", "bg-[#f58a3c]", "bg-[#e8503c]"]

export function CustomersView({ customers, count }: { customers: CustomerDebt[]; count: number }) {
  const words = useInvoiceWords()
  const { t, money } = words
  const [open, setOpen] = useState<string | null>(null)
  if (customers.length === 0) return <p className="px-4 py-10 text-center text-muted-foreground" data-testid="customers-none">{t("customers.none")}</p>
  return (
    <div data-testid="customers">
      {customers.map((one, index) => {
        const shown = open === one.key
        const late = (one.worst ?? 0) > 0
        return (
          <div key={one.key}>
            <div className={rowClass(index === 0, PHONE.row)} data-testid="customer-row">
              <Face name={one.customer.name} />
              <div className={cn("min-w-[33%] flex-1 basis-0", PHONE.name)}>
                {one.customer.companyId
                  ? <Link href={`/companies/${one.customer.companyId}`} className="block truncate text-[15.5px] font-semibold underline-offset-4 hover:underline">{one.customer.name}</Link>
                  : <b className="block truncate text-[15.5px] font-semibold">{one.customer.name ?? t("noCustomer")}</b>}
                <span className="block truncate text-[13.5px] text-muted-foreground">{[one.customer.person, phoneText(one.customer.phone) || one.customer.email].filter(Boolean).join(", ")}</span>
              </div>
              <div className={cn("order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none", PHONE.state)}>
                <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", TONE[late ? "late" : "wait"])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{one.worst === null ? t("state.noDay") : late ? t("customers.worst", { days: one.worst }) : one.worst === 0 ? t("state.today") : t("state.left", { days: -one.worst })}</b>
                <span className="block text-[13.5px] text-muted-foreground">{t("customers.open", { count: one.count })}</span>
              </div>
              <div className={cn("order-1 text-right tabular-nums @[760px]:order-none", PHONE.sum)}>
                {one.debts.map((debt) => (
                  <div key={debt.currency}>
                    <b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(debt.total, debt.currency)}</b>
                    <span aria-hidden className="mt-1 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted">{debt.ages.map((sum, age) => sum > 0 && <i key={age} className={cn("h-full", SHARE[age])} style={{ width: `${(sum / debt.total) * 100}%` }} />)}</span>
                  </div>
                ))}
              </div>
              <Button variant="outline" className={cn(ROW_BUTTON, PHONE.button)} aria-expanded={shown} data-testid="customer-open" onClick={() => setOpen(shown ? null : one.key)}>{t(shown ? "close" : "customers.show")}</Button>
            </div>
            {shown && (
              <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 px-1.5 py-1 @[760px]:mx-2">
                {one.invoices.map((row, place) => (
                  <div key={row.id} className={rowClass(place === 0, PHONE.row)}>
                    <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-card text-muted-foreground"><FileText className="h-5 w-5" /></span>
                    <Link href={`/invoices/${row.id}`} className={cn("min-w-[33%] flex-1 basis-0 hover:underline", PHONE.name)}><b className="block truncate text-[15px] font-semibold">{row.number}</b><span className="block truncate text-[13.5px] text-muted-foreground">{row.title}</span></Link>
                    <b className={cn("order-2 flex-[1_1_calc(100%-176px)] text-[14.5px] font-semibold @[760px]:order-none", PHONE.state, TONE[row.group])}>{stateWords(row, words).title}</b>
                    <b className={cn("order-1 whitespace-nowrap text-right font-bold tabular-nums @[760px]:order-none", PHONE.sum)}>{money(row.balance, row.currency)}</b>
                    <Button asChild variant="outline" className={cn(ROW_BUTTON, PHONE.button)}><Link href={`/invoices/${row.id}`}><Eye aria-hidden />{t("act.open")}</Link></Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
      {count > customers.length && <p className="px-4 py-3 text-sm text-muted-foreground">{t("customers.more", { count: count - customers.length })}</p>}
    </div>
  )
}
