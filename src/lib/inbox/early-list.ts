/**
 * The inbox's first list, asked for the moment the page's script runs.
 *
 * Measured on the released build (2027-01-01, a computer four times slower than the server's): the page asked for its
 * list 2.8 s after the navigation, because it asks when it is mounted, and it is mounted after the whole shell. The
 * server answers in 0.3–0.7 s, so the answer can be here by then.
 *
 * Only for a tab LOADED on /inbox, once, and only while it is fresh: a page opened from the menu asks as it always did.
 * The session cookie says whose list it is, as for every request of the page.
 */
const FRESH_MS = 15_000

let early: { answer: Promise<unknown>; askedAt: number } | null =
  typeof window !== "undefined" && window.location.pathname === "/inbox" && typeof fetch === "function"
    ? {
        askedAt: Date.now(),
        answer: fetch("/api/v1/inbox").then((res) => (res.ok ? res.json() : null)).catch(() => null),
      }
    : null

/** The early answer, or null when there is none, it failed or it is old: then the page asks itself. */
export async function takeEarlyInboxList<T>(): Promise<T | null> {
  const taken = early
  early = null
  if (!taken || Date.now() - taken.askedAt > FRESH_MS) return null
  return (await taken.answer) as T | null
}

/** The newest message a list holds, ms; 0 for none. What came after it is what the early answer may have missed. */
export function newestMessageMs(conversations: ReadonlyArray<{ webChatSessionId?: string | null; messages?: ReadonlyArray<{ createdAt: string }> }>): number {
  let newest = 0
  for (const conversation of conversations) {
    if (conversation.webChatSessionId) continue
    for (const message of conversation.messages ?? []) newest = Math.max(newest, Date.parse(message.createdAt) || 0)
  }
  return newest
}
