"use client"

/**
 * «Panel» of «Склад» (the owner's mock-up docs/mockups/warehouse of 2026-12-20: «да»): the way into the module as a wall
 * of tiles — each tile is one job said in plain words, with the name of its document under it. Only what already opens
 * is on it. A new screen of the warehouse gets its tile here, or a place among the directories below.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronRight } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"

export const WAREHOUSE_WALL = [
  { block: "in", tiles: [["receive", "/warehouse/receipts"], ["surplus", "/warehouse/surpluses"], ["opening", "/warehouse/opening-stock"]] },
  { block: "out", tiles: [["sale", "/warehouse/sales"], ["own", "/warehouse/requisitions"], ["writeoff", "/warehouse/write-offs"]] },
  { block: "here", tiles: [["stock", "/warehouse/reports/stock"], ["transfer", "/warehouse/transfers"], ["count", "/warehouse/stocktakings"]] },
  { block: "control", tiles: [["turnover", "/warehouse/reports/turnover"], ["negative", "/warehouse/reports/negative"]] },
] as const
/** The directories and the settings, by the name the menu gives them. */
export const WAREHOUSE_DIRECTORIES = [
  ["warehouseNomenclature", "/warehouse/nomenclature"], ["warehouseWarehouses", "/warehouse/warehouses"], ["warehouseCounterparties", "/warehouse/counterparties"],
  ["warehouseUnits", "/warehouse/units"], ["warehouseNomenclatureGroups", "/warehouse/nomenclature-groups"], ["warehouseFileLoad", "/warehouse/file-load"],
  ["warehouseOtherIncomeExpenses", "/warehouse/other-income-expenses"], ["warehouseCostItems", "/warehouse/cost-items"], ["warehousePosting", "/warehouse/posting"],
] as const

export function WarehousePanel() {
  const t = useTranslations("erpSections.warehouse")
  const menu = useTranslations("nav")
  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader title={t("title")} description={<p className="text-sm text-muted-foreground">{t("hint")}</p>} />
      {/* The wall is laid out by its own width: the menu beside it may be open or folded. */}
      <div className="@container" data-testid="warehouse-panel">
        <div className="grid gap-4 @[900px]:grid-cols-2">
          {WAREHOUSE_WALL.map(({ block, tiles }) => (
            <section key={block} className="rounded-2xl border bg-card p-4 md:p-5" aria-label={t(`blocks.${block}`)}>
              <h2 className="mb-3 text-lg font-bold">{t(`blocks.${block}`)}</h2>
              <div className="grid gap-2.5 @[620px]:grid-cols-2 @[900px]:grid-cols-1 @[1160px]:grid-cols-2">
                {tiles.map(([tile, href]) => (
                  <Link key={tile} href={href} data-testid={`panel-${tile}`}
                    className="group flex min-h-20 items-center gap-3 rounded-2xl border border-transparent bg-muted/50 p-3 transition-colors last:odd:col-span-full hover:border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                    {/* The drawing stands on white in the dark theme too: its dark blue would be lost there. */}
                    <span className="grid size-13 shrink-0 place-items-center rounded-2xl bg-white shadow-sm">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/icons/warehouse/${tile}.svg`} alt="" width={36} height={36} />
                    </span>
                    <span className="min-w-0 grow">
                      <span className="block font-semibold leading-snug">{t(`tiles.${tile}.name`)}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{t(`tiles.${tile}.text`)}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border bg-card p-4 md:px-5" aria-label={t("directories")} data-testid="warehouse-directories">
        <h2 className="font-bold">{t("directories")}</h2>
        <div className="flex flex-wrap gap-2">
          {WAREHOUSE_DIRECTORIES.map(([key, href]) => <Button key={href} asChild variant="outline" size="sm"><Link href={href}>{menu(key)}</Link></Button>)}
        </div>
      </section>
    </div>
  )
}
