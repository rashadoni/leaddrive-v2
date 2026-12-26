// Whose client a company is (owner, 2026-12-26: «Пометка сама — одни кадры или пришли с staffdrive.app: StaffDrive, у остальных LeadDrive»).
import { describe, expect, it } from "vitest"
import { readCameFrom } from "@/lib/came-from"
import { productLineOf } from "@/lib/product-line"

const company = (features: string[], more: Record<string, unknown> = {}) => ({ plan: "professional", addons: [], features, modules: {}, settings: {}, ...more })

describe("whose client a company is", () => {
  it("Personnel alone is StaffDrive's, whatever the settings beside it", () => {
    expect(productLineOf(company(["personnel", "settings"]))).toBe("staffdrive")
    expect(productLineOf(company(["settings"], { modules: { personnel: true, crm: false } }))).toBe("staffdrive")
  })
  it("Personnel beside anything else, and a company without it, are LeadDrive's", () => {
    for (const features of [["personnel", "crm", "sales"], ["personnel", "contracts"], ["personnel", "route-field"], ["crm", "sales"], ["mtm"], []]) expect(productLineOf(company([...features, "settings"])), features.join()).toBe("leaddrive")
  })
  it("a company sent by staffdrive.app stays StaffDrive's after it takes more", () => {
    expect(productLineOf(company(["personnel", "contracts", "settings"], { settings: { cameFrom: "staffdrive" } }))).toBe("staffdrive")
  })
  it("remembers only our own site's name", () => {
    expect(["staffdrive", "StaffDrive", "evil", "", null, ["staffdrive"]].map(readCameFrom)).toEqual(["staffdrive", null, null, null, null, null])
    expect(productLineOf(company(["crm"], { settings: { cameFrom: "evil" } }))).toBe("leaddrive")
  })
})
