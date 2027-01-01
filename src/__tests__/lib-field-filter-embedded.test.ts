import { describe, it, expect } from "vitest"
import { filterEmbedded, filterEmbeddedList } from "@/lib/field-filter"

// Regression for the Strix pentest finding M-1: field hiding was applied only to
// the top-level entity, so a contact's phone (hidden for sales/viewer) leaked
// through embedded objects in deal/company payloads. filterEmbedded(List) applies
// the related type's permissions to the embedded value.

const contactPerms = { phone: "hidden" } // phone hidden for this role

describe("filterEmbedded (pentest M-1)", () => {
  it("removes a hidden field from an embedded object for a restricted role", () => {
    const contact = { id: "c1", fullName: "A", phone: "+99450", email: "a@b.c" }
    const out = filterEmbedded(contact, contactPerms, "sales")
    expect(out).not.toHaveProperty("phone")
    expect(out).toMatchObject({ id: "c1", fullName: "A", email: "a@b.c" })
  })

  it("keeps everything for admin", () => {
    const contact = { id: "c1", phone: "+99450" }
    expect(filterEmbedded(contact, contactPerms, "admin")).toHaveProperty("phone")
  })

  it("passes null/undefined through as null", () => {
    expect(filterEmbedded(null, contactPerms, "sales")).toBeNull()
    expect(filterEmbedded(undefined, contactPerms, "sales")).toBeNull()
  })

  it("filters every element of an embedded list", () => {
    const list = [
      { id: "c1", phone: "+1" },
      { id: "c2", phone: "+2" },
    ]
    const out = filterEmbeddedList(list, contactPerms, "viewer")
    expect(out).toEqual([{ id: "c1" }, { id: "c2" }])
  })

  it("always strips credential columns, even for admin", () => {
    const out = filterEmbedded({ id: "u1", passwordHash: "x", name: "n" }, {}, "admin")
    expect(out).not.toHaveProperty("passwordHash")
    expect(out).toMatchObject({ id: "u1", name: "n" })
  })
})
