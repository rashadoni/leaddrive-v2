import { describe, expect, it } from "vitest"
import { leadConversionBlockers } from "@/lib/inbox/lead-conversion-blockers"
import { extractPhoneNumber } from "@/lib/inbox/customer-phone"

/**
 * Why «Create and assign» is off (owner, 2026-12-06: the button was grey and named no reason).
 * The list is what the dialog shows beside the button, so every way the button is off has a word.
 */
describe("what stops a conversation becoming a lead", () => {
  const ready = { contactName: "Günel", phone: "+994 50 123 45 67", assigneeId: "u-1", offered: 2 }

  it("nothing, once there is a name, a full phone and somebody to give it to", () => {
    expect(leadConversionBlockers(ready)).toEqual([])
  })

  it("names every missing thing, in the order the form is read", () => {
    expect(leadConversionBlockers({ contactName: "  ", phone: " ", assigneeId: "", offered: 2 }))
      .toEqual(["name", "phone", "assignee"])
  })

  it("tells a phone that is missing from one the server would refuse", () => {
    expect(leadConversionBlockers({ ...ready, phone: "" })).toEqual(["phone"])
    // Eight digits passed the dialog's old «seven or more» and came back from the route as an error.
    for (const phone of ["12345678", "050 123", "+994 00 000 00 00"]) {
      expect(extractPhoneNumber(phone), phone).toBeNull()
      expect(leadConversionBlockers({ ...ready, phone }), phone).toEqual(["phoneInvalid"])
    }
    for (const phone of ["0501234567", "994501234567", "+49 151 12345678"]) {
      expect(leadConversionBlockers({ ...ready, phone }), phone).toEqual([])
    }
  })

  it("does not ask to choose when there is nobody to choose from", () => {
    expect(leadConversionBlockers({ ...ready, assigneeId: "", offered: 0 })).toEqual(["nobody"])
  })
})
