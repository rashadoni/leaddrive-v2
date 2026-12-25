"use client"

/** What a receipt says of the e-qaimə it was made from (ERP card 024a): whether all of it came, what is not on a shelf, and that the supplier took it back. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { EQAIME_PAGE } from "@/components/erp/eqaime-list"
import { Block, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"

const money = (amount: string) => formatFigure(amount.replace("-", ""), SCALE.money)

export function EqaimeOfDocument({ card }: { card: DocumentCard }) {
  const t = useTranslations("erpWork.incoming.glance")
  const paper = useTranslations("erpWork.incoming.paper")
  const { day } = useDays(undefined, true)
  const one = card.eqaime
  if (!one) return null
  const sums = card.sums !== false
  const off = /[1-9]/.test(one.difference)
  const apart = one.short.length > 0 || off
  return (
    <Block title={t("title", { serial: one.serial })} side={one.cancelled ? <Tag tone="bad">{t("cancelledMark")}</Tag> : apart ? <Tag tone="hot">{t("differs")}</Tag> : <Tag tone="good">{t("matchesMark")}</Tag>} testId="document-eqaime">
      {one.cancelled && <div className="mb-3 flex flex-wrap items-center gap-3.5 rounded-2xl bg-destructive/8 p-3.5" role="alert" data-testid="eqaime-cancelled"><Picture name="negative" size="sm" /><p className="min-w-0 flex-1 basis-56 font-semibold leading-snug">{t("cancelled")}</p></div>}
      <p className="text-muted-foreground">{t("text", { day: day(`${one.day}T00:00:00`) })}.{!apart && ` ${t("matches")}.`}{one.billed && ` ${t("billed")}`}</p>
      {apart && (
        <div className="mt-3 rounded-2xl bg-primary/8 p-3.5" data-testid="eqaime-difference">
          <ul className="space-y-1">{one.short.map((line) => <li key={line.itemId} className="break-words">{t("short", { item: line.itemName, expected: plainQuantity(line.expected), came: plainQuantity(line.came), unit: line.unit })}</li>)}</ul>
          {sums && off && <p className="mt-1.5 font-semibold">{t(one.difference.startsWith("-") ? "more" : "less", { sum: money(one.difference) })}</p>}
          <p className="mt-1.5 text-sm text-muted-foreground">{t("ask")}</p>
        </div>
      )}
      {one.outside.length > 0 && (
        <div className="mt-3" data-testid="eqaime-outside">
          <h3 className="text-sm font-semibold text-muted-foreground">{t("outside")}</h3>
          <ul className="divide-y">{one.outside.map((line, index) => (
            <li key={index} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{line.kind === "line" ? line.name : paper(`extra.${line.kind}`)}</span>{sums && <span className="whitespace-nowrap tabular-nums">{line.total.startsWith("-") ? "−" : ""}{money(line.total)} ₼</span>}</li>
          ))}</ul>
        </div>
      )}
      <Button asChild variant="outline" className="mt-3 min-h-10"><Link href={`${EQAIME_PAGE}/${one.id}`} data-testid="open-eqaime">{t("open")}</Link></Button>
    </Block>
  )
}
