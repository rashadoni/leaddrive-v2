"use client"

/** A company without one invoice: what an invoice looks like and one button, instead of zeros (docs/mockups/invoices). */
import Link from "next/link"
import { Plus } from "lucide-react"
import { defaultCurrencyCode } from "@/lib/currency"
import { InvoiceSheet } from "../invoice-sheet"
import { HERO, LIGHT, localDay, useInvoiceWords } from "./kit"

export function FirstInvoice({ canWrite }: { canWrite: boolean }) {
  const { t, locale } = useInvoiceWords()
  const lines = [{ name: t("first.sampleLine"), quantity: 1, unitPrice: 900, total: 900 }]
  return (
    <section className={HERO} data-testid="first-invoice">
      <div className="grid items-end gap-x-8 px-4 pt-6 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,400px)] @[760px]:px-8 @[760px]:pt-9">
        <div className="grid justify-items-start gap-2 pb-6 @[760px]:self-center @[760px]:pb-9">
          <h2 className="text-balance text-[30px] font-bold leading-[1.14] tracking-tight">{t("first.title")}</h2>
          <p className="max-w-[52ch] text-[#dcc9ba]">{t("first.text")}</p>
          {canWrite ? <Link href="/invoices/create" className={`${LIGHT} mt-2`} data-testid="first-new" data-tour-id="invoices-new"><Plus aria-hidden />{t("new")}</Link> : <p className="mt-2 font-medium">{t("first.readOnly")}</p>}
        </div>
        <div className="relative max-h-[300px] overflow-hidden rounded-t-lg @container" aria-label={t("first.sample")} role="img">
          <InvoiceSheet small seller={{ name: t("first.sampleSeller"), voen: "", address: "", bank: "", account: "", signer: "", signerTitle: "", logo: "" }} invoice={{ number: "INV-00001", language: locale, customer: t("first.sampleCustomer"), customerVoen: null, issueDate: localDay(), dueDate: localDay(15), currency: defaultCurrencyCode(), lines, subtotal: 900, discount: 0, vat: null, tax: 0, total: 900 }} />
          <span className="absolute left-3 top-3 rounded-full bg-[#ffe3cf] px-2.5 py-0.5 text-[13px] font-semibold text-[#5a2003]">{t("first.sample")}</span>
        </div>
      </div>
    </section>
  )
}
