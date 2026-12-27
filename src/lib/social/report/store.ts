import { prisma } from "@/lib/prisma"
import { dayOf, MAIN_PLACES } from "@/lib/social/findings/model"
import { readSources } from "@/lib/social/findings/panel-store"
import { placeStatus } from "@/lib/social/findings/places"
import { loadFindingFacts, readBrands, readViews, withoutLegal, type FindingBrand } from "@/lib/social/findings/store"
import { localDateTimeToUtc } from "@/lib/timezone"
import { daysBetween, onePerStory, reportFigures, type ReportPost, type SocialReport } from "./model"

export interface ReportAsk {
  brand: string | null
  days: number
  /** The first day, when the period was chosen by its dates: `days` is then counted from it. */
  from?: string | null
  /** The last day of the period, «YYYY-MM-DD»; null — today. */
  to?: string | null
  posts: number
  /** Everything found, not the unhappy only: the Excel file. */
  every?: boolean
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** Null — no such brand here. */
export async function loadReport(organizationId: string, ask: ReportAsk, viewer: { mayLegal: boolean }, now = new Date()): Promise<{ report: SocialReport; brands: FindingBrand[] } | null> {
  const [read, brands, sources, aliases] = await Promise.all([
    loadFindingFacts(organizationId, now),
    readBrands(organizationId),
    readSources(organizationId, now),
    prisma.monitoringSubjectAlias.findMany({ where: { organizationId, isNegative: false }, select: { value: true } }) as Promise<Array<{ value: string }>>,
  ])
  const chosen = ask.brand ? brands.find((brand) => brand.id === ask.brand) : null
  if (ask.brand && !chosen) return null
  const facts = viewer.mayLegal ? read.facts : withoutLegal(read.facts)
  const today = dayOf(now, read.zone)
  // A day that has not come yet ends the period today.
  const last = ask.to && ask.to < today ? ask.to : null
  const days = ask.from ? Math.max(1, daysBetween(ask.from, last ?? today)) : ask.days
  const until = last ? new Date(localDateTimeToUtc(`${nextDay(last)}T00:00`, read.zone).getTime() - 1) : now
  const clock = { zone: read.zone, now: until < now ? until : now }
  const found = [...new Set(facts.filter((fact) => !fact.own).map((fact) => fact.place))]
  const places = [...MAIN_PLACES, ...found.filter((place) => !(MAIN_PLACES as readonly string[]).includes(place))]
  const { bad, all, ...figures } = reportFigures(facts, { brand: ask.brand, days }, clock, [...brands.map((brand) => brand.name), ...aliases.map((alias) => alias.value)], places)

  const active = brands.filter((brand) => brand.active)
  const looked = chosen ? [chosen.id] : (active.length ? active : brands).map((brand) => brand.id)
  const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]))
  const shown = (ask.every ? all.map((fact) => ({ fact, alike: 0 })) : onePerStory(bad)).slice(0, ask.posts)
  const views = await readViews(organizationId, shown.map(({ fact }) => fact), viewer.mayLegal)
  const of = new Map(shown.map((one) => [one.fact.id, one]))
  const posts = views.map((view): ReportPost => ({
    id: view.id, place: view.place, tone: view.tone, brands: view.brands.flatMap((id) => nameOf.get(id) ?? []), author: view.author, handle: view.handle, at: view.at,
    found: of.get(view.id)?.fact.at.getTime() === of.get(view.id)?.fact.createdAt.getTime(), reactions: of.get(view.id)?.fact.reactions ?? 0, views: of.get(view.id)?.fact.views ?? 0, alike: of.get(view.id)?.alike ?? 0, reprints: view.reprints.length,
    text: view.title ? [view.title, view.text].filter(Boolean).join(". ") : view.text, url: view.url, decision: view.decision?.kind ?? null,
  }))
  return {
    brands,
    report: {
      ...figures, posts, brand: chosen?.name ?? null, brands: (chosen ? [chosen] : brands).map((brand) => brand.name), zone: read.zone, capped: read.capped,
      silent: MAIN_PLACES.filter((place) => ["paused", "fail", "none"].includes(placeStatus(place, sources, looked, now).state)),
    },
  }
}
