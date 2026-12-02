/**
 * Which task types a task on a team's board offers (lib/tasks/team-task-types.ts; Zeytun,
 * 2026-12-02). Nothing may disappear: no ticks, or none left in the catalogue — every type;
 * the task's own type is always there.
 */
import { describe, expect, it } from "vitest"
import { offeredTaskTypes, tickedInCatalogueOrder } from "@/lib/tasks/team-task-types"

const all = ["task", "digital", "customer_service", "it", "legal"].map((name) => ({ name }))
const names = (rows: { name: string }[]) => rows.map((row) => row.name)

describe("offeredTaskTypes", () => {
  it("no team or nothing ticked — every type, as before", () => {
    expect(names(offeredTaskTypes(all, null))).toEqual(names(all))
    expect(names(offeredTaskTypes(all, []))).toEqual(names(all))
  })

  it("the team's ticks, in the catalogue's order, plus the task's own type", () => {
    expect(names(offeredTaskTypes(all, ["legal", "customer_service"]))).toEqual(["customer_service", "legal"])
    expect(names(offeredTaskTypes(all, ["legal", "customer_service"], "task"))).toEqual(["task", "customer_service", "legal"])
    expect(names(offeredTaskTypes(all, ["legal"], "legal"))).toEqual(["legal"])
  })

  it("ticks the catalogue no longer has (retired types) leave the whole list, not an empty one", () => {
    expect(names(offeredTaskTypes(all, ["retired_one"]))).toEqual(names(all))
    expect(names(offeredTaskTypes(all, ["retired_one", "it"], "task"))).toEqual(["task", "it"])
  })
})

describe("tickedInCatalogueOrder", () => {
  it("keeps the catalogue's order and drops names it no longer has", () => {
    expect(tickedInCatalogueOrder(all, new Set(["legal", "gone", "digital"]))).toEqual(["digital", "legal"])
  })
})
