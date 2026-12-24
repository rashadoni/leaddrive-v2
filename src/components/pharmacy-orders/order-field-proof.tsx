"use client"

import { useLocale, useTranslations } from "next-intl"
import { CalendarDays, Camera, Clock3, MapPin } from "lucide-react"
import { VisitPhotoGrid, type VisitPhoto } from "@/components/mtm/visit-photo-grid"
import type { OrderFieldCheck, OrderRuleKey } from "@/lib/mtm/agent-order-rules"
import { cn } from "@/lib/utils"
import { formatOrderDate } from "./phone-order-format"

export type OrderFieldProofValue = {
  check: OrderFieldCheck | null
  point: { latitude: number; longitude: number; accuracyMeters: number | null } | null
  visit: { id: string; checkInAt: string; checkOutAt: string | null } | null
  photos: VisitPhoto[]
}

/**
 * «Harada yazılıb» on an agent's order (owner, 2026-12-24, «Sifariş
 * qaydaları»): where the agent was, whether it was his route day, the visit's
 * time and its shelf photos — what the company's order rules found when the
 * order arrived. A rule set to «Var» that the order did not meet is marked;
 * one set to «Məcburi» never reaches here unmet.
 */
export function OrderFieldProof({ field, takenAt }: { field: OrderFieldProofValue; takenAt: string }) {
  const t = useTranslations("pharmacyPhoneOrders.field")
  const locale = useLocale()
  const check = field.check
  if (!check && !field.visit) return null
  const missed = new Set<OrderRuleKey>(check?.missed ?? [])
  const meters = (value: number | null) => (value === null ? "" : new Intl.NumberFormat(locale).format(Math.round(value)))

  const rows: Array<{ key: string; icon: typeof MapPin; text: string; missed: boolean }> = []
  if (check) {
    const place = check.place === "at_client"
      ? t("atClient", { distance: meters(check.distanceMeters), radius: meters(check.radiusMeters) })
      : check.place === "outside" ? t("outside", { distance: meters(check.distanceMeters), radius: meters(check.radiusMeters) })
        : check.place === "unknown" ? t("placeUnknown") : t("noVisit")
    rows.push({ key: "place", icon: MapPin, text: place, missed: missed.has("atClient") })
    if (check.onRoute !== null || check.rules.routeDay !== "off") {
      rows.push({ key: "route", icon: CalendarDays, text: t(check.onRoute ? "onRoute" : "offRoute"), missed: missed.has("routeDay") })
    }
  }
  if (field.visit) {
    rows.push({ key: "time", icon: Clock3, text: t("visitTime", { start: formatOrderDate(field.visit.checkInAt, locale, "time"), order: formatOrderDate(takenAt, locale, "time") }), missed: false })
  }
  const photosAtOrder = check?.photos ?? null
  rows.push({
    key: "photos", icon: Camera,
    text: photosAtOrder !== null && photosAtOrder < field.photos.length ? t("photosLater", { count: field.photos.length, atOrder: photosAtOrder }) : t("photos", { count: field.photos.length }),
    missed: missed.has("shelfPhoto"),
  })

  return (
    <section data-testid="order-field-proof" className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.key} data-field-row={row.key} data-missed={row.missed ? "true" : "false"}
            className={cn("flex items-start gap-2.5 rounded-lg px-3 py-2 text-sm", row.missed ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-muted/50")}>
            <row.icon className={cn("mt-0.5 h-4 w-4 shrink-0", row.missed ? "text-amber-600" : "text-muted-foreground")} aria-hidden="true" />
            <span className="min-w-0">
              {row.text}
              {row.missed ? <span className="mt-0.5 block text-xs font-semibold">{t("ruleMissed")}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {field.photos.length ? (
        <div className="mt-3">
          <VisitPhotoGrid photos={field.photos} formatTime={(value) => formatOrderDate(value, locale, "time")}
            openLabel={(index) => t("openPhoto", { index })} titleLabel={(index) => t("photoTitle", { index })} />
        </div>
      ) : null}
    </section>
  )
}
