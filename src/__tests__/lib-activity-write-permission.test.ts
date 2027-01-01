import { describe, it, expect } from "vitest"
import { activityWriteDenial } from "@/lib/crm-commands/activity/activity-permissions"

// Regression for the Strix pentest finding L-1: POST /api/v1/activities gated a
// carded activity on write permission for that card's module, but an activity
// with no card (floating, shown in the org-wide feed) resolved to no module and
// passed with no check — so the read-only `viewer` could post to the feed.

describe("activityWriteDenial (pentest L-1)", () => {
  it("blocks a read-only viewer from a floating activity (no card)", () => {
    expect(activityWriteDenial("viewer", { type: "note", content: "hi" })).toBe("activity")
    expect(activityWriteDenial("viewer", {})).toBe("activity")
  })

  it("blocks a viewer from a carded activity on the card's module", () => {
    expect(activityWriteDenial("viewer", { contactId: "c1", type: "note" })).toBe("contacts")
    expect(activityWriteDenial("viewer", { relatedType: "deal", relatedId: "d1" })).toBe("deals")
  })

  it("allows a sales user (writes CRM cards) both carded and floating activities", () => {
    expect(activityWriteDenial("sales", { contactId: "c1", type: "note" })).toBeNull()
    expect(activityWriteDenial("sales", { type: "note", content: "floating" })).toBeNull()
  })

  it("allows admin anything", () => {
    expect(activityWriteDenial("admin", {})).toBeNull()
    expect(activityWriteDenial("admin", { companyId: "co1" })).toBeNull()
  })
})
