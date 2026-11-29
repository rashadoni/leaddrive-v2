import { describe, expect, it } from "vitest"

import { chatOrderKey, chatOrdersSetting, senderPhone, takesOrdersFrom } from "@/lib/pharmacy-orders/whatsapp-orders/setting"

// Orders written in WhatsApp (lib/pharmacy-orders/whatsapp-orders): which number takes them, from whom.
describe("a WhatsApp number that takes pharmacy orders", () => {
  it("is off unless its setting says so, and anything unreadable is off", () => {
    expect(takesOrdersFrom({}, "994501234567")).toBe(false)
    expect(takesOrdersFrom({ pharmacyOrders: { enabled: false, onlyFrom: [] } }, "994501234567")).toBe(false)
    expect(takesOrdersFrom({ pharmacyOrders: { enabled: "yes" } }, "994501234567")).toBe(false)
    expect(chatOrdersSetting(null)).toEqual({ enabled: false, onlyFrom: [] })
  })

  it("takes every sender when no trial list is set, and only the listed ones while it is", () => {
    expect(takesOrdersFrom({ pharmacyOrders: { enabled: true, onlyFrom: [] } }, "994501234567")).toBe(true)
    const trial = { pharmacyOrders: { enabled: true, onlyFrom: ["+994501234567"] } }
    expect(takesOrdersFrom(trial, "994501234567")).toBe(true)
    expect(takesOrdersFrom(trial, "994551112233")).toBe(false)
  })

  it("reads Meta's wa_id as a phone, and a business-scoped id as no phone at all", () => {
    expect(senderPhone("994501234567")).toBe("+994501234567")
    expect(senderPhone("AZ.1234567890abcdef")).toBeNull()
    expect(takesOrdersFrom({ pharmacyOrders: { enabled: true, onlyFrom: [] } }, "AZ.1234567890abcdef")).toBe(false)
  })

  it("keys a chat's orders apart from every call id", () => {
    expect(chatOrderKey("conv-1", 2)).toBe("wa:conv-1:2")
  })
})
