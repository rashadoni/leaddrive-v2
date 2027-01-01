/**
 * «Что скрыть даже в открытых разделах»: one fact about a customer is kept under several names — a contact's phone, a
 * lead's, a company's — and the administrator hides the fact. Each is a row of `field_permissions`, the same the
 * detailed screen («Поля и записи») edits field by field. A purchase price is a section of its own (`procurement-costs`).
 */
export const HIDDEN_FACTS = ["phone", "email", "value", "voen"] as const
export type HiddenFact = (typeof HIDDEN_FACTS)[number]

interface FieldAt { entityType: string; fieldName: string }
const ROWS: Record<HiddenFact, readonly FieldAt[]> = {
  phone: ["contact", "lead", "company"].map((entityType) => ({ entityType, fieldName: "phone" })),
  email: ["contact", "lead", "company"].map((entityType) => ({ entityType, fieldName: "email" })),
  value: [{ entityType: "deal", fieldName: "valueAmount" }, { entityType: "lead", fieldName: "estimatedValue" }],
  voen: [{ entityType: "company", fieldName: "voen" }],
}
export const rowsOfFact = (fact: HiddenFact): readonly FieldAt[] => ROWS[fact]

/** Hidden is what is hidden everywhere: with one of its places open the fact is still seen. */
export function hiddenFactsOf(rows: ReadonlyArray<FieldAt & { roleId: string }>): Record<string, HiddenFact[]> {
  const kept = new Set(rows.map((row) => `${row.roleId}|${row.entityType}|${row.fieldName}`))
  return Object.fromEntries([...new Set(rows.map((row) => row.roleId))].map((role) => [
    role, HIDDEN_FACTS.filter((fact) => ROWS[fact].every((at) => kept.has(`${role}|${at.entityType}|${at.fieldName}`))),
  ]))
}
