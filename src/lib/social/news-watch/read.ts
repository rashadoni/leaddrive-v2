import { downloadOutboundResource } from "@/lib/integrations/webhook-url-guard"
import { parseAzerbaijanNewsRss } from "@/lib/social/azerbaijan-news-feed"
import type { NewsPlace } from "./places"

export interface NewsItem { place: NewsPlace; url: string; title: string; text: string; imageUrl: string | null; publishedAt: Date }

const TIMEOUT_MS = 10_000
const MAX_BYTES = 3_000_000
/** Several brands ask for the same places in one pass of the schedule: a place is asked once. */
const FRESH_MS = 10 * 60_000
const kept = new Map<string, { at: number; items: NewsItem[] }>()
/** A place that did not answer three times running is asked once an hour: a dead site must not hold up the living. */
const REST_MS = 60 * 60_000
const failures = new Map<string, { times: number; at: number; error: string }>()
/** Some sites write Baku's hour and call it Greenwich: their news would come from the future. */
const BAKU_MS = 4 * 60 * 60_000

const ENTITIES: Record<string, string> = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: "\"" }
const decode = (value: string): string => value
  .replace(/&#(\d+);/g, (_all, code: string) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_all, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replace(/&([a-z]+);/gi, (all, name: string) => ENTITIES[name.toLowerCase()] ?? all)
const plain = (html: string): string => decode(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, " ")).replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n").trim()

/** The posts on a channel's public page. A page that is not a channel's preview has none. */
export function readTelegramPage(html: string, place: NewsPlace): NewsItem[] {
  return html.split(/(?=<div class="tgme_widget_message_wrap)/).slice(1).flatMap((block) => {
    const post = block.match(/data-post="([A-Za-z0-9_]+)\/(\d+)"/)
    const time = block.match(/<time[^>]*\bdatetime="([^"]+)"/)?.[1]
    const body = block.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]
    if (!post || post[1].toLowerCase() !== place.host.toLowerCase() || !time || !body) return []
    const text = plain(body)
    const publishedAt = new Date(time)
    if (!text || !Number.isFinite(publishedAt.getTime())) return []
    const image = block.match(/tgme_widget_message_photo_wrap[^>]*background-image:url\('(https:\/\/[^']+)'\)/)?.[1] ?? null
    return [{ place, url: `https://t.me/${post[1]}/${post[2]}`, title: text.split("\n")[0].slice(0, 300), text: text.slice(0, 5_000), imageUrl: image, publishedAt }]
  })
}

/** Atom says the same in other words. */
const asRss = (xml: string): string => /<entry[\s>]/i.test(xml) ? xml.replace(/<(\/?)entry\b/gi, "<$1item").replace(/<link\b[^>]*\bhref="([^"]+)"[^>]*?(?:\/>|>\s*<\/link>)/gi, "<link>$1</link>") : xml

export function readSiteFeed(xml: string, place: NewsPlace, now = Date.now()): NewsItem[] {
  return parseAzerbaijanNewsRss(asRss(xml), { publisher: place.name, publisherHost: place.host, providerKey: place.host, url: place.url })
    .map((item) => ({ place, url: item.url, title: item.title, text: [item.title, item.description].filter(Boolean).join("\n"), imageUrl: item.imageUrl, publishedAt: item.publishedAt.getTime() > now + 5 * 60_000 ? new Date(item.publishedAt.getTime() - BAKU_MS) : item.publishedAt }))
}

const HEADERS = (kind: NewsPlace["kind"]) => ({ "user-agent": "LeadDrive-Azerbaijan-News-Monitor/1.0 (+https://leaddrivecrm.org)", accept: kind === "site" ? "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.5" : "text/html" })

/** An address a person wrote: no private network behind it, whatever its name or redirects say. */
export async function download(url: string, kind: NewsPlace["kind"], timeoutMs = TIMEOUT_MS): Promise<string> {
  const response = await downloadOutboundResource(url, { headers: { ...HEADERS(kind), "accept-encoding": "identity" }, timeoutMs, maxResponseBytes: MAX_BYTES, maxRedirects: 3 })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return Buffer.from(response.bodyBytes).toString("utf8")
}

async function ask(place: NewsPlace): Promise<string> {
  if (place.added) return download(place.url, place.kind)
  const response = await fetch(place.url, { headers: HEADERS(place.kind), signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.text()
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("too large")
  return body
}

export async function readPlace(place: NewsPlace, now = Date.now()): Promise<NewsItem[]> {
  const known = kept.get(place.url)
  if (known && now - known.at < FRESH_MS) return known.items
  const failed = failures.get(place.url)
  if (failed && failed.times >= 3 && now - failed.at < REST_MS) throw new Error(failed.error)
  try {
    const body = await ask(place)
    const items = place.kind === "site" ? readSiteFeed(body, place) : readTelegramPage(body, place)
    // An answer without a single item is a changed page, not a quiet day: these places write every day.
    if (items.length === 0) throw new Error("nothing to read")
    kept.set(place.url, { at: now, items }); failures.delete(place.url)
    return items
  } catch (error) {
    const message = error instanceof Error ? error.message : "unreadable"
    failures.set(place.url, { times: (failed?.times ?? 0) + 1, at: now, error: message })
    throw error
  }
}

export const forgetPlaces = (): void => { kept.clear(); failures.clear() }
