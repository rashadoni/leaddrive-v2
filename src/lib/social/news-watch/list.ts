/**
 * Which news places a company reads (owner 2026-12-26: «где их редактировать, обновлять, удалять»): ours, less those it
 * switched off, and its own. Kept in `settings.socialNewsPlaces`; a place of ours is switched off, never deleted, so a
 * place added to the list later is read by everybody who did not say no to it.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { NEWS_PLACES, type NewsPlace } from "./places"
import { download, readSiteFeed, readTelegramPage } from "./read"

export const ADDED_AT_MOST = 100
const NAME_AT_MOST = 80

export interface NewsPlaceView { kind: NewsPlace["kind"]; name: string; address: string; url: string; on: boolean; own: boolean; /** The last pass could not read it. */ silent: boolean }
interface Chosen { off: string[]; added: NewsPlace[] }
export type NewsPlaceProblem = "BAD_ADDRESS" | "NOT_OPEN" | "NO_FEED" | "NO_FRESH" | "ALREADY" | "TOO_MANY" | "NOT_FOUND" | "INVALID"

const own = (value: unknown): NewsPlace[] => {
  if (!value || typeof value !== "object") return []
  const { kind, name, host, url } = value as Record<string, unknown>
  return (kind === "site" || kind === "telegram") && typeof name === "string" && typeof host === "string" && typeof url === "string" && url.startsWith("https://") ? [{ kind, name, host, url, added: true }] : []
}
export function readChosen(settings: unknown): Chosen {
  const kept = settings && typeof settings === "object" ? (settings as Record<string, unknown>).socialNewsPlaces : null
  const { off, added } = (kept && typeof kept === "object" ? kept : {}) as { off?: unknown; added?: unknown }
  return { off: Array.isArray(off) ? off.filter((one): one is string => typeof one === "string") : [], added: Array.isArray(added) ? added.flatMap(own) : [] }
}
export const chosenPlaces = ({ off, added }: Chosen): NewsPlace[] => [...NEWS_PLACES, ...added].filter((place) => !off.includes(place.url))

const settingsOf = async (organizationId: string): Promise<unknown> => ((await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })) as { settings: unknown } | null)?.settings
export const placesOf = async (organizationId: string): Promise<NewsPlace[]> => chosenPlaces(readChosen(await settingsOf(organizationId)))

const addressOf = (place: NewsPlace) => (place.kind === "telegram" ? `t.me/${place.host}` : place.host)

export async function listNewsPlaces(organizationId: string): Promise<NewsPlaceView[]> {
  const [settings, sources] = await Promise.all([
    settingsOf(organizationId),
    prisma.monitoringSource.findMany({ where: { organizationId, status: { not: "disabled" }, settings: { path: ["newsWatch"], equals: true } }, select: { collectorRuns: { orderBy: { startedAt: "desc" }, take: 1, select: { rawStats: true } } } }) as Promise<Array<{ collectorRuns: Array<{ rawStats: unknown }> }>>,
  ])
  const chosen = readChosen(settings)
  const silent = new Set(sources.flatMap((source) => {
    const routes = (source.collectorRuns[0]?.rawStats as { routeResults?: unknown } | null)?.routeResults
    return (Array.isArray(routes) ? routes : []).flatMap((route) => { const failed = (route as { failed?: unknown })?.failed; return Array.isArray(failed) ? failed.map((one) => String((one as { place?: unknown })?.place)) : [] })
  }))
  return [...chosen.added, ...NEWS_PLACES].map((place) => ({ kind: place.kind, name: place.name, address: addressOf(place), url: place.url, on: !chosen.off.includes(place.url), own: Boolean(place.added), silent: silent.has(place.url) }))
}

