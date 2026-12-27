import { describe, expect, it } from "vitest"
import { checklistOf, dayOf, daysTo, isStockTaskType, stageBack, stageFor, taskGroup } from "@/components/tasks/card/model"

const TODAY = "2026-12-27"
const PLAIN = ["pending", "in_progress", "completed"].map((key) => ({ key, label: key }))

describe("how a task stands", () => {
  it.each([
    ["pending", "2027-01-09T00:00:00.000Z", "new", 13],
    ["backlog", null, "new", null],
    ["in_progress", "2026-12-30T00:00:00.000Z", "work", 3],
    ["review", "2026-12-27T00:00:00.000Z", "work", 0],
    ["pending", "2026-12-25T00:00:00.000Z", "late", -2],
    ["completed", "2026-12-25T00:00:00.000Z", "done", -2],
    ["done", null, "done", null],
    ["cancelled", "2026-12-25T00:00:00.000Z", "off", -2],
  ])("%s due %s is %s", (status, due, group, left) => expect(taskGroup(status, due, TODAY)).toEqual({ group, left }))

  it("keeps a day a day in any time zone, and counts whole days over a year's end", () => {
    expect(dayOf("2026-12-30T00:00:00.000Z")).toBe("2026-12-30")
    expect(dayOf("2026-12-30")).toBe("2026-12-30")
    expect(daysTo("2027-01-01", TODAY)).toBe(5)
    expect(daysTo("not a day", TODAY)).toBeNull()
  })
})

describe("where a press moves it", () => {
  it("walks the plain stages", () => {
    expect(stageFor(PLAIN, "in_progress")?.key).toBe("in_progress")
    expect(stageFor(PLAIN, "done")?.key).toBe("completed")
    expect(stageBack(PLAIN)?.key).toBe("in_progress")
  })
  it("walks a board's own columns, and offers no stage the board has not got", () => {
    const board = [{ key: "todo", label: "Queue", columnKey: "q" }, { key: "done", label: "Ready", columnKey: "r" }]
    expect(stageFor(board, "in_progress")).toBeNull()
    expect(stageFor(board, "done")?.columnKey).toBe("r")
    expect(stageBack(board)?.key).toBe("todo")
  })
})

it("names the next step of the checklist", () => {
  const items = [{ id: "1", title: "a", completed: true }, { id: "2", title: "b", completed: false }, { id: "3", title: "c", completed: false }]
  expect(checklistOf(items)).toEqual({ done: 1, total: 3, next: items[1] })
  expect(checklistOf([])).toEqual({ done: 0, total: 0, next: null })
})

it("translates only the untouched English type", () => {
  expect(isStockTaskType("task", "Task")).toBe(true)
  expect(isStockTaskType("task", "Iş")).toBe(false)
  expect(isStockTaskType("bug", "Bug")).toBe(false)
})
