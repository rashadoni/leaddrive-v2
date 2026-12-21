/**
 * The days a person's card shows for each step of their sequence, and the organization's morning —
 * pure parts of src/lib/sequence-entity-view.ts and src/lib/sequence-touch-digest.ts.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }))

import { planSteps, viewerDayBounds } from "@/lib/sequence-entity-view"
import { zoneDay } from "@/lib/sequence-touch-digest"

const steps = [
  { type: "call", subject: null, body: null, delayDays: 0 },
  { type: "email", subject: "Hi", body: "b", delayDays: 1 },
  { type: "whatsapp", subject: null, body: null, delayDays: 2 },
  { type: "call", subject: null, body: null, delayDays: 2 },
]

describe("planSteps", () => {
  it("done before the current one, the current on its due day, the next ones each after the previous by its delay", () => {
    const due = new Date("2026-12-08T06:00:00.000Z")
    const plan = planSteps({ steps, currentStep: 1, status: "active", nextStepAt: due, workdaysOnly: false })
    expect(plan.map((s) => s.state)).toEqual(["done", "current", "next", "next"])
    expect(plan.map((s) => s.plannedAt)).toEqual([null, "2026-12-08T06:00:00.000Z", "2026-12-10T06:00:00.000Z", "2026-12-12T06:00:00.000Z"])
  })

  it("working days only: a step falling on the weekend moves to Monday, and the next counts from there", () => {
    const friday = new Date("2026-12-11T06:00:00.000Z")
    const plan = planSteps({ steps, currentStep: 1, status: "active", nextStepAt: friday, workdaysOnly: true })
    // Friday + 2 = Sunday → Monday 14th; Monday + 2 = Wednesday 16th.
    expect(plan[2].plannedAt).toBe("2026-12-14T06:00:00.000Z")
    expect(plan[3].plannedAt).toBe("2026-12-16T06:00:00.000Z")
  })

  it("an ended sequence has no days ahead", () => {
    const plan = planSteps({ steps, currentStep: 2, status: "stopped", nextStepAt: null, workdaysOnly: false })
    expect(plan.map((s) => s.state)).toEqual(["done", "done", "off", "off"])
    expect(plan.every((s) => s.plannedAt === null)).toBe(true)
  })
})

describe("the day boundaries", () => {
  it("the viewer's day, from the browser's offset (Baku, UTC+4 → -240)", () => {
    const { start, end } = viewerDayBounds(new Date("2026-12-08T21:30:00.000Z"), -240)
    // 01:30 on the 9th in Baku: the day is the 9th.
    expect(start.toISOString()).toBe("2026-12-08T20:00:00.000Z")
    expect(end.toISOString()).toBe("2026-12-09T19:59:59.999Z")
  })

  it("the organization's day and hour in its zone", () => {
    const morning = zoneDay(new Date("2026-12-08T05:30:00.000Z"), "Asia/Baku")
    expect(morning).toMatchObject({ day: "2026-12-08", hour: 9 })
    expect(morning.start.toISOString()).toBe("2026-12-07T20:00:00.000Z")
    expect(morning.end.toISOString()).toBe("2026-12-08T19:59:59.999Z")
    expect(zoneDay(new Date("2026-12-08T22:30:00.000Z"), "Asia/Baku")).toMatchObject({ day: "2026-12-09", hour: 2 })
    // A zone the platform does not know is read as UTC, not as a crash.
    expect(zoneDay(new Date("2026-12-08T09:15:00.000Z"), "Mars/Olympus")).toMatchObject({ day: "2026-12-08", hour: 9 })
  })
})