const FEED_PATHS = ["/rss", "/feed", "/rss.xml", "/feed/", "/rss/", "/rss.php", "/index.php?mod=rss"]
const DAY_MS = 86_400_000
const FRESH_DAYS = 14
const fresh = (dates: Date[]) => dates.some((date) => Date.now() - date.getTime() < FRESH_DAYS * DAY_MS)
const text = (value: string | undefined) => value?.replace(/<!\[CDATA\[|\]\]>|<[^>]+>/g, "").replace(/&quot;|&#39;|&laquo;|&raquo;/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, NAME_AT_MOST) ?? ""

/** A person writes «oxu.az», «https://t.me/apa_az» or «@apa_az»: whether it can be read is found out before it is kept. */
export async function findNewsPlace(written: string): Promise<NewsPlace | NewsPlaceProblem> {
  const address = written.trim()
  const handle = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z]\w{3,31})\/?(?:[?#].*)?$/i.exec(address)?.[1] ?? /^@([A-Za-z]\w{3,31})$/.exec(address)?.[1]
  if (handle) {
    const place: NewsPlace = { kind: "telegram", name: handle, host: handle, url: `https://t.me/s/${handle}`, added: true }
    const page = await download(place.url, "telegram").catch(() => "")
    const posts = readTelegramPage(page, place)
    if (!posts.length) return "NOT_OPEN"
    if (!fresh(posts.map((post) => post.publishedAt))) return "NO_FRESH"
    return { ...place, name: text(/<meta property="og:title" content="([^"]*)"/.exec(page)?.[1]) || handle }
  }
  let site: URL
  try { site = new URL(/^https?:\/\//i.test(address) ? address.replace(/^http:/i, "https:") : `https://${address}`) } catch { return "BAD_ADDRESS" }
  if (!/^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u.test(site.hostname) || site.username || site.port || /(?:^|\.)(?:t\.me|telegram\.me|facebook\.com|instagram\.com|tiktok\.com|youtube\.com)$/.test(site.hostname)) return "BAD_ADDRESS"
  const first = await download(site.toString(), "site").catch(() => "")
  const named = [...first.matchAll(/<link\b[^>]*(?:rss|atom)\+xml[^>]*>/gi)].flatMap(([tag]) => /href=["']([^"']+)/i.exec(tag)?.[1] ?? []).filter((one) => !/comment/i.test(one))
  const tries = [...new Set([...named.slice(0, 4), ...FEED_PATHS].flatMap((one) => { try { const url = new URL(one.replace(/&amp;/g, "&"), site); url.protocol = "https:"; return [url.toString()] } catch { return [] } }))]
  const read = (url: string, xml: string): { place: NewsPlace; dates: Date[] } | null => {
    if (!/<(?:item|entry)[\s>]/i.test(xml)) return null
    const link = /<(?:item|entry)[\s>][\s\S]*?<link\b[^>]*?(?:href="|>\s*(?:<!\[CDATA\[)?\s*)(https?:\/\/[^"<\]\s]+)/i.exec(xml)?.[1]
    let host: string
    try { host = new URL(link ?? url).hostname.replace(/^www\./, "") } catch { return null }
    const place: NewsPlace = { kind: "site", name: text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(xml)?.[1]).split(/\s[-–|:]\s/)[0] || host, host, url, added: true }
    const items = readSiteFeed(xml, place)
    return items.length ? { place, dates: items.map((item) => item.publishedAt) } : null
  }
  const answers = [read(site.toString(), first), ...await Promise.all(tries.map(async (url) => read(url, await download(url, "site", 8_000).catch(() => ""))))].filter((one) => one !== null)
  if (!answers.length) return first ? "NO_FEED" : "NOT_OPEN"
  return answers.find((one) => fresh(one.dates))?.place ?? "NO_FRESH"
}

export interface NewsPlaceChange { add?: string; url?: string; on?: boolean; name?: string; address?: string; remove?: boolean }

/** One press, one change. The network is asked before the row is held. */
export async function changeNewsPlaces(organizationId: string, userId: string, change: NewsPlaceChange): Promise<"ok" | NewsPlaceProblem> {
  const wanted = change.add ?? change.address
  const found = wanted === undefined ? null : await findNewsPlace(wanted)
  if (typeof found === "string") return found
  const done = await prisma.$transaction(async (tx: typeof prisma): Promise<"ok" | NewsPlaceProblem> => {
    const [row] = await tx.$queryRaw`SELECT "settings" FROM "organizations" WHERE "id" = ${organizationId} FOR NO KEY UPDATE` as Array<{ settings: unknown }>
    const before = readChosen(row?.settings)
    const next: Chosen = { off: [...before.off], added: [...before.added] }
    const taken = (place: NewsPlace, but?: string) => [...NEWS_PLACES, ...before.added].some((one) => one.url !== but && (one.url === place.url || (one.kind === place.kind && one.host.toLowerCase() === place.host.toLowerCase())))
    if (change.add !== undefined) {
      if (!found) return "INVALID"
      if (taken(found)) return "ALREADY"
      if (before.added.length >= ADDED_AT_MOST) return "TOO_MANY"
      next.added.unshift(found)
    } else {
      const at = before.added.findIndex((place) => place.url === change.url)
      if (at < 0 && !NEWS_PLACES.some((place) => place.url === change.url)) return "NOT_FOUND"
      if (change.on !== undefined) next.off = change.on ? before.off.filter((url) => url !== change.url) : [...new Set([...before.off, change.url as string])]
      else if (at < 0) return "INVALID"
      else if (change.remove) { next.added.splice(at, 1); next.off = before.off.filter((url) => url !== change.url) }
      else {
        const name = change.name?.trim().slice(0, NAME_AT_MOST)
        if (!name && !found) return "INVALID"
        if (found && taken(found, change.url)) return "ALREADY"
        next.added[at] = { ...(found ?? before.added[at]), name: name || found?.name || before.added[at].name }
        if (found) next.off = before.off.filter((url) => url !== change.url)
      }
    }
    await tx.$executeRaw`
      UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{socialNewsPlaces}', ${JSON.stringify(next)}::jsonb, true)
       WHERE "id" = ${organizationId}`
    return "ok"
  })
  if (done === "ok") await logAudit(organizationId, "update", "organization", organizationId, "social monitoring: news places", { newValue: { ...change, ...(found ? { found: found.url } : {}) }, userId })
  return done
}
