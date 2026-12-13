/** The columns of the /tasks table: the old «hidden keys» of a browser and the ordered list of a view are one choice. */
import { describe, expect, it } from "vitest"
import { hiddenTaskColumns, shownTaskColumns } from "@/lib/tasks/table-columns"

const fields = [{ id: "f1", fieldName: "room" }, { id: "f2", fieldName: "floor" }]

describe("the columns of the task table", () => {
  it("what a person hid before views remembered columns is what they see now", () => {
    expect(shownTaskColumns(new Set(["category", "project", "cf:f2"]), fields)).toEqual(
      ["type", "eventType", "priority", "status", "dueDate", "assignee", "own:room"])
  })

  it("the choice goes to hidden keys and back, in the order it was given; a column without a place comes last", () => {
    const chosen = ["own:floor", "dueDate", "status"]
    const hidden = new Set(hiddenTaskColumns(chosen, fields))
    expect(hidden).toEqual(new Set(["category", "type", "eventType", "priority", "assignee", "project", "cf:f1"]))
    expect(shownTaskColumns(hidden, fields, chosen)).toEqual(chosen)
    hidden.delete("cf:f1")
    expect(shownTaskColumns(hidden, fields, chosen)).toEqual([...chosen, "own:room"])
  })
})
