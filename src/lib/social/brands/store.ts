import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { MAIN_PLACES, countShelves, matchFindings, type FindingTone } from "@/lib/social/findings/model"
import { readSources } from "@/lib/social/findings/panel-store"
import { placeStatus, type PlaceSource, type PlaceState } from "@/lib/social/findings/places"
import { loadFindingFacts } from "@/lib/social/findings/store"
import { normalizeGoogleAlertsRssUrl } from "@/lib/social/google-alerts-rss"
import { createOrUpdateMonitoringProfile, pickCanonicalScenario, resumeMonitoringProfile, setMonitoringProfileStatus } from "@/lib/social/monitoring-profiles"
import { getMonitoringScenariosUncached, MONITORING_SCENARIO_PLATFORMS, type MonitoringScenario, type MonitoringScenarioPlatform } from "@/lib/social/monitoring-scenarios"
import { buildMonitoringDuplicateWhere, normalizeMonitoringSourceInput } from "@/lib/social/monitoring-source"
import { MONITORING_IDENTITY_RELATION_TYPES, isMonitoringIdentityRelation, monitoringSourcesShareCanonicalIdentity } from "@/lib/social/monitoring-source-identity"
import { normalizeSubjectTerm, type MonitoringSubjectAliasInput, type MonitoringSubjectAliasKind, type MonitoringSubjectType } from "@/lib/social/monitoring-subjects"
import { brandWords, distinct, isNotAlias, isSearchedAlias, notWords, readPage, searchOf, wordKey } from "./model"

export interface BrandPage { url: string; place: string }
export interface BrandPlace { place: string; on: boolean; state: PlaceState; at: string | null }
export interface BrandCard { id: string; name: string; logoUrl: string | null; active: boolean; places: BrandPlace[]; week: { total: number } & Record<FindingTone, number> }
export interface BrandView extends Omit<BrandCard, "week"> {
  words: string[]
  not: string[]
  pages: BrandPage[]
  /** Paid; not chosen is off. */
  comments: boolean
  /** News sites are searched through a Google Alerts link; the link itself is never sent back. */
  newsLink: boolean
  /** Azerbaijani news sites and open Telegram channels, read every quarter of an hour. Free. */
  newsWatch: boolean
  /** Of it, only what is not about another country alone. */
  newsHomeOnly: boolean
  version: string
}
export interface BrandInput {
  name: string
  words: string[]
  not: string[]
  pages: string[]
  places: string[]
  comments: boolean
  newsLink?: string | null
  newsWatch?: boolean
  newsHomeOnly?: boolean
}

export class BrandError extends Error {
  constructor(readonly code: "NOT_FOUND" | "STALE" | "EXISTS" | "PAGE" | "PAGE_TAKEN" | "NEWS_LINK" | "NOT_IS_WORD", readonly detail?: Record<string, unknown>) { super(code) }
}

const subjectSelect = {
  id: true, name: true, type: true, status: true, exclusions: true,
  aliases: { select: { kind: true, value: true, language: true, weight: true, isNegative: true, isAmbiguous: true }, orderBy: [{ weight: "desc" }, { value: "asc" }] },
  visualReferences: { where: { status: "active", referenceType: "LOGO" }, orderBy: { updatedAt: "desc" }, take: 1, select: { imageUrl: true } },
  sources: { select: { relationType: true, source: { select: { id: true, platform: true, sourceType: true, url: true, handle: true, settings: true } } } },
} satisfies Prisma.MonitoringSubjectSelect
type Subject = Prisma.MonitoringSubjectGetPayload<{ select: typeof subjectSelect }>

const BRAND_PAGE = "brand_page"
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const isPlace = (place: string): place is MonitoringScenarioPlatform => (MONITORING_SCENARIO_PLATFORMS as readonly string[]).includes(place)
const pageAddress = (source: Subject["sources"][number]["source"]): string | null => source.url ?? (source.handle ? `@${source.handle}` : null)

const readSubjects = (organizationId: string, id?: string): Promise<Subject[]> =>
  prisma.monitoringSubject.findMany({ where: { organizationId, status: { not: "deleted" }, ...(id ? { id } : {}) }, select: subjectSelect, orderBy: { name: "asc" } })

