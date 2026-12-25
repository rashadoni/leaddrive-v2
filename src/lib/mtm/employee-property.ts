/**
 * Personnel → «Əmlak»: what the company gave a person to work with — a laptop, a phone, a uniform (owner 2026-12-24, step 4
 * of docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»; the store is employee-property-store.ts).
 *
 * A thing is issued on a day and returned on a day; who issued and who took it back is kept. The person signs for it by an
 * act sent like any other paper. When they leave, what is still with them stands first in the handover list by itself, and
 * a line ticked there is a thing returned here.
 *
 * Pure — the form and the server read the same rules.
 */
export const PROPERTY_NAME_MAX = 100
export const PROPERTY_NUMBER_MAX = 60
export const PROPERTY_NOTE_MAX = 200
/** As many things as one person may hold: a table of the act, not a warehouse. */
export const PROPERTY_PER_PERSON_MAX = 60
export const PROPERTY_AT_ONCE_MAX = 20

/** What people are given most: pressed, the field is filled. In the reader's words — the list is in the messages. */
export const PROPERTY_USUAL = ["laptop", "phone", "sim", "monitor", "keys", "badge", "car", "uniform"] as const

export interface PropertyInput { name: string; number: string | null; note: string | null; issuedOn: string }
export type PropertyProblem = `${"name" | "number" | "note" | "issuedOn" | "returnedOn"}:${"required" | "long" | "date" | "order" | "range" | "taken" | "many"}`

const oneLine = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")
export const isPropertyDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

export function readPropertyInput(raw: unknown, today: string): { ok: true; input: PropertyInput } | { ok: false; problem: PropertyProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const name = oneLine(r.name), number = oneLine(r.number), note = oneLine(r.note)
  if (!name) return { ok: false, problem: "name:required" }
  if (name.length > PROPERTY_NAME_MAX) return { ok: false, problem: "name:long" }
  if (number.length > PROPERTY_NUMBER_MAX) return { ok: false, problem: "number:long" }
  if (note.length > PROPERTY_NOTE_MAX) return { ok: false, problem: "note:long" }
  if (!r.issuedOn) return { ok: false, problem: "issuedOn:required" }
  if (!isPropertyDay(r.issuedOn)) return { ok: false, problem: "issuedOn:date" }
  if (r.issuedOn > today) return { ok: false, problem: "issuedOn:range" }
  return { ok: true, input: { name, number: number || null, note: note || null, issuedOn: r.issuedOn } }
}

/** One thing in a line of a list: «Noutbuk Dell, № SN-204». */
export const propertyLine = (one: { name: string; number: string | null }) => [one.name, one.number ? `№ ${one.number}` : null].filter(Boolean).join(", ")

const BLANK = "______"
const dotted = (value: string) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : BLANK)
export interface PropertyActText { company: string; title: string; subject: string; rows: Array<[string, string]>; items: Array<{ name: string; number: string; issuedOn: string }>; closing: string; signs: [string, string] }
/** «Təhvil-təslim aktı»: what the person holds on the day. In Azerbaijani like the module's papers; a sample. */
export function propertyActText(input: { company: { company: string; director: string | null; directorTitle: string | null }; employee: string; position: string | null; unit: string; day: string; items: ReadonlyArray<{ name: string; number: string | null; note: string | null; issuedOn: string }> }): PropertyActText {
  const employee = input.employee.trim() || BLANK
  return {
    company: input.company.company.trim() || BLANK, title: "TƏHVİL-TƏSLİM AKTI", subject: dotted(input.day),
    rows: [["Əməkdaş", employee], ["Vəzifə", [input.position?.trim() || BLANK, input.unit].filter(Boolean).join(", ")]],
    items: input.items.map((one) => ({ name: [one.name, one.note].filter(Boolean).join(", "), number: one.number ?? "", issuedOn: dotted(one.issuedOn) })),
    closing: "Siyahıdakı əmlakı qəbul etdim. Onu qoruyacağam, işdən çıxanda və ya şirkət tələb edəndə qaytaracağam.",
    signs: [`Təhvil verdi: ${[input.company.directorTitle || "Direktor", input.company.director].filter(Boolean).join(" ")}`, `Təhvil aldı: ${employee}`],
  }
}
