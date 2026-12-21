/**
 * The attribution model an organization has without making one.
 *
 * Owner 2026-12-05, mockup «Маркетинг» («Давай»): the menu lost «Модели
 * атрибуции» with the note «убрано: считается само». Until then it did not:
 * touches were recorded on their own, but «Результаты» (/campaign-roi) showed
 * attributed revenue only after someone created a model on /attribution/models
 * and pressed «Пересчитать», and neither the recompute nor the drain was in any
 * crontab.
 *
 * So an organization that runs campaigns and has no attribution model at all
 * gets one, active and default, marked for the drain to compute at once
 * (`recomputeRequestedAt`). It is a real row: the models page lists it, an
 * admin can replace it with a model of their own or archive it, and the screen
 * that reads «the default model» (campaign-roi) reads it like any other.
 *
 * - **Linear, not last touch.** «Результаты» already promises it — «стоимость
 *   каждой выигранной сделки распределяется по всем кампаниям, что её
 *   коснулись» (campaignRoi.attributedHint) — and the direct figure beside it
 *   already credits one campaign, the deal's own, in full. With the engagement
 *   weighting every model goes through, a click still weighs more than an open
 *   and an open more than a delivery.
 * - **Only when there is no model at all**, archived ones included. Archiving
 *   every model is a decision; recreating one behind it would overrule it.
 *   Deleting the last one is not: a deleted model leaves no row to read a
 *   decision from, and the default comes back on the next drain.
 * - **Only for organizations with a campaign.** Without one there is nothing
 *   to credit, and the nightly sweep would walk every deal of the org for
 *   nothing.
 *
 * Runs under the RLS bypass of its callers, the two attribution crons.
 */
import { prisma } from "@/lib/prisma"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import type { Locale } from "@/i18n/routing"
import type { AttributionModelType } from "./types"

export const DEFAULT_ATTRIBUTION_MODEL_TYPE: AttributionModelType = "linear"

const NAME: Record<Locale, string> = {
  ru: "Все касания (по умолчанию)",
  az: "Bütün təmaslar (standart)",
  en: "All touches (default)",
}

const DESCRIPTION: Record<Locale, string> = {
  ru: "Создана автоматически. Доход выигранной сделки делится между всеми кампаниями, которые касались клиента: клик весит больше открытия, открытие — больше доставки. Пересчитывается сама. Можно заменить своей моделью.",
  az: "Avtomatik yaradılıb. Udulmuş sövdələşmənin gəliri müştəriyə toxunan bütün kampaniyalar arasında bölünür: klik açılışdan, açılış çatdırılmadan çox sayılır. Özü yenidən hesablanır. Öz modelinizlə əvəz edə bilərsiniz.",
  en: "Created automatically. A won deal's revenue is split between every campaign that touched the customer: a click weighs more than an open, an open more than a delivery. Recalculated on its own. You can replace it with a model of your own.",
}

export function defaultAttributionModelText(locale: Locale): { name: string; description: string } {
  return { name: NAME[locale], description: DESCRIPTION[locale] }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "P2002")
}

/**
 * Give every organization that runs campaigns and has no attribution model its
 * default one. Returns the organizations that got it. Never throws for one
 * organization: a failure there is logged and the others go on.
 */
export async function ensureDefaultAttributionModels(now: Date = new Date()): Promise<{ created: string[] }> {
  const withCampaigns = (await prisma.campaign.groupBy({ by: ["organizationId"] })) as { organizationId: string }[]
  if (withCampaigns.length === 0) return { created: [] }

  const orgs = (await prisma.organization.findMany({
    where: {
      id: { in: withCampaigns.map((row) => row.organizationId) },
      isActive: true,
      attributionModels: { none: {} },
    },
    select: { id: true, settings: true },
  })) as { id: string; settings: unknown }[]

  const created: string[] = []
  for (const org of orgs) {
    const text = defaultAttributionModelText(organizationLocale(org.settings))
    try {
      await prisma.attributionModel.create({
        data: {
          organizationId: org.id,
          name: text.name,
          description: text.description,
          modelType: DEFAULT_ATTRIBUTION_MODEL_TYPE,
          config: {},
          status: "active",
          isDefault: true,
          recomputeRequestedAt: now,
        },
      })
      created.push(org.id)
    } catch (error) {
      // Two ticks at once: the other one created it (one default per org, one
      // name per org). Nothing to do.
      if (isUniqueViolation(error)) continue
      console.error("[attribution] default model for", org.id, "failed:", error)
    }
  }
  return { created }
}
