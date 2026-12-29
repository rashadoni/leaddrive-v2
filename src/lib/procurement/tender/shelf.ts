import type { TenderRow } from "./store"

export type Shelf = "me" | "runs" | "over"
/** A tender waits for a person when its envelopes, its judging, its order or a question do. */
export const shelfOf = (row: Pick<TenderRow, "stage" | "questions" | "pauseUntil">, now = Date.now()): Shelf => ["done", "cancelled"].includes(row.stage) ? "over" : row.stage === "collecting" ? (row.questions ? "me" : "runs") : row.stage === "decided" ? (row.pauseUntil && Date.parse(row.pauseUntil) > now ? "runs" : "me") : "me"
