/**
 * «Yeni» — what is new in the CRM carries the mark for two weeks, until the person presses it (owner 2026-12-15:
 * he barely found the quote button added the day before, and asked for the screens to be thought through).
 * A new button, tile or block that people should notice gets a line here with the day it reached production;
 * the mark goes by itself after `NEW_FOR_DAYS`, or for one person once they press it (remembered in the browser).
 */
export const NEW_FEATURES = {
  "deal.discussion": "2026-12-13",
  "deal.documents": "2026-12-15",
  "contract.discussion": "2026-12-13",
  "davinci.page": "2026-12-21",
  "bill.from-file": "2026-12-21",
  "calls.weekly-report": "2026-12-22",
  "mtm.client-visits-report": "2026-12-25",
} as const satisfies Record<string, string>

export type NewFeature = keyof typeof NEW_FEATURES

export const NEW_FOR_DAYS = 14

const DAY_MS = 86_400_000

/** Still inside its two weeks on `now` (the day it shipped counts as the first). */
export function featureStillNew(feature: NewFeature, now: Date): boolean {
  const since = Date.parse(`${NEW_FEATURES[feature]}T00:00:00Z`)
  if (Number.isNaN(since)) return false
  const age = now.getTime() - since
  return age >= 0 && age < NEW_FOR_DAYS * DAY_MS
}

export const seenKey = (feature: NewFeature) => `ld:seen:${feature}`
