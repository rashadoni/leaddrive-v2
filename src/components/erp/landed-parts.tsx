"use client"

/** The pieces the screens of «Таможня и доставка» share (ERP card 047k): the addresses, the bar of what the price is put together from, the name of a payment. */
import { useCallback } from "react"
import { useTranslations } from "next-intl"
import { paymentPage } from "@/components/erp/payment-state"
import { LANDED_PAGE } from "@/lib/erp/documents"
import type { LandedBorder, LandedCard, LandedLine, LandedWay } from "@/lib/erp/landed"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"

const at = (address: string, organization = "", more: Record<string, string | undefined> = {}) => {
  const said = Object.entries({ ...more, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).flatMap(([key, value]) => (value ? [[key, value]] : []))
  return said.length ? `${address}?${new URLSearchParams(said)}` : address
}
export const landedAddress = (organization?: string) => at(LANDED_PAGE, organization)
export const landedPaperAddress = (id: string) => `${LANDED_PAGE}/${encodeURIComponent(id)}`
/** `source` — the invoice whose goods become dearer. */
export const newLandedAddress = (way: LandedWay, organization?: string, source?: string) => at(`${LANDED_PAGE}/new`, organization, { way, source })
/** The customs are paid as «Прочие расчёты» of their one contract, a carrier — by his bill (rules D-14.2, D-14.5). */
export const payCustoms = (to: Pick<LandedBorder, "legalEntityId" | "counterpartyId" | "counterpartyName">, sum: string) => at(paymentPage("bank_out"), to.legalEntityId, { operation: "other_settlement", counterparty: to.counterpartyId, name: to.counterpartyName, sum })
export const payPaper = (paper: LandedCard) => (paper.way === "customs"
  ? payCustoms(paper, paper.open)
  : at(paymentPage("bank_out"), "", { operation: "supplier_payment", invoice: paper.id }))

export const WAY_PICTURE: Record<LandedWay, string> = { customs: "customs", carriage: "carriage" }
/** «Пошлина», or what the carrier's service is called. */
export function useLineName() {
  const t = useTranslations("erpWork.landed.parts")
  return useCallback((line: Pick<LandedLine, "part" | "name">) => line.name.trim() || t(`${line.part}.name`), [t])
}

export const PRICE_COLOURS = { bought: "#c6b5a2", customs: "#ea580c", carriage: "#3f9fe0", extra: "#ea580c", before: "#c6b5a2", added: "#ea580c" } as const
export type PricePart = keyof typeof PRICE_COLOURS
/** What a price is put together from: the longest of the page fills the row, so that the bars can be compared. */
export function PriceBar({ parts, most }: { parts: readonly { part: PricePart; sum: string }[]; /** The dearest: the whole width. */ most?: number }) {
  const all = parts.reduce((sum, one) => sum + Math.max(Number(one.sum), 0), 0)
  const whole = Math.max(most ?? all, all)
  return (
    <span className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
      {whole > 0 && parts.map((one) => (Number(one.sum) > 0 ? <span key={one.part} className="block h-full transition-[width] duration-300" style={{ width: `${(Number(one.sum) / whole) * 100}%`, background: PRICE_COLOURS[one.part] }} /> : null))}
    </span>
  )
}
export function PriceLegend({ parts }: { parts: readonly PricePart[] }) {
  const t = useTranslations("erpWork.landed.bar")
  return <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">{parts.map((one) => <span key={one} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: PRICE_COLOURS[one] }} aria-hidden />{t(one)}</span>)}</p>
}
