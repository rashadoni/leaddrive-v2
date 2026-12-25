"use client"

import { useTranslations } from "next-intl"
import { Chip } from "@/components/person-card/kit"
import type { FindingBrand } from "@/lib/social/findings/store"

/** The brands to choose from; those the company has paused stand after the rest and are said to be paused. */
export function BrandChips({ brands, chosen, onChoose }: { brands: FindingBrand[]; chosen: string | null; onChoose: (id: string | null) => void }) {
  const t = useTranslations("socialFindings")
  if (brands.length < 2) return null
  const paused = brands.filter((brand) => !brand.active)
  const chip = (brand: { id: string | null; name: string }) => <Chip key={brand.id ?? "all"} pressed={chosen === brand.id} onClick={() => onChoose(brand.id)}>{brand.name}</Chip>
  return (
    <div role="group" aria-label={t("brand")} className="flex flex-wrap items-center gap-2">
      {[{ id: null, name: t("allBrands") }, ...brands.filter((brand) => brand.active)].map(chip)}
      {paused.length > 0 && <span data-testid="brands-paused" className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed px-3 py-1.5"><span className="text-sm text-muted-foreground">{t("pausedBrands")}</span>{paused.map(chip)}</span>}
    </div>
  )
}
