import { createHash } from "crypto"
import { prisma } from "@/lib/prisma"
import { observationContextForCollector, routeExecutionMetadata, targetScopedObservationIdempotencyKey } from "@/lib/social/collector-observation-context"
import { ingestMentionWithResult } from "@/lib/social/ingest-mention"
import type { MonitoringCollectorResult, MonitoringSourceForRun } from "@/lib/social/monitoring-collector"
import { requiredMatchTermsForSource } from "@/lib/social/search-index-adapter"
import { mentionsPhrase } from "@/lib/social/subject-relevance"
import { isAbroadOnly, ownNames } from "./abroad"
import { isHomeOnlySettings, NEWS_PLACES } from "./places"
import { readPlace, type NewsItem } from "./read"

export const NEWS_WATCH_VERSION = "news-watch-v1"
/** A feed holds a day or two; what is older than this is not news any more. */
const LOOKBACK_MS = 48 * 60 * 60_000
const AT_ONCE = 5
const MAX_NEW = 60

/** What this process has already offered for these words: a refused article is not weighed again every quarter of an hour. */
const offered = new Map<string, Set<string>>()

const externalIdOf = (item: NewsItem): string =>
  `news:${item.place.kind === "telegram" ? "tg" : "site"}:${createHash("sha256").update(item.url).digest("hex")}`

const result = (status: MonitoringCollectorResult["status"], counts: { found?: number; fresh?: number; known?: number; refused?: number }, error: string | null, rawStats: Record<string, unknown>): MonitoringCollectorResult => ({
  status, foundCount: counts.found ?? 0, newCount: counts.fresh ?? 0, duplicateCount: counts.known ?? 0, ignoredCount: counts.refused ?? 0, error,
  rawStats: { provider: "news_watch", freeRoute: true, policyVersion: NEWS_WATCH_VERSION, ...rawStats },
})

/** Reads every place once and keeps the items that carry one of the brand's phrases, however Azerbaijani declines it. */
export async function runNewsWatchCollector(source: MonitoringSourceForRun, now = new Date()): Promise<MonitoringCollectorResult> {
  const { terms, scenarioNames } = await requiredMatchTermsForSource(source)
  if (terms.length === 0) return result("success", {}, null, { skippedReason: "no_terms" })

  const failed: Array<{ place: string; error: string }> = []
  const items: NewsItem[] = []
  for (let from = 0; from < NEWS_PLACES.length; from += AT_ONCE) {
    await Promise.all(NEWS_PLACES.slice(from, from + AT_ONCE).map(async (place) => {
      try { items.push(...await readPlace(place)) }
      catch (error) { failed.push({ place: place.url, error: error instanceof Error ? error.message : "unreadable" }) }
    }))
  }
  const stats = { places: NEWS_PLACES.length, failed, read: items.length }
  if (failed.length === NEWS_PLACES.length) return result("failed", {}, "news_watch_unreachable", stats)

  const since = now.getTime() - LOOKBACK_MS
  const until = now.getTime() + 5 * 60_000
  const homeOnly = isHomeOnlySettings(source.settings)
  const names = scenarioNames.flatMap((name) => ownNames(name, terms))
  let abroad = 0
  const hits = new Map<string, { item: NewsItem; term: string }>()
  for (const item of items) {
    if (item.publishedAt.getTime() < since || item.publishedAt.getTime() > until) continue
    const term = terms.find((one) => mentionsPhrase(item.text, one))
    if (!term) continue
    if (homeOnly && isAbroadOnly(item.text, (text) => names.some((name) => mentionsPhrase(text, name)))) { abroad++; continue }
    hits.set(externalIdOf(item), { item, term })
  }

  const memory = `${source.id}:${createHash("sha256").update(JSON.stringify([...terms].sort())).digest("hex")}`
  const seen = offered.get(memory) ?? new Set<string>()
  if (offered.size > 500 || seen.size > 5_000) { offered.clear(); seen.clear() }
  offered.set(memory, seen)
  const stored: Array<{ externalId: string }> = hits.size
    ? await prisma.socialMention.findMany({ where: { organizationId: source.organizationId, externalId: { in: [...hits.keys()] } }, select: { externalId: true } })
    : []
  const known = new Set(stored.map((row) => row.externalId))
  const fresh = [...hits].filter(([id]) => !known.has(id) && !seen.has(id))
    .sort(([, a], [, b]) => b.item.publishedAt.getTime() - a.item.publishedAt.getTime()).slice(0, MAX_NEW)

  let added = 0
  let refused = 0
  for (const [externalId, { item, term }] of fresh) {
    const telegram = item.place.kind === "telegram"
    const kept = await ingestMentionWithResult({
      organizationId: source.organizationId, accountId: null,
      // A post in a channel is shown as Telegram; both are looked for because the brand has «news sites» on.
      platform: telegram ? "telegram" : "web", externalId, sourceType: "mention", contentKind: telegram ? "POST" : "ARTICLE", sourceProvider: "search_index",
      sourceMetadata: {
        monitoringSourceId: source.id, collector: "news_watch", policyVersion: NEWS_WATCH_VERSION, newsOnly: true, publisherName: item.place.name, publisherDomain: telegram ? "t.me" : item.place.host,
        publisherCountry: "AZ", headline: item.title, imageUrl: item.imageUrl, ...routeExecutionMetadata(source),
      },
      text: item.text, sentiment: null, matchedTerm: term, engagement: 0, reach: 0, url: item.url, canonicalUrl: item.url,
      authorName: item.place.name, authorHandle: item.place.host, publishedAt: item.publishedAt,
      observation: observationContextForCollector(source, {
        providerItemId: externalId, idempotencyKey: targetScopedObservationIdempotencyKey(source, item.url),
        rawPayload: { title: item.title, text: item.text, url: item.url, publisher: item.place.name, publishedAt: item.publishedAt.toISOString() },
        policySnapshot: { policyVersion: NEWS_WATCH_VERSION, newsOnly: true, publisherCountry: "AZ" },
      }),
    })
    seen.add(externalId)
    if (kept.accepted === false) refused++
    else if (kept.created) added++
  }
  return result("success", { found: hits.size, fresh: added, known: hits.size - fresh.length, refused }, null, { ...stats, abroad })
}
