/**
 * The pure halves of three of the four small things from the Dynamics 365 review (owner, 2026-12-06):
 * how long a deal stands where it stands (src/lib/deals/deal-overview.ts, stageTiming), what a copy
 * of a deal takes (src/lib/deals/deal-copy.ts), and which «worth filling» fields a save leaves empty
 * (src/components/custom-fields/own-field-inputs.tsx).
 */
import { describe, expect, it } from "vitest"
import { stageTiming } from "@/lib/deals/deal-overview"
import { copiesLines, dealCopyInput, type DealCopyContext, type DealCopySource } from "@/lib/deals/deal-copy"
import { emptyRecommendedFields } from "@/components/custom-fields/own-field-inputs"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString()

describe("stageTiming", () => {
  const now = new Date(2026, 10, 21, 15)

  it("an open deal: calendar days on the stage since the move, and in work since creation", () => {
    expect(stageTiming({ createdAt: at(2026, 3, 17, 10), stageChangedAt: at(2026, 11, 12, 23), kind: "open", now })).toEqual({
      since: at(2026, 11, 12, 23), daysOnStage: 9, daysInWork: 249, closed: false,
    })
  })

  it("a deal never moved has stood on its stage since it was created", () => {
    expect(stageTiming({ createdAt: at(2026, 11, 1), stageChangedAt: null, kind: "open", now })).toMatchObject({ daysOnStage: 20, daysInWork: 20 })
  })

  it("moved today is 0 days; a move recorded before the creation counts from the creation", () => {
    expect(stageTiming({ createdAt: at(2026, 3, 1), stageChangedAt: at(2026, 11, 21, 9), kind: "open", now }).daysOnStage).toBe(0)
    expect(stageTiming({ createdAt: at(2026, 11, 10), stageChangedAt: at(2026, 11, 2), kind: "open", now })).toMatchObject({ since: at(2026, 11, 10), daysOnStage: 11 })
  })

  it("a closed deal: the days from creation to the move that closed it, not to today", () => {
    expect(stageTiming({ createdAt: at(2026, 3, 17), stageChangedAt: at(2026, 6, 2), kind: "won", now })).toMatchObject({ daysInWork: 77, closed: true })
    expect(stageTiming({ createdAt: at(2026, 3, 17), stageChangedAt: null, kind: "lost", now })).toMatchObject({ daysInWork: 0, closed: true })
  })
})

const def = (fieldName: string, extra: Partial<OwnFieldDef> = {}): OwnFieldDef => ({
  id: `f-${fieldName}`, fieldName, fieldLabel: fieldName, fieldType: "text", options: [],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, ...extra,
})

describe("dealCopyInput", () => {
  const source: DealCopySource = {
    name: "Akkord — bulud", nameNote: "2027", companyId: "co-1", contactId: "ct-1", pipelineId: "pl-1",
    valueAmount: 18400, currency: "AZN", tags: ["bulud"], customFields: { partner: "Smart", margin: 18, note: "  " },
  }
  const context = (extra: Partial<DealCopyContext> = {}): DealCopyContext => ({
    pipelineId: "pl-1", firstOpenStage: "INTAKE",
    ownDefs: [def("partner"), def("margin", { fieldType: "number", adminOnly: true }), def("note")],
    mayChangeLocked: true, writable: () => true, ...extra,
  })

  it("takes the parties, the money, the pipeline's first open stage, the tags, the note and the filled own fields", () => {
    const input = dealCopyInput(source, context())
    expect(input).toEqual({
      name: "Akkord — bulud", companyId: "co-1", contactId: "ct-1", pipelineId: "pl-1", stage: "INTAKE",
      valueAmount: 18400, currency: "AZN", tags: ["bulud"], nameNote: "2027", customFields: { partner: "Smart", margin: 18 },
    })
    expect(input.tags).not.toBe(source.tags)
    expect(copiesLines(input)).toBe(true)
  })

  it("never the owner, the close date or the campaign: the copy is the presser's new deal", () => {
    const input = dealCopyInput(source, context()) as Record<string, unknown>
    for (const field of ["assignedTo", "expectedClose", "campaignId", "probability", "notes"]) expect(input).not.toHaveProperty(field)
  })

  it("a locked own field only for an administrator; a field the person may not write, not at all", () => {
    expect(dealCopyInput(source, context({ mayChangeLocked: false })).customFields).toEqual({ partner: "Smart" })
    const noAmount = dealCopyInput(source, context({ writable: (field) => field !== "valueAmount" }))
    expect(noAmount).not.toHaveProperty("valueAmount")
    expect(copiesLines(noAmount)).toBe(false)
    expect(dealCopyInput(source, context({ writable: (field) => field !== "customFields" }))).not.toHaveProperty("customFields")
  })

  it("no active pipeline: neither pipeline nor stage, the default decides", () => {
    const input = dealCopyInput(source, context({ pipelineId: null, firstOpenStage: null }))
    expect(input).not.toHaveProperty("pipelineId")
    expect(input).not.toHaveProperty("stage")
  })
})

describe("emptyRecommendedFields", () => {
  const defs = [
    def("margin", { isRecommended: true, description: "Без маржи нет отчёта" }),
    def("region", { isRequired: true }),
    def("vip", { isRecommended: true, fieldType: "boolean" }),
    def("budget", { isRecommended: true, adminOnly: true }),
    def("partner"),
  ]

  it("the «worth filling» fields left empty that this person may fill; never a checkbox, never a required or optional one", () => {
    expect(emptyRecommendedFields(defs, { margin: " ", region: "", vip: false, budget: "", partner: "" }, false).map((d) => d.fieldName)).toEqual(["margin"])
    expect(emptyRecommendedFields(defs, { margin: "", budget: "" }, true).map((d) => d.fieldName)).toEqual(["margin", "budget"])
    expect(emptyRecommendedFields(defs, { margin: "12", budget: "5" }, true)).toEqual([])
  })
})
