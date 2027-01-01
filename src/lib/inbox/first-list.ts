/**
 * The list of «Gələn qutusu» is asked for as soon as the page's own code arrives, not when the page is drawn.
 *
 * On a slow computer two to three seconds pass between the two (measured 2027-01-01 with the browser slowed six times): the
 * shell, the dictionary and the session come first, and only then did the page send its first request. The answer is now on
 * its way meanwhile. Only a full opening of /inbox does this, once; everything later asks as it always did.
 */
const FRESH_MS = 15_000

let waiting: { at: number; answer: Promise<Response | null> } | null = null

export function askFirstListEarly(): void {
  if (typeof window === "undefined" || window.location.pathname !== "/inbox" || waiting) return
  waiting = { at: Date.now(), answer: fetch("/api/v1/inbox").then((response) => (response.ok ? response : null), () => null) }
}

/** The early answer, given out once. Null — refused, lost or too old: the page asks itself. */
export async function takeFirstList(): Promise<Response | null> {
  const mine = waiting
  waiting = null
  return mine && Date.now() - mine.at < FRESH_MS ? mine.answer : null
}
