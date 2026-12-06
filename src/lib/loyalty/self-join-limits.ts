/**
 * The join link's numbers, apart from self-join.ts so a browser component can
 * read them without pulling in node:crypto.
 */

/** Codes one company's link may send in an hour, to all numbers together. */
export const JOIN_CODES_PER_ORG_PER_HOUR = 100
export const JOIN_ORG_WINDOW_MS = 60 * 60_000
/** Code rows older than this hold nothing the limits still read. */
export const JOIN_ROW_KEPT_MS = 24 * 60 * 60_000
