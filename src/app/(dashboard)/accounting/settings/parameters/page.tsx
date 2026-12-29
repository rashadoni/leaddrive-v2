"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { erpRequest } from "@/components/erp/request"
import { SettingsPage } from "@/components/erp/settings-page"
import { Picture, type PictureFolder } from "@/components/erp/work-parts"
import { ACCOUNTING_PARAMETERS, type SettingsState } from "@/lib/erp/settings-menu"

const PICTURES: Record<(typeof ACCOUNTING_PARAMETERS)[number]["id"], [string, PictureFolder]> = { chartSetup: ["chart", "warehouse"], customerTerms: ["in", "accounting"], supplierTerms: ["pay", "accounting"], vat: ["vat", "warehouse"] }

/** «Параметры учёта» (ERP card 008, rule A-23): shared by the whole tenant, without a history; each says how it is set now. */
export default function AccountingParametersPage() {
  const t = useTranslations("accountingSettings.parameters")
  const said = useTranslations("erpWork.settings.parameters")
  const [state, setState] = useState<SettingsState | null>(null)
  useEffect(() => {
    let live = true
    erpRequest<{ state: SettingsState }>("/settings").then((read) => { if (live) setState(read.state) }).catch(() => {})
    return () => { live = false }
  }, [])
  const now = (id: keyof typeof PICTURES) => {
    if (!state) return null
    if (id === "vat") return said(state.parameters.vatOnTop ? "onTop" : "inSum")
    return id === "chartSetup" ? said("chart", { count: state.chart.accounts }) : said("days", { days: state.money[id === "customerTerms" ? "customerDays" : "supplierDays"] })
  }
  return (
    <SettingsPage title={t("title")} description={t("text")}>
      <div className="@container">
        <ul className="grid gap-3 @[40rem]:grid-cols-2">
          {ACCOUNTING_PARAMETERS.map(({ id, href }) => (
            <li key={id} data-testid={`erp-parameter-${id}`}>
              <Link href={href!} className="flex h-full items-center gap-4 rounded-2xl border bg-card p-4 shadow-xs transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:p-5">
                <Picture name={PICTURES[id][0]} from={PICTURES[id][1]} size="lg" />
                <span className="min-w-0 flex-1"><span className="block text-base font-semibold leading-snug">{t(`${id}.name` as never)}</span><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t(`${id}.text` as never)}</span>
                  {now(id) && <b className="mt-2 block text-lg font-extrabold leading-tight" data-testid={`parameter-now-${id}`}>{now(id)}</b>}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </SettingsPage>
  )
}
