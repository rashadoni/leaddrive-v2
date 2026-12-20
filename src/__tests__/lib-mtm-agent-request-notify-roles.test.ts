import { describe, expect, it } from "vitest"
import {
  coerceAgentRequestNotifyRoles,
  isToldOfAgentRequests,
  MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS,
  parseAgentRequestNotifyRoles,
} from "@/lib/mtm/agent-request-notify-roles"
import { MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"
import { clientRequestNotificationText, contactChangeRequestNotificationUrl } from "@/lib/mtm/client-request-notification"
import { ENTITY_TO_MODULE, NOTIFICATION_KINDS } from "@/lib/notifications/taxonomy"
import { KINDS_ON_UNLESS_SWITCHED_OFF } from "@/lib/notifications/prefs"

/**
 * «Who is told of agents' requests» (owner, 2026-12-20: «чтоб я мог выбирать,
 * какой роли приходило; Саида хочет, чтоб ей приходило всё, а она админ»).
 */
describe("the roles told of agents' requests", () => {
  it("starts with every role that may decide — nobody loses a notification on the day it ships", () => {
    expect(MTM_SETTING_DEFAULTS.agentRequestNotifyRoles).toEqual(["ADMIN", "MANAGER", "SUPERVISOR"])
    expect(coerceAgentRequestNotifyRoles(undefined)).toEqual(MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS)
    expect(coerceAgentRequestNotifyRoles("ADMIN")).toEqual(MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS)
  })

  it("reads a stored list back as known roles, each once, in one order", () => {
    expect(coerceAgentRequestNotifyRoles(["SUPERVISOR", "ADMIN", "ADMIN", "AGENT", 7])).toEqual(["ADMIN", "SUPERVISOR"])
  })

  it("refuses a list with no role, or with a role that cannot decide", () => {
    expect(parseAgentRequestNotifyRoles([])).toEqual({ success: false, code: "MTM_AGENT_REQUEST_ROLES_EMPTY" })
    expect(parseAgentRequestNotifyRoles(["ADMIN", "AGENT"])).toEqual({ success: false, code: "MTM_AGENT_REQUEST_ROLES_INVALID" })
    expect(parseAgentRequestNotifyRoles("ADMIN")).toEqual({ success: false, code: "MTM_AGENT_REQUEST_ROLES_INVALID" })
    expect(parseAgentRequestNotifyRoles(["MANAGER", "ADMIN"])).toEqual({ success: true, data: ["ADMIN", "MANAGER"] })
  })

  it("tells a reviewer by his MTM role only", () => {
    expect(isToldOfAgentRequests(["ADMIN"], "ADMIN")).toBe(true)
    expect(isToldOfAgentRequests(["ADMIN"], "MANAGER")).toBe(false)
    expect(isToldOfAgentRequests(["ADMIN"], null)).toBe(false)
  })
})

describe("a change to a doctor and a new client place are told like a new doctor", () => {
  it("say what the agent asks, in the reader's language", () => {
    expect(clientRequestNotificationText("az", { kind: "contactChange", agentName: "Gülər Əliyeva", doctorName: "Məmmədova Afaq", change: "WORKPLACE_UPSERT" }))
      .toEqual({ title: "Həkim üzrə dəyişiklik: agent qərar gözləyir", message: "Gülər Əliyeva — «Məmmədova Afaq»: iş yerini dəyişmək. Yoxlayın və təsdiq edin və ya rədd edin." })
    expect(clientRequestNotificationText("ru", { kind: "customerCreate", agentName: "Gülər Əliyeva", placeName: "22 saylı Uşaq Poliklinikası" }).title)
      .toBe("Новое место клиента: агент просит добавить")
    // A reader who chose no language reads the application's default.
    expect(clientRequestNotificationText(null, { kind: "contactChange", agentName: "", doctorName: "", change: "CONTACT_UPDATE" }).message).toContain("—")
  })

  it("open the doctor's card, belong to the field module, and stay on until switched off", () => {
    expect(contactChangeRequestNotificationUrl("c-1")).toBe("/mtm/contacts/c-1")
    for (const [kind, entityType] of [
      ["mtm.contactChangeRequest.submitted", "mtm_contact_change_request"],
      ["mtm.customerCreateRequest.submitted", "mtm_customer_create_request"],
    ] as const) {
      expect(ENTITY_TO_MODULE[entityType]).toBe("mtm")
      expect(NOTIFICATION_KINDS.some((item) => item.kind === kind && item.entityType === entityType)).toBe(true)
      expect(KINDS_ON_UNLESS_SWITCHED_OFF.has(kind)).toBe(true)
    }
  })
})
