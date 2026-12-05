/**
 * The rule of an organisation's own fields (src/lib/custom-fields/own-fields.ts): what a value
 * becomes, what a save does to a record, and when it is refused. The same functions answer the
 * server and the form, so a refusal the form shows is the refusal the server would give.
 */
import { describe, expect, it } from "vitest"
import {
  applyOwnFieldPatch,
  changesLockedOwnFields,
  coerceOwnFieldValue,
  ownFieldDefaults,
  readOwnFieldValues,
  requirementFlags,
  requirementOf,
  unfilledOwnFields,
  type OwnFieldDef,
} from "@/lib/custom-fields/own-fields"

const def = (fieldName: string, fieldType: string, extra: Partial<OwnFieldDef> = {}): OwnFieldDef => ({
  id: `f-${fieldName}`, fieldName, fieldLabel: fieldName.toUpperCase(), fieldType, options: [],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, ...extra,
})

const DEFS = [
  def("kind", "select", { options: ["Внедрение", "Поддержка"], isRequired: true }),
  def("day", "date", { isRecommended: true }),
  def("code", "text", { adminOnly: true }),
  def("units", "number", { defaultValue: "1" }),
  def("tender", "boolean"),
  def("note", "textarea"),
]

describe("a value as the field's type", () => {
  it("a number: digits, a decimal comma, zero — not a word", () => {
    expect(coerceOwnFieldValue(DEFS[3], "12,5")).toEqual({ ok: true, value: 12.5 })
    expect(coerceOwnFieldValue(DEFS[3], 0)).toEqual({ ok: true, value: 0 })
    expect(coerceOwnFieldValue(DEFS[3], " 7 ")).toEqual({ ok: true, value: 7 })
    expect(coerceOwnFieldValue(DEFS[3], "много")).toEqual({ ok: false, reason: "NOT_A_NUMBER" })
    expect(coerceOwnFieldValue(DEFS[3], true)).toEqual({ ok: false, reason: "NOT_A_NUMBER" })
  })

  it("a date is a calendar day that exists", () => {
    expect(coerceOwnFieldValue(DEFS[1], "2027-03-12")).toEqual({ ok: true, value: "2027-03-12" })
    expect(coerceOwnFieldValue(DEFS[1], "2027-03-12T21:00:00.000Z")).toEqual({ ok: true, value: "2027-03-12" })
    expect(coerceOwnFieldValue(DEFS[1], "2028-02-29")).toEqual({ ok: true, value: "2028-02-29" })
    expect(coerceOwnFieldValue(DEFS[1], "2027-02-29")).toEqual({ ok: false, reason: "NOT_A_DATE" })
    expect(coerceOwnFieldValue(DEFS[1], "12.03.2027")).toEqual({ ok: false, reason: "NOT_A_DATE" })
    expect(coerceOwnFieldValue(DEFS[1], 20270312)).toEqual({ ok: false, reason: "NOT_A_DATE" })
  })

  it("a choice is one of the field's options; a checkbox is yes or no", () => {
    expect(coerceOwnFieldValue(DEFS[0], "Поддержка")).toEqual({ ok: true, value: "Поддержка" })
    expect(coerceOwnFieldValue(DEFS[0], "поддержка")).toEqual({ ok: false, reason: "NOT_AN_OPTION" })
    expect(coerceOwnFieldValue(DEFS[4], false)).toEqual({ ok: true, value: false })
    expect(coerceOwnFieldValue(DEFS[4], "true")).toEqual({ ok: true, value: true })
    expect(coerceOwnFieldValue(DEFS[4], "да")).toEqual({ ok: false, reason: "NOT_A_BOOLEAN" })
  })

  it("text is trimmed and bounded; nothing entered clears the field, whatever its type", () => {
    expect(coerceOwnFieldValue(DEFS[2], "  ERP-1 ")).toEqual({ ok: true, value: "ERP-1" })
    expect(coerceOwnFieldValue(DEFS[2], "x".repeat(501))).toEqual({ ok: false, reason: "TOO_LONG" })
    expect(coerceOwnFieldValue(DEFS[5], "x".repeat(501))).toEqual({ ok: true, value: "x".repeat(501) })
    expect(coerceOwnFieldValue(DEFS[2], { a: 1 })).toEqual({ ok: false, reason: "NOT_TEXT" })
    for (const field of DEFS) {
      for (const nothing of [null, undefined, "", "   "]) expect(coerceOwnFieldValue(field, nothing)).toEqual({ ok: true, value: null })
    }
    // A type this version does not know is kept as text rather than lost.
    expect(coerceOwnFieldValue(def("x", "url"), "https://example.test")).toEqual({ ok: true, value: "https://example.test" })
  })
})

