"use client"

/**
 * What a document cost (ERP card 025, rules B-501a, B-508; the owner's mock-up docs/mockups/erp-cost): a sale says what it
 * was sold for, what the goods cost us and what was earned; every document that takes goods says which purchase each
 * of them came from. Seen by those who may see what the goods were bought for.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Badge, Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { formatFigure, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const units = (text: string) => toUnits(text, SCALE.money)
const money = (amount: bigint) => formatFigure(fromUnits(amount < 0n ? -amount : amount, SCALE.money), SCALE.money)
/** The colours of the batches: the first to go is the lightest. */
const BATCHES = ["#ffb37a", "#ea580c", "#8a3410"]
const PART = { cost: "bg-[#ffb37a]", earned: "bg-emerald-700 dark:bg-emerald-500" }
const width = (part: bigint, whole: bigint) => `${whole > 0n ? Number((part * 10000n) / whole) / 100 : 0}%`

/** What each item was sold for without VAT: the document's own lines, summed by item. */
function soldOf(card: DocumentCard): Map<string, bigint> {
  const sold = new Map<string, bigint>()
  for (const line of card.lines) sold.set(line.itemId, (sold.get(line.itemId) ?? 0n) + units(line.total) - units(line.vat))
  return sold
}

export function CostOfDocument({ card }: { card: DocumentCard }) {
  const t = useTranslations("erpWork.cost")
  const { day } = useDays(undefined, true)
  const { cost } = card
  if (!cost) return null
  // A purchase of another year than the document's says its year.
  const dayOf = (date: string) => `${day(date)}${date.slice(0, 4) === card.date.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`}`
  const sale = card.kind === "sale" && card.sums !== false
  const total = units(cost.total)
  const sold = units(card.totals.total) - units(card.totals.vat)
  const earned = sold - total
  const unknown = cost.goods.filter((one) => /[1-9]/.test(one.unknown))
  return (
    <section className={cn(BLOCK, "@container")} data-testid="document-cost">
      <div className="mb-4 flex flex-wrap items-center gap-3.5">
        <Picture name="cost" />
        <div className="min-w-0 flex-1 basis-56"><h2 className="text-2xl font-extrabold leading-tight">{t(sale ? "saleTitle" : "title")}</h2><p className="text-sm text-muted-foreground">{t("how")}</p></div>
      </div>
      {sale ? (
        <>
          <dl className="grid grid-cols-2 gap-2.5 @[34rem]:grid-cols-3" data-testid="cost-figures">
            {([["sold", sold], ["cost", total], ["earned", earned]] as const).map(([key, amount]) => (
              <div key={key} className={cn("rounded-2xl p-3.5", key !== "earned" ? "bg-muted/60" : unknown.length > 0 ? "bg-muted/60 @max-[34rem]:col-span-2" : earned < 0n ? "bg-destructive/10 text-red-700 @max-[34rem]:col-span-2 dark:text-red-300" : "bg-emerald-600/12 text-emerald-800 @max-[34rem]:col-span-2 dark:text-emerald-300")} data-testid={`cost-${key}`}>
                <dt className={cn("text-sm leading-snug", (key !== "earned" || unknown.length > 0) && "text-muted-foreground")}>{t(key === "earned" && earned < 0n && !unknown.length ? "lost" : key)}</dt>
                {key === "earned" && unknown.length > 0 ? <dd className="m-0 mt-1 text-lg font-bold leading-tight text-muted-foreground">{t("notYet")}</dd>
                  : <dd className="m-0 mt-1 whitespace-nowrap text-xl font-extrabold tabular-nums sm:text-2xl">{amount < 0n && key !== "earned" ? "−" : ""}{money(amount)} ₼</dd>}
              </div>
            ))}
          </dl>
          {earned > 0n && total > 0n && !unknown.length && <span className="mt-3 flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className={cn("block h-full", PART.cost)} style={{ width: width(total, sold) }} /><span className={cn("block h-full", PART.earned)} style={{ width: width(earned, sold) }} /></span>}
        </>
      ) : <p className="text-3xl font-extrabold tabular-nums" data-testid="cost-total">{money(total)} ₼</p>}
      {unknown.length > 0 && (
        <div className="mt-4 flex items-start gap-3.5 rounded-2xl bg-primary/8 p-3.5" role="note" data-testid="cost-unknown">
          <Picture name="opening" size="sm" />
          <div className="min-w-0"><p className="font-bold leading-snug">{t("unknown", { goods: unknown.map((one) => `${one.itemName}, ${plainQuantity(one.unknown)} ${one.unit}`).join("; ") })}</p><p className="text-sm text-muted-foreground">{t("unknownText")}</p></div>
        </div>
      )}
      <h3 className="mb-2.5 mt-6 text-lg font-bold leading-tight">{t("from")}</h3>
      <ul className="grid gap-2.5" data-testid="cost-goods">
        {cost.goods.map((one) => (
          <li key={one.itemId} className="rounded-2xl bg-muted/60 p-3.5" data-testid={`cost-of-${one.itemId}`}>
            <div className="flex items-center gap-3">
              <Badge name={one.itemName || "?"} size="sm" />
              <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.itemName}</b><span className="text-sm text-muted-foreground">{plainQuantity(one.quantity)} {one.unit}</span></span>
              <b className="whitespace-nowrap text-lg tabular-nums">{money(units(one.amount))} ₼</b>
            </div>
            <ul className="mt-2 divide-y border-t">
              {one.parts.map((part, index) => (
                <li key={part.documentId} className="flex items-start gap-3 py-2.5" data-testid="cost-part">
                  <span className="mt-1.5 size-3 shrink-0 rounded" style={{ background: BATCHES[Math.min(index, BATCHES.length - 1)] }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <Link href={`${DOCUMENT_PAGES[part.kind]}/${part.documentId}`} className="break-words font-semibold leading-snug hover:underline">{t(part.kind === "opening" ? "partOpening" : part.kind === "surplus" ? "partSurplus" : "part", { amount: `${plainQuantity(part.quantity)} ${one.unit}`, day: dayOf(part.date) })}</Link>
                    <span className="block text-sm text-muted-foreground">{[part.counterpartyName, t("each", { price: priceOf(part.amount, part.quantity), unit: one.unit }).replace(" ₼", "\u00a0₼")].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{money(units(part.amount))}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}
/** What one cost, for the eye: the books keep the sum of the batch. */
function priceOf(amount: string, quantity: string): string {
  const whole = toUnits(quantity, SCALE.quantity)
  return whole > 0n ? formatFigure(fromUnits((2n * units(amount) * 1000n + whole) / (2n * whole), SCALE.money), SCALE.money) : "0,00"
}

/** Beside the sheet: which goods earned the most, and who sees this at all. */
export function CostBeside({ card }: { card: DocumentCard }) {
  const t = useTranslations("erpWork.cost")
  const { cost } = card
  if (!cost) return null
  const sold = soldOf(card)
  const goods = cost.goods.filter((one) => !/[1-9]/.test(one.unknown)).map((one) => ({ ...one, sold: sold.get(one.itemId) ?? 0n, spent: units(one.amount) })).map((one) => ({ ...one, earned: one.sold - one.spent })).sort((a, b) => (a.earned > b.earned ? -1 : 1))
  const most = goods.reduce((found, one) => (one.sold > found ? one.sold : found), 0n)
  return (
    <div className="mt-4 space-y-4">
      {card.kind === "sale" && card.sums !== false && goods.length > 1 && (
        <Block title={t("best")} testId="cost-best">
          <ul className="space-y-4">
            {goods.slice(0, 6).map((one) => (
              <li key={one.itemId}>
                <div className="flex justify-between gap-3"><b className="min-w-0 break-words leading-snug">{one.itemName}</b><b className={cn("whitespace-nowrap tabular-nums", one.earned < 0n ? "text-red-700 dark:text-red-300" : "text-emerald-800 dark:text-emerald-300")}>{one.earned < 0n ? "−" : "+"}{money(one.earned)}</b></div>
                <span className="my-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full" style={{ width: width(one.sold > one.spent ? one.sold : one.spent, most > one.spent ? most : one.spent) }} aria-hidden>
                  <span className={cn("block h-full", PART.cost)} style={{ width: one.earned > 0n ? width(one.spent, one.sold) : "100%" }} />{one.earned > 0n && <span className={cn("block h-full flex-1", PART.earned)} />}
                </span>
                <p className="text-sm leading-snug text-muted-foreground">{t("soldFor", { sold: money(one.sold), cost: money(one.spent) })}</p>
              </li>
            ))}
          </ul>
        </Block>
      )}
      <Block title={t("whoTitle")} testId="cost-who"><p className="text-sm leading-relaxed text-muted-foreground">{t(card.kind === "sale" ? "whoSale" : "who")}</p></Block>
    </div>
  )
}
