/**
 * A manager corrects an agent's request before deciding it (Zeytun via the owner, 2026-12-29: «чтоб мог перед
 * добавлением редактировать, и это относится даже к тем, которые уже пришли и открыты»).
 *
 * Four kinds: a new doctor, a new institution, a doctor's data and a doctor's workplace. The correction is written
 * into the request itself, so the approval that follows creates exactly what the manager saw; the agent's words stay
 * in the history (old → new). The place on the map, hours and route changes are decided as they came.
 *
 * Pure: the routes read, check and write; this says which fields, how they are checked and what changed.
 */
import { z } from "zod"

export const OPEN_REQUEST_STATUSES = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] as const

const text = (max: number) => z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().max(max).nullable())
const required = (min: number, max: number) => z.string().trim().min(min).max(max)
const stamp = z.string().datetime({ offset: true })

/** A new doctor: what the agent typed. `clinicCustomerId` picks a clinic of the base instead of a typed name. */
export const DoctorRequestEditSchema = z.object({
  expectedUpdatedAt: stamp,
  displayName: required(2, 160).optional(),
  specialtyName: text(160).optional(),
  phone: text(64).optional(),
  clinicName: required(2, 200).optional(),
  clinicCustomerId: z.string().trim().min(1).max(128).nullable().optional(),
  address: text(500).optional(),
  notes: text(2000).optional(),
}).strict()

const CATEGORY = z.enum(["A", "B", "C", "D"])
const OBJECT_TYPE = z.enum(["PHARMACY", "CLINIC", "STORE", "OTHER"])

/** A new institution. */
export const PlaceRequestEditSchema = z.object({
  expectedUpdatedAt: stamp,
  name: required(2, 200).optional(),
  objectType: OBJECT_TYPE.optional(),
  address: text(500).optional(),
  city: text(500).optional(),
  district: text(500).optional(),
  contactPerson: text(500).optional(),
  phone: text(500).optional(),
  category: CATEGORY.nullable().optional(),
}).strict()

/** The doctor's fields a manager may correct in a «data» request — the text ones the agent can send. */
export const CONTACT_TEXT_FIELDS = [
  "firstName", "lastName", "middleName", "displayName", "specialtyName", "qualificationCategory", "profile",
  "email", "phone", "mobilePhone", "workPhone", "homePhone", "messengerPhone", "whatsappPhone", "viberPhone", "telegramPhone",
  "postalCode", "addressRegion", "addressLocality", "addressDistrict", "addressStreet", "notes",
] as const
export type ContactTextField = (typeof CONTACT_TEXT_FIELDS)[number]

/** A doctor's data: only the fields the agent sent can be corrected, and only to text. */
export const DataRequestEditSchema = z.object({
  expectedUpdatedAt: stamp,
  fields: z.record(z.string(), z.string().max(2000).nullable()),
}).strict()

/** A doctor's workplace: the post, and the new place's name and street when the agent named a new one. */
export const WorkplaceRequestEditSchema = z.object({
  expectedUpdatedAt: stamp,
  jobTitle: text(500).optional(),
  department: text(500).optional(),
  room: text(500).optional(),
  phone: text(500).optional(),
  placeName: required(2, 200).optional(),
  placeAddress: text(500).optional(),
}).strict()

export type FieldChange = { field: string; from: unknown; to: unknown }

/** What differs between the stored values and the corrected ones; a field the body does not name is left alone. */
export function changesOf(before: Record<string, unknown>, after: Record<string, unknown>): FieldChange[] {
  return Object.entries(after)
    .filter(([, value]) => value !== undefined)
    .filter(([field, value]) => (before[field] ?? null) !== (value ?? null))
    .map(([field, value]) => ({ field, from: before[field] ?? null, to: value ?? null }))
}

/**
 * The corrected payload of a «data» request: the fields the agent sent, with the manager's words. A field the agent
 * did not send cannot be added here — that is a change of its own, made on the doctor's card.
 */
export function editedContactPayload(
  payload: Record<string, unknown>,
  fields: Record<string, string | null>,
): { payload: Record<string, unknown>; changes: FieldChange[] } | { refused: string } {
  const next: Record<string, unknown> = { ...payload }
  for (const [field, raw] of Object.entries(fields)) {
    if (!(CONTACT_TEXT_FIELDS as readonly string[]).includes(field)) return { refused: field }
    if (!(field in payload)) return { refused: field }
    const value = raw === null ? null : raw.trim() === "" ? null : raw.trim()
    if ((field === "firstName" || field === "lastName") && !value) return { refused: field }
    next[field] = value
  }
  return { payload: next, changes: changesOf(payload, next) }
}

/** The corrected payload of a workplace request. */
export function editedWorkplacePayload(
  payload: Record<string, unknown>,
  body: z.infer<typeof WorkplaceRequestEditSchema>,
): { payload: Record<string, unknown>; changes: FieldChange[] } | { refused: string } {
  const next: Record<string, unknown> = { ...payload }
  for (const field of ["jobTitle", "department", "room", "phone"] as const) {
    if (body[field] !== undefined) next[field] = body[field]
  }
  const place = payload.newPlace && typeof payload.newPlace === "object" ? payload.newPlace as Record<string, unknown> : null
  if (body.placeName !== undefined || body.placeAddress !== undefined) {
    // A clinic of the base keeps its own name: correct it on the clinic's card.
    if (!place) return { refused: body.placeName !== undefined ? "placeName" : "placeAddress" }
    next.newPlace = {
      ...place,
      ...(body.placeName !== undefined ? { name: body.placeName } : {}),
      ...(body.placeAddress !== undefined ? { address: body.placeAddress } : {}),
    }
  }
  const flat = (value: Record<string, unknown>) => {
    const newPlace = value.newPlace && typeof value.newPlace === "object" ? value.newPlace as Record<string, unknown> : {}
    return { jobTitle: value.jobTitle, department: value.department, room: value.room, phone: value.phone, placeName: newPlace.name, placeAddress: newPlace.address }
  }
  return { payload: next, changes: changesOf(flat(payload), flat(next)) }
}

/** The refusal of a correction, said by the card in words. */
export const REQUEST_EDIT_CODES = {
  stale: "MTM_REQUEST_EDIT_STALE",
  decided: "MTM_REQUEST_EDIT_DECIDED",
  field: "MTM_REQUEST_EDIT_FIELD",
  clinic: "MTM_REQUEST_EDIT_CLINIC",
  own: "MTM_SELF_REVIEW_DENIED",
  kind: "MTM_REQUEST_EDIT_KIND",
} as const