describe("what a save does to a record", () => {
  const existing = { kind: "Внедрение", units: 4, code: "ERP-1" }

  it("touches only the named fields and says what changed", () => {
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { units: "5", day: "2027-03-12", kind: "Внедрение" }, mayChangeLocked: false })).toEqual({
      ok: true,
      set: { units: 5, day: "2027-03-12" },
      remove: [],
      changes: [
        { field: "units", label: "UNITS", from: 4, to: 5 },
        { field: "day", label: "DAY", from: null, to: "2027-03-12" },
      ],
    })
  })

  it("clears a field that is not required", () => {
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { units: "" }, mayChangeLocked: false }))
      .toEqual({ ok: true, set: {}, remove: ["units"], changes: [{ field: "units", label: "UNITS", from: 4, to: null }] })
  })

  it("a required field named in the save has to carry a value — even when it was empty before", () => {
    const refused = { ok: false, problem: { code: "REQUIRED_FIELD", field: "kind", label: "KIND" } }
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { kind: null }, mayChangeLocked: true })).toEqual(refused)
    expect(applyOwnFieldPatch({ defs: DEFS, existing: {}, patch: { kind: "" }, mayChangeLocked: true })).toEqual(refused)
    // Not named: a record made before the field became required is still edited elsewhere.
    expect(applyOwnFieldPatch({ defs: DEFS, existing: {}, patch: { units: 2 }, mayChangeLocked: false }).ok).toBe(true)
  })

  it("a new record needs every required field the person may fill", () => {
    expect(applyOwnFieldPatch({ defs: DEFS, existing: {}, patch: { units: 2 }, mayChangeLocked: false, requireAll: true }))
      .toEqual({ ok: false, problem: { code: "REQUIRED_FIELD", field: "kind", label: "KIND" } })
    expect(applyOwnFieldPatch({ defs: DEFS, existing: {}, patch: { kind: "Поддержка" }, mayChangeLocked: false, requireAll: true }).ok).toBe(true)
    // A required field only an administrator fills cannot stop everyone else from creating.
    const lockedRequired = [def("ref", "text", { isRequired: true, adminOnly: true })]
    expect(applyOwnFieldPatch({ defs: lockedRequired, existing: {}, patch: {}, mayChangeLocked: false, requireAll: true }).ok).toBe(true)
    expect(applyOwnFieldPatch({ defs: lockedRequired, existing: {}, patch: {}, mayChangeLocked: true, requireAll: true }).ok).toBe(false)
  })

  it("a locked field is changed by an administrator alone; sent back untouched, it is not a change", () => {
    const refused = { ok: false, problem: { code: "FIELD_LOCKED", field: "code", label: "CODE" } }
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { code: "ERP-2" }, mayChangeLocked: false })).toEqual(refused)
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { code: null }, mayChangeLocked: false })).toEqual(refused)
    expect(applyOwnFieldPatch({ defs: DEFS, existing: {}, patch: { code: "ERP-2" }, mayChangeLocked: false })).toEqual(refused)
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { code: " ERP-1 ", units: 4 }, mayChangeLocked: false }))
      .toEqual({ ok: true, set: {}, remove: [], changes: [] })
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { code: "ERP-2" }, mayChangeLocked: true }))
      .toMatchObject({ ok: true, set: { code: "ERP-2" } })
  })

  it("refuses a field the organisation does not have, and a value of the wrong type, by name", () => {
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { budget: 1 }, mayChangeLocked: true }))
      .toEqual({ ok: false, problem: { code: "UNKNOWN_FIELD", field: "budget" } })
    expect(applyOwnFieldPatch({ defs: DEFS, existing, patch: { units: "x" }, mayChangeLocked: true }))
      .toEqual({ ok: false, problem: { code: "INVALID_VALUE", field: "units", label: "UNITS", reason: "NOT_A_NUMBER" } })
  })
})

describe("levels, defaults and what is still empty", () => {
  it("a level is stored as two flags, never both", () => {
    for (const level of ["optional", "recommended", "required"] as const) {
      const flags = requirementFlags(level)
      expect(flags.isRequired && flags.isRecommended).toBe(false)
      expect(requirementOf(flags)).toBe(level)
    }
    // Both flags on a row made by hand read as the stricter one.
    expect(requirementOf({ isRequired: true, isRecommended: true })).toBe("required")
  })

  it("only an administrator changes a locked field", () => {
    expect(["admin", "superadmin"].map(changesLockedOwnFields)).toEqual([true, true])
    expect(["manager", "sales", "support", "viewer", "reviewer", null, undefined].map(changesLockedOwnFields)).toEqual(Array(7).fill(false))
  })

  it("a new record starts with each default that fits its field", () => {
    expect(ownFieldDefaults(DEFS)).toEqual({ units: 1 })
    expect(ownFieldDefaults([def("kind", "select", { options: ["A"], defaultValue: "B" }), def("on", "boolean", { defaultValue: "true" })])).toEqual({ on: true })
  })

  it("reads the fields that exist today and names the ones still waiting", () => {
    const stored = { kind: "Внедрение", units: 0, gone: "x", tender: false }
    expect(readOwnFieldValues(DEFS, stored)).toEqual({ kind: "Внедрение", day: null, code: null, units: 0, tender: false, note: null })
    expect(readOwnFieldValues(DEFS, null)).toMatchObject({ kind: null })
    const waiting = unfilledOwnFields(DEFS, { units: 3 })
    expect(waiting.required.map((f) => f.fieldName)).toEqual(["kind"])
    expect(waiting.recommended.map((f) => f.fieldName)).toEqual(["day"])
    expect(unfilledOwnFields(DEFS, stored).required).toEqual([])
  })
})
