/**
 * What a changed deal writes into the history by itself (crm-commands/deal/update-deal.ts) — «Stage: PROPOSAL → WON»,
 * «Value: 900 → 1,000», «Assigned to changed» — read back as what happened. The rows are in the database for years, in
 * English and with the stage's stored name; until 2026-12-24 every history printed them to everybody as they are.
 * A screen that shows activities asks here and says it in the reader's words (components/deals/deal-change-words.ts).
 * Null — a person's own words.
 */
export type DealChange = { change: "stage" | "value" | "owner"; to: string | null }

export function dealChange(row: { type?: string | null; relatedType?: string | null; subject?: string | null }): DealChange | null {
  if (row.type !== "note" || row.relatedType !== "deal") return null
  const subject = row.subject ?? ""
  const stage = /^Stage: .* → (.+)$/.exec(subject)
  if (stage) return { change: "stage", to: stage[1] }
  const value = /^Value: .* → ([\d.,\s]+)$/.exec(subject)
  if (value) return { change: "value", to: value[1].replace(/[^\d.]/g, "") }
  return subject === "Assigned to changed" ? { change: "owner", to: null } : null
}
