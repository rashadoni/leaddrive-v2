import { prisma } from "@/lib/prisma"
import { monitoringSourceIdentityRole } from "@/lib/social/monitoring-source-identity"
import { participatesInSchedule, SCHEDULABLE_SOURCE_STATUSES, SCHEDULE_SOURCE_SELECT, SOURCE_OVERDUE_GRACE_MINUTES, type ScheduleSourceRow } from "@/lib/social/monitoring-schedule-status"
import { getSocialMonitoringSettings } from "@/lib/social/monitoring-settings"
import { isNewsWatchSettings } from "@/lib/social/news-watch/places"
import { MAIN_PLACES } from "./model"
import { panelFigures, type PanelAsk, type PanelFigures } from "./panel"
import { placeStatus, type PlaceSource, type PlaceStatus } from "./places"
import { loadFindingFacts, readBrands, readViews, withoutLegal, type FindingBrand, type FindingView } from "./store"

export interface PanelPage extends Omit<PanelFigures, "waiting" | "places"> {
  brands: FindingBrand[]
  /** Anything was ever found: a company that has just begun is spoken to otherwise. */
  any: boolean
  places: Array<PanelFigures["places"][number] & PlaceStatus>
  waiting: number
  first: FindingView | null
  capped: boolean
}

type SourceRow = Omit<ScheduleSourceRow, "subjectSources"> & {
  lastSuccessfulAt: Date | null
  collectorRuns: Array<{ status: string; foundCount: number; finishedAt: Date | null }>
  subjectSources: Array<ScheduleSourceRow["subjectSources"][number] & { subjectId: string }>
}

/**
 * An error stays on the source even when the search itself answered — one video with its comments closed is enough. So
 * the last finished run is asked what came of it; a source without runs is judged by its error alone.
 */
function outcomeOf(row: SourceRow): Pick<PlaceSource, "failed" | "succeededAt"> {
  const run = row.collectorRuns[0]
  const answered = Boolean(run && (run.status === "success" || run.status === "partial" || run.foundCount > 0))
  const at = [row.lastSuccessfulAt, answered ? run.finishedAt : null].filter((date): date is Date => Boolean(date)).sort((a, b) => b.getTime() - a.getTime())
  return { failed: Boolean(row.lastError) && !answered, succeededAt: at[0] ?? null }
}

/** The searches of what others write; the brand's own pages are not a search. */
export async function readSources(organizationId: string, now: Date): Promise<PlaceSource[]> {
  const [settings, organization, rows] = await Promise.all([
    getSocialMonitoringSettings(organizationId),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }),
    prisma.monitoringSource.findMany({
      where: { organizationId, status: { not: "disabled" } },
      select: { ...SCHEDULE_SOURCE_SELECT, lastSuccessfulAt: true, collectorRuns: { where: { status: { in: ["success", "partial", "failed"] } }, orderBy: { startedAt: "desc" }, take: 1, select: { status: true, foundCount: true, finishedAt: true } }, subjectSources: { select: { ...SCHEDULE_SOURCE_SELECT.subjectSources.select, subjectId: true } } },
    }) as Promise<SourceRow[]>,
  ])
  const late = (settings.schedule.cadenceMinutes + SOURCE_OVERDUE_GRACE_MINUTES) * 60_000
  return rows
    .filter((row) => row.ownership !== "owned" && monitoringSourceIdentityRole(row.subjectSources) === "external")
    // The news watch reads open Telegram channels too: what it finds there must not stand under «not looked for».
    .flatMap((row) => (isNewsWatchSettings(row.settings) ? [row.platform, "telegram"] : [row.platform]).map((place) => ({
      place,
      brands: [...new Set(row.subjectSources.map((link) => link.subjectId))],
      automatic: settings.schedule.enabled && SCHEDULABLE_SOURCE_STATUSES.includes(row.status) && participatesInSchedule(row, organization?.settings),
      ...outcomeOf(row),
      overdue: Boolean(row.lastCheckedAt && row.lastCheckedAt.getTime() + late <= now.getTime()),
      createdAt: row.createdAt,
      checkedAt: row.lastCheckedAt,
    })))
}

/** Each place as it stands for the brands looked after now; the brands missing there are named. */
export async function loadPlaces(organizationId: string, now = new Date()): Promise<Array<PlaceStatus & { place: string }>> {
  const [brands, sources] = await Promise.all([readBrands(organizationId), readSources(organizationId, now)])
  const active = brands.filter((brand) => brand.active)
  const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]))
  // Read together with the news sites: named on its own wherever that is on (owner 2026-12-26: «телеграм разве не подключал?»).
  const places = sources.some((source) => source.place === "telegram") ? [...MAIN_PLACES, "telegram"] : [...MAIN_PLACES]
  return places.map((place) => {
    const status = placeStatus(place, sources, (active.length ? active : brands).map((brand) => brand.id), now)
    return { place, ...status, missing: status.missing.map((id) => nameOf.get(id) ?? id) }
  })
}

export async function loadPanel(organizationId: string, ask: PanelAsk, viewer: { mayLegal: boolean }, now = new Date()): Promise<PanelPage> {
  const [read, brands, sources, aliases] = await Promise.all([
    loadFindingFacts(organizationId, now),
    readBrands(organizationId),
    readSources(organizationId, now),
    prisma.monitoringSubjectAlias.findMany({ where: { organizationId, isNegative: false }, select: { value: true } }) as Promise<Array<{ value: string }>>,
  ])
  const facts = viewer.mayLegal ? read.facts : withoutLegal(read.facts)
  const places = [...MAIN_PLACES, ...new Set(facts.filter((fact) => !fact.own && !(MAIN_PLACES as readonly string[]).includes(fact.place)).map((fact) => fact.place))]
  const { waiting, ...figures } = panelFigures(facts, ask, read, [...brands.map((brand) => brand.name), ...aliases.map((alias) => alias.value)], places)
  // With every brand paused the places are stopped, not unconnected.
  const active = brands.filter((brand) => brand.active)
  const looked = ask.brand ? [ask.brand] : (active.length ? active : brands).map((brand) => brand.id)
  const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]))
  return {
    ...figures,
    brands,
    any: facts.length > 0,
    places: figures.places.map((figure) => {
      const status = placeStatus(figure.place, sources, looked, now)
      return { ...figure, ...status, missing: status.missing.map((id) => nameOf.get(id) ?? id) }
    }),
    waiting: waiting.length,
    first: (await readViews(organizationId, waiting.slice(0, 1), viewer.mayLegal))[0] ?? null,
    capped: read.capped,
  }
}
