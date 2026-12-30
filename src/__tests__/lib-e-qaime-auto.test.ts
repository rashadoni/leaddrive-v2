/** «Qaimələr özü yenilənir»: when the extension may read, what the band says, and when a person is called. */
import { describe, expect, it } from "vitest"
import { AUTO_OFF, autoState, autoTurn, callsForSignIn, clockOf, lookBackFrom, nextReading, readAutoSettings, ribbonOf, type AutoSettings, type Reading } from "@/lib/finance/e-qaime-auto/rules"

const on: AutoSettings = { ...AUTO_OFF, on: true }
// Thursday 2026-12-31 in Baku is UTC+4.
const baku = (time: string, day = "2026-12-31") => new Date(`${day}T${time}:00+04:00`)
const at = (time: string, day?: string) => clockOf(baku(time, day), "Asia/Baku")
const read = (time: string, outcome: Reading["outcome"] = "done"): Reading => ({ startedAt: baku(time), outcome, fresh: 0 })
const spot = (time: string, day?: string) => at(time, day)

describe("what an organization keeps", () => {
  it("is off until switched on, and what cannot be read is the default", () => {
    expect(readAutoSettings(null)).toEqual(AUTO_OFF)
    expect(readAutoSettings({ eQaimeAuto: { on: true, every: 7, from: 20, to: 9, days: "never", people: ["a", 5], push: false } })).toEqual({ on: true, every: 15, from: 9, to: 18, days: "work", people: ["a"], push: false })
  })
  it("reads the day and the hour by the organization's zone", () => {
    expect(clockOf(new Date("2026-12-30T20:30:00Z"), "Asia/Baku")).toEqual({ day: "2026-12-31", minute: 30, weekday: 4 })
  })
})

describe("may it read now", () => {
  const turn = (time: string, last: Reading | null, settings = on, day?: string) => autoTurn(settings, at(time, day), last, baku(time, day))
  it("never when off, outside the hours or on a day off: and then the sign-in is not kept alive either", () => {
    expect(turn("11:00", null, AUTO_OFF)).toMatchObject({ due: false, keep: false })
    expect(turn("08:59", null)).toMatchObject({ due: false, keep: false })
    expect(turn("18:01", null)).toMatchObject({ due: false, keep: false })
    expect(turn("11:00", null, on, "2027-01-02")).toMatchObject({ due: false, keep: false })
    expect(turn("11:00", null, { ...on, days: "all" }, "2027-01-02")).toMatchObject({ due: true, keep: true })
  })
  it("at once after the sign-in, then by its step", () => {
    expect(turn("09:07", null)).toMatchObject({ due: true, keep: true })
    expect(turn("11:10", read("11:00"))).toEqual({ due: false, keep: true, askIn: 300 })
    expect(turn("11:14", read("11:00"))).toEqual({ due: false, keep: true, askIn: 60 })
    expect(turn("11:15", read("11:00"))).toMatchObject({ due: true })
    expect(turn("11:15", read("11:00"), { ...on, every: 60 })).toMatchObject({ due: false })
  })
  it("does not start beside one that runs, forgets one whose tab was closed, and tries again after a failure", () => {
    expect(turn("11:09", read("11:00", "running"))).toMatchObject({ due: false })
    expect(turn("11:10", read("11:00", "running"))).toMatchObject({ due: true })
    expect(turn("11:04", read("11:00", "failed"))).toMatchObject({ due: false })
    expect(turn("11:05", read("11:00", "failed"))).toMatchObject({ due: true })
    // Whoever signs in again after the portal closed the door does not wait.
    expect(turn("11:01", read("11:00", "signed_out"))).toMatchObject({ due: true })
  })
  it("looks back far enough for answers still to come, and over the whole time nothing was read", () => {
    expect(lookBackFrom("2026-12-31", null)).toBeNull()
    expect(lookBackFrom("2026-12-31", "2026-12-31")).toBe("2026-11-26")
    expect(lookBackFrom("2026-12-31", "2026-10-31")).toBe("2026-09-26")
  })
})

describe("what the band says", () => {
  it("knows reading, stopped, not signed in, resting and off", () => {
    expect(autoState(on, at("11:47"), spot("11:45"))).toBe("reading")
    expect(autoState(on, at("11:47"), spot("10:15"))).toBe("stopped")
    expect(autoState(on, at("09:10"), spot("18:00", "2026-12-30"))).toBe("signin")
    expect(autoState(on, at("20:00"), spot("18:00"))).toBe("resting")
    expect(autoState(AUTO_OFF, at("11:47"), spot("11:45"))).toBe("off")
  })
  it("names the next reading, over a day off too", () => {
    expect(nextReading(on, at("11:47"), spot("11:45"))).toEqual({ day: "2026-12-31", minute: 720 })
    expect(nextReading(on, at("07:00"), null)).toEqual({ day: "2026-12-31", minute: 540 })
    expect(nextReading(on, at("17:55"), spot("17:50"))).toEqual({ day: "2027-01-01", minute: 540 })
    expect(nextReading(on, at("20:00", "2027-01-01"), null)).toEqual({ day: "2027-01-04", minute: 540 })
    expect(nextReading(AUTO_OFF, at("11:47"), null)).toBeNull()
  })
  it("draws the day: what was read, missed since, and is ahead", () => {
    const line = ribbonOf({ ...on, every: 60 }, at("12:30"), [{ minute: 550, fresh: 0 }, { minute: 612, fresh: 2 }])
    expect(line.ticks.filter((one) => one.state === "read").map((one) => one.at)).toEqual([550, 612])
    // 09:00 was caught up by the reading at 09:10; 11:00 comes less than a step after 10:12.
    expect(line.ticks.filter((one) => one.state === "missed").map((one) => one.at)).toEqual([720])
    expect(line.ticks.filter((one) => one.state === "ahead").map((one) => one.at)).toEqual([780, 840, 900, 960, 1020, 1080])
    expect(line.marks).toEqual([{ at: 612, count: 2 }])
    expect([line.from, line.to]).toEqual([480, 1140])
  })
})

describe("when a person is called", () => {
  const call = (time: string, last: ReturnType<typeof spot> | null, toldDay: string | null = null, day?: string) => callsForSignIn(on, at(time, day), last, toldDay)
  it("half an hour into the day, and a while after it stopped", () => {
    expect(call("09:20", spot("18:00", "2026-12-30"))).toBeNull()
    expect(call("09:30", spot("18:00", "2026-12-30"))).toBe("signin")
    expect(call("11:00", spot("10:15"))).toBeNull()
    expect(call("11:06", spot("10:15"))).toBe("stopped")
  })
  it("once a day about one silence; never where nobody ever read or it was given up long ago", () => {
    expect(call("15:00", spot("10:15"), "2026-12-31")).toBeNull()
    expect(call("10:00", spot("10:15", "2026-12-30"), "2026-12-30")).toBe("signin")
    expect(call("11:00", null)).toBeNull()
    expect(call("11:00", spot("11:00", "2026-12-10"))).toBeNull()
    expect(call("11:00", spot("11:00"))).toBeNull()
  })
})
