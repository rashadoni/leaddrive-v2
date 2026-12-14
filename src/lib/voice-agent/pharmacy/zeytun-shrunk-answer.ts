/**
 * A cut-off answer from 1C is not the new list.
 *
 * 2026-12-14, 14:00 Baku: AvailableBalances answered `success` with 5 products instead of 8 978. The refresh
 * took it for the catalog, and the pilot pharmacy's call an hour later (6d3da690, TS-1018) heard «hazırda
 * yoxdur» for five and a half minutes about products the warehouse had; not one line was written. A list that
 * lost more than a fifth of what it had an hour ago is a fault at the source, not a sale: the last good copy
 * stays and the read counts as failed. (The CRM's pharmacy companies hold removals by the same share.)
 *
 * A true cut of that size needs a person: remove the stored `<scope>.snapshot`, and the next read is taken.
 */
export const SHRUNK_SHARE = 0.8
/** And more than this many at once: a short list may lose a fifth in an ordinary hour. */
export const SHRUNK_MIN = 20

export function shrunkAnswer(before: number, now: number): boolean {
  return before - now > SHRUNK_MIN && now < before * SHRUNK_SHARE
}