const scenarioOf = (scenarios: readonly MonitoringScenario[], subjectId: string) => pickCanonicalScenario(scenarios.filter((scenario) => scenario.subjectId === subjectId))

function placesOf(subjectId: string, scenario: MonitoringScenario | null, sources: readonly PlaceSource[], now: Date): BrandPlace[] {
  const chosen: string[] = scenario?.platforms ?? []
  return [...new Set<string>([...MAIN_PLACES, ...chosen])].map((place) => {
    const { state, at } = placeStatus(place, sources, [subjectId], now)
    return { place, on: chosen.includes(place), state, at }
  })
}

function viewOf(subject: Subject, scenario: MonitoringScenario | null, sources: readonly PlaceSource[], now: Date): BrandView {
  const active = subject.status === "active" && scenario?.status === "active"
  const content = {
    name: subject.name,
    words: brandWords(subject.name, subject.aliases, scenario?.search ?? null),
    not: notWords(subject.aliases, subject.exclusions),
    pages: subject.sources.filter((link) => isMonitoringIdentityRelation(link.relationType)).flatMap((link) => { const url = pageAddress(link.source); return url ? [{ url, place: link.source.platform }] : [] }).sort((a, b) => a.url.localeCompare(b.url)),
    comments: scenario?.search.includeExternalComments === true,
    newsLink: scenario?.web?.googleAlertsRssConfigured === true,
    newsWatch: scenario?.web?.newsWatch === true,
    newsHomeOnly: scenario?.web?.newsHomeOnly === true,
  }
  return {
    id: subject.id, logoUrl: subject.visualReferences[0]?.imageUrl ?? null, active, ...content,
    places: placesOf(subject.id, scenario, sources, now),
    version: createHash("sha256").update(JSON.stringify([content, active, scenario?.platforms ?? []])).digest("hex").slice(0, 24),
  }
}

export async function listBrands(organizationId: string, now = new Date()): Promise<{ brands: BrandCard[]; capped: boolean }> {
  const [subjects, scenarios, sources, read] = await Promise.all([readSubjects(organizationId), getMonitoringScenariosUncached(organizationId), readSources(organizationId, now), loadFindingFacts(organizationId, now)])
  const brands = subjects.map((subject) => {
    const scenario = scenarioOf(scenarios, subject.id)
    const count = (tone?: FindingTone) => countShelves(matchFindings(read.facts, { brand: subject.id, days: 7, tone }, read)).any
    return {
      id: subject.id, name: subject.name, logoUrl: subject.visualReferences[0]?.imageUrl ?? null,
      active: subject.status === "active" && scenario?.status === "active",
      places: placesOf(subject.id, scenario, sources, now),
      week: { total: count(), bad: count("bad"), neu: count("neu"), good: count("good") },
    }
  })
  return { brands: [...brands.filter((brand) => brand.active), ...brands.filter((brand) => !brand.active)], capped: read.capped }
}

export async function readBrand(organizationId: string, id: string, now = new Date()): Promise<BrandView> {
  const [[subject], scenarios, sources] = await Promise.all([readSubjects(organizationId, id), getMonitoringScenariosUncached(organizationId), readSources(organizationId, now)])
  if (!subject) throw new BrandError("NOT_FOUND")
  return viewOf(subject, scenarioOf(scenarios, id), sources, now)
}

