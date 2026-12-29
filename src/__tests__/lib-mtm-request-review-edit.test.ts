import { describe, expect, it } from "vitest"
import { changesOf, DoctorRequestEditSchema, editedContactPayload, editedWorkplacePayload, WorkplaceRequestEditSchema } from "@/lib/mtm/request-review-edit"

// Zeytun via the owner, 2026-12-29: a manager corrects an agent's request before deciding it.
describe("a manager's correction of a request", () => {
  it("names only what differs, and leaves a field the body does not name alone", () => {
    expect(changesOf({ displayName: "Aysel Misal", phone: null, clinicName: "Klinika" }, { displayName: "Aysel Misalova", phone: "", clinicName: undefined }))
      .toEqual([{ field: "displayName", from: "Aysel Misal", to: "Aysel Misalova" }, { field: "phone", from: null, to: "" }])
  })

  it("does not let a doctor's name be emptied, and turns blank optional fields into nothing", () => {
    expect(DoctorRequestEditSchema.safeParse({ expectedUpdatedAt: "2026-12-29T08:00:00.000Z", displayName: " " }).success).toBe(false)
    expect(DoctorRequestEditSchema.parse({ expectedUpdatedAt: "2026-12-29T08:00:00.000Z", phone: "  " }).phone).toBeNull()
    expect(DoctorRequestEditSchema.safeParse({ expectedUpdatedAt: "2026-12-29T08:00:00.000Z", status: "APPROVED" }).success).toBe(false)
  })

  it("corrects only the doctor's fields the agent sent, never adds one", () => {
    const payload = { phone: "+994501112233", specialtyName: "Kardioloq" }
    expect(editedContactPayload(payload, { phone: "+994551112233" })).toEqual({
      payload: { phone: "+994551112233", specialtyName: "Kardioloq" },
      changes: [{ field: "phone", from: "+994501112233", to: "+994551112233" }],
    })
    expect(editedContactPayload(payload, { email: "a@b.az" })).toEqual({ refused: "email" })
    expect(editedContactPayload(payload, { category: "A" })).toEqual({ refused: "category" })
    expect(editedContactPayload({ firstName: "Aysel" }, { firstName: " " })).toEqual({ refused: "firstName" })
  })

  it("corrects the post and a new place's name, but not the name of a clinic of the base", () => {
    const stamp = "2026-12-29T08:00:00.000Z"
    const newPlace = { customerId: undefined, newPlace: { name: "Xetai Tibb", address: null }, jobTitle: null }
    expect(editedWorkplacePayload(newPlace, WorkplaceRequestEditSchema.parse({ expectedUpdatedAt: stamp, placeName: "Xətai Tibb Mərkəzi", jobTitle: "Həkim" }))).toMatchObject({
      payload: { newPlace: { name: "Xətai Tibb Mərkəzi", address: null }, jobTitle: "Həkim" },
      changes: [{ field: "jobTitle", from: null, to: "Həkim" }, { field: "placeName", from: "Xetai Tibb", to: "Xətai Tibb Mərkəzi" }],
    })
    expect(editedWorkplacePayload({ customerId: "c1", jobTitle: null }, WorkplaceRequestEditSchema.parse({ expectedUpdatedAt: stamp, placeName: "Başqa" }))).toEqual({ refused: "placeName" })
  })
})
