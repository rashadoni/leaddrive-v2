import { readLimit, readQuality, type NumberHealth } from "./whatsapp-pace"

/**
 * What Meta says of the sending number right now: its quality and how many people it may write to first in 24 hours.
 * The limit belongs to the client's whole Meta business and is read from the number. Meta replaced
 * `messaging_limit_tier` with `whatsapp_business_manager_messaging_limit` (2025-10-07); the old field is the fallback,
 * because one unknown field fails the whole read. What could not be read is null — never «bad», never «zero».
 */

const GRAPH = "https://graph.facebook.com/v21.0"
const FIELD_SETS = [
  "quality_rating,whatsapp_business_manager_messaging_limit",
  "quality_rating,messaging_limit_tier",
  "quality_rating",
]
const TIMEOUT_MS = 8_000

const cache = new Map<string, { at: number; health: NumberHealth }>()

export async function readNumberHealth(
  config: { id: string; phoneNumberId: string; accessToken: string },
  options: { maxAgeMs?: number } = {},
): Promise<NumberHealth> {
  const known = cache.get(config.id)
  if (known && options.maxAgeMs && Date.now() - known.at < options.maxAgeMs) return known.health
  let partial: NumberHealth | null = null
  for (const [index, fields] of FIELD_SETS.entries()) {
    try {
      const res = await fetch(`${GRAPH}/${config.phoneNumberId}?fields=${encodeURIComponent(fields)}`, {
        headers: { Authorization: `Bearer ${config.accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!res.ok) continue
      const node = (await res.json()) as Record<string, unknown>
      const health: NumberHealth = {
        quality: readQuality(node.quality_rating),
        limit: readLimit(node.whatsapp_business_manager_messaging_limit) ?? readLimit(node.messaging_limit_tier),
      }
      if (health.limit === null && index === 0) {
        partial = health // The new field came back empty: the old one may still say.
        continue
      }
      cache.set(config.id, { at: Date.now(), health })
      return health
    } catch {
      break // Meta did not answer: another set of fields would wait just as long.
    }
  }
  return partial ?? { quality: null, limit: null }
}

export function forgetNumberHealth() {
  cache.clear()
}