/** Every alias the words still stand for keeps its own marks; the rest of the vocabulary is not this screen's. */
function aliasesFor(before: Subject | null, words: readonly string[], not: readonly string[]): MonitoringSubjectAliasInput[] {
  const known = before?.aliases ?? []
  const keptWords = new Set(words.map(wordKey))
  const keptNot = new Set(not.map(wordKey))
  const kept = known.filter((alias) => (isNotAlias(alias) ? keptNot.has(wordKey(alias.value)) : !isSearchedAlias(alias) || keptWords.has(wordKey(alias.value))))
  const has = (word: string, negative: boolean) => kept.some((alias) => isNotAlias(alias) === negative && (negative || isSearchedAlias(alias)) && wordKey(alias.value) === wordKey(word))
  return [
    ...kept.map((alias) => ({ ...alias, kind: alias.kind as MonitoringSubjectAliasKind })),
    ...words.filter((word) => !has(word, false)).map((word) => ({ kind: (word.startsWith("#") ? "HASHTAG" : "NAME") as MonitoringSubjectAliasKind, value: word.replace(/^#+/, "") })),
    ...not.filter((word) => !has(word, true)).map((word) => ({ kind: "NEGATIVE" as MonitoringSubjectAliasKind, value: word, isNegative: true })),
  ]
}

/** The client's own page: kept apart from what others write and never collected. */
async function savePages(organizationId: string, userId: string, subject: Pick<Subject, "id" | "sources">, pages: readonly string[]): Promise<void> {
  const own = subject.sources.filter((link) => isMonitoringIdentityRelation(link.relationType) && pageAddress(link.source))
  const gone = own.filter((link) => !pages.includes(pageAddress(link.source)!))
  const added = pages.filter((page) => !own.some((link) => pageAddress(link.source) === page)).map((page) => readPage(page)!)
  if (!gone.length && !added.length) return
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const { source } of gone) {
      await tx.monitoringSubjectSource.deleteMany({ where: { organizationId, subjectId: subject.id, sourceId: source.id } })
      if (record(source.settings).createdFrom === BRAND_PAGE) await tx.monitoringSource.deleteMany({ where: { organizationId, id: source.id, subjectSources: { none: {} } } })
    }
    for (const page of added) {
      const input = normalizeMonitoringSourceInput({ platform: page.place, sourceType: page.place === "web" ? "page" : "profile", url: page.url, ownership: "external", settings: { createdFrom: BRAND_PAGE } } as Parameters<typeof normalizeMonitoringSourceInput>[0])
      const existing = await tx.monitoringSource.findFirst({ where: { organizationId, ...buildMonitoringDuplicateWhere(input) }, select: { id: true } })
      const source = existing ?? await tx.monitoringSource.create({
        data: {
          organizationId, platform: input.platform, sourceType: input.sourceType, url: input.url, handle: input.handle, query: input.query, ownership: input.ownership, collectionMode: input.collectionMode,
          cadenceMinutes: input.cadenceMinutes, keywords: input.keywords, riskLevel: input.riskLevel, status: "paused", settings: input.settings as Prisma.InputJsonValue, createdBy: userId,
        },
        select: { id: true },
      })
      await tx.monitoringSubjectSource.upsert({
        where: { organizationId_subjectId_sourceId: { organizationId, subjectId: subject.id, sourceId: source.id } },
        create: { organizationId, subjectId: subject.id, sourceId: source.id, relationType: "OFFICIAL" },
        update: { relationType: "OFFICIAL" },
      })
    }
  })
}

/** Refused before anything is written. */
async function checked(organizationId: string, input: BrandInput, subject: Subject | null): Promise<BrandInput> {
  const words = distinct([...input.words, input.name])
  const not = distinct(input.not)
  const both = not.find((word) => words.some((one) => wordKey(one) === wordKey(word)))
  if (both) throw new BrandError("NOT_IS_WORD", { word: both })
  if (input.newsLink) { try { normalizeGoogleAlertsRssUrl(input.newsLink) } catch { throw new BrandError("NEWS_LINK") } }
  const own = (subject?.sources ?? []).filter((link) => isMonitoringIdentityRelation(link.relationType)).map((link) => pageAddress(link.source))
  const pages = [...new Set(input.pages.map((page) => page.trim()))].map((page) => {
    if (own.includes(page)) return page
    const read = readPage(page)
    if (!read) throw new BrandError("PAGE", { page })
    return read.url
  })
  const added = [...new Set(pages)].filter((page) => !own.includes(page))
  if (added.length) {
    const taken = await prisma.monitoringSubjectSource.findMany({
      where: { organizationId, relationType: { in: [...MONITORING_IDENTITY_RELATION_TYPES] }, ...(subject ? { subjectId: { not: subject.id } } : {}), subject: { status: { not: "deleted" } } },
      select: { subject: { select: { name: true } }, source: { select: { platform: true, sourceType: true, url: true, handle: true } } },
    }) as Array<{ subject: { name: string }; source: { platform: string; sourceType: string; url: string | null; handle: string | null } }>
    for (const page of added) {
      const { place, url } = readPage(page)!
      const other = taken.find((link) => monitoringSourcesShareCanonicalIdentity({ platform: place, url }, link.source))
      if (other) throw new BrandError("PAGE_TAKEN", { page, brand: other.subject.name })
    }
  }
  return { ...input, name: input.name.trim(), words, not, pages: [...new Set(pages)] }
}

async function write(organizationId: string, userId: string, subject: Subject | null, scenario: MonitoringScenario | null, input: BrandInput): Promise<string> {
  const keptNot = new Set(input.not.map(wordKey))
  const saved = await createOrUpdateMonitoringProfile(organizationId, userId, {
    ...(subject ? { subjectId: subject.id, keepStatus: true } : {}),
    name: input.name,
    type: (subject?.type ?? "BRAND") as MonitoringSubjectType,
    aliases: aliasesFor(subject, input.words, input.not),
    ...(subject ? { exclusions: subject.exclusions.filter((word) => keptNot.has(wordKey(word))) } : {}),
    platforms: input.places.filter(isPlace),
    directions: scenario?.ai.directions.length ? scenario.ai.directions : ["general_reputation"],
    search: searchOf(input.name, input.words, scenario?.search ?? null),
    includeExternalComments: input.comments,
    ...(input.newsWatch !== undefined ? { newsWatch: input.newsWatch } : {}),
    ...(input.newsHomeOnly !== undefined ? { newsHomeOnly: input.newsHomeOnly } : {}),
    ...(input.newsLink !== undefined && input.places.includes("web") ? { googleAlertsRssUrl: input.newsLink } : {}),
  })
  const id = saved.subjectId!
  await savePages(organizationId, userId, { id, sources: subject?.sources ?? [] }, input.pages)
  return id
}

/** Words, places and comments change together: what is recognized is what is searched. A paused brand stays paused. */
export async function saveBrand(organizationId: string, userId: string, id: string, version: string, input: BrandInput): Promise<BrandView> {
  const now = new Date()
  const [[subject], scenarios, sources] = await Promise.all([readSubjects(organizationId, id), getMonitoringScenariosUncached(organizationId), readSources(organizationId, now)])
  if (!subject) throw new BrandError("NOT_FOUND")
  const scenario = scenarioOf(scenarios, id)
  if (viewOf(subject, scenario, sources, now).version !== version) throw new BrandError("STALE")
  await refuseSameName(organizationId, input.name, id)
  await write(organizationId, userId, subject, scenario, await checked(organizationId, input, subject))
  return readBrand(organizationId, id)
}

async function refuseSameName(organizationId: string, name: string, except?: string): Promise<void> {
  const rows = await prisma.monitoringSubject.findMany({ where: { organizationId, status: { not: "deleted" }, ...(except ? { id: { not: except } } : {}) }, select: { id: true, name: true } }) as Array<{ id: string; name: string }>
  const same = rows.find((row) => normalizeSubjectTerm(row.name) === normalizeSubjectTerm(name))
  if (same) throw new BrandError("EXISTS", same)
}

export async function createBrand(organizationId: string, userId: string, input: BrandInput): Promise<BrandView> {
  await refuseSameName(organizationId, input.name)
  const id = await write(organizationId, userId, null, null, await checked(organizationId, input, null))
  return readBrand(organizationId, id)
}

/** The whole brand at once: its recognition, its searches and their sources. Switching on never begins paid comments. */
export async function switchBrand(organizationId: string, userId: string, id: string, active: boolean): Promise<BrandView> {
  const brand = await readBrand(organizationId, id)
  if (active) await resumeMonitoringProfile(organizationId, id, userId, { includeExternalComments: brand.comments })
  else await setMonitoringProfileStatus(organizationId, id, "paused")
  return readBrand(organizationId, id)
}
