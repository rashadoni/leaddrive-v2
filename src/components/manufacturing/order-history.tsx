"use client"

import { useLocale, useTranslations } from "next-intl"
import { formatDateTime } from "@/lib/format-date"
import { useWorkshopText } from "@/components/manufacturing/workshop"

export interface OrderEvent { id: string; type: string; at: string; by: string | null; data: Record<string, unknown> | null }

/** What happened to the order and who did it, newest first. An event of a kind this screen does not know is skipped. */
export function OrderHistory({ events }: { events: OrderEvent[] }) {
  const t = useTranslations("manufacturing.history")
  const tc = useTranslations("manufacturing.common")
  const tp = useTranslations("manufacturing.problems")
  const say = useWorkshopText()
  const locale = useLocale()

  const line = (event: OrderEvent): string | null => {
    const text = (key: string) => (typeof event.data?.[key] === "string" ? (event.data[key] as string) : "")
    switch (event.type) {
      case "created": return t("created", { version: Number(event.data?.version ?? 1) })
      case "stage_started": return t("stage_started", { stage: text("stage") })
      case "stage_done": return t("stage_done", { stage: text("stage"), time: say.time(Number(event.data?.minutes ?? 0)) })
      case "stage_reopened": return t("stage_reopened", { stage: text("stage") })
      case "assigned": return t("assigned", { stage: text("stage"), person: text("to") || tc("nobody") })
      case "materials_asked": return t("materials_asked", { request: text("request") })
      case "material": return text("state") === "have" ? t("material_have", { name: text("name") }) : t("material_buy", { name: text("name") })
      case "problem": {
        const kind = tp.has(text("problem") as never) ? tp(text("problem") as never) : text("problem")
        return [t("problem", { problem: kind, stage: text("stage") }), text("note")].filter(Boolean).join(". ")
      }
      case "edited": return text("dueTo") ? t("dueMoved", { from: say.day(text("dueFrom")), to: say.day(text("dueTo")) }) : t("edited")
      case "cancelled": return t("cancelled", { reason: text("reason") })
      case "resolved": case "ready": case "delivered": case "reopened": case "overdue": return t(event.type)
      default: return null
    }
  }
  return (
    <ol className="grid gap-3 p-4 text-sm">
      {events.map((event) => {
        const words = line(event)
        return words && (
          <li key={event.id} className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[150px_minmax(0,1fr)]">
            <time dateTime={event.at} className="text-[13px] tabular-nums text-muted-foreground">{formatDateTime(event.at, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
            <span className="min-w-0 break-words">{words}{event.by && <span className="text-muted-foreground"> · {event.by}</span>}</span>
          </li>
        )
      })}
    </ol>
  )
}
