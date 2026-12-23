/**
 * What a channel calls a file it has already been given, so that the same catalogue is not carried to it again
 * for every customer: WhatsApp keeps an uploaded file for thirty days under an id of the number that uploaded it,
 * Telegram gives a `file_id` that works for its bot without end. Kept on the material's own row.
 */
export interface ProviderMediaRefs {
  peek(key: string): string | null
  put(key: string, id: string): Promise<void>
  forget(key: string): Promise<void>
}

/** Five days short of WhatsApp's thirty: an id that dies on the way to a customer is worse than one more upload. */
const FRESH_MS = 25 * 24 * 60 * 60 * 1000

type Stored = Record<string, { id: string; at: string }>

export function readProviderRefs(raw: unknown): Stored {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: Stored = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const ref = value as { id?: unknown; at?: unknown } | null
    if (ref && typeof ref.id === "string" && ref.id && typeof ref.at === "string") out[key] = { id: ref.id, at: ref.at }
  }
  return out
}

export function providerRefFresh(ref: { at: string } | undefined, now: number): boolean {
  const at = ref ? Date.parse(ref.at) : NaN
  return Number.isFinite(at) && now - at < FRESH_MS && at <= now + 60_000
}
