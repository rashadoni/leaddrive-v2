/**
 * One changed task goes back into a list without the list being read again
 * (src/lib/tasks/one-task-refresh.ts): its place, and reads that overlap.
 */
import { describe, expect, it } from "vitest"
import { listReads, mayHaveMadeAnother, putTask, type PlacedTask } from "@/lib/tasks/one-task-refresh"

const task = (id: string, boardPosition: number, more: Partial<PlacedTask> & { title?: string } = {}) =>
  ({ id, boardPosition, dueDate: null, createdAt: "2026-12-01T00:00:00.000Z", status: "todo", title: id, ...more })
const ids = (list: { id: string }[]) => list.map((x) => x.id).join("")

describe("putTask", () => {
  const list = [task("a", 0), task("b", 10), task("c", 20)]

  it("keeps a task where it stood when its place did not change", () => {
    const next = putTask(list, "b", task("b", 10, { title: "renamed" }))
    expect(ids(next)).toBe("abc")
    expect(next[1].title).toBe("renamed")
  })
  it("moves a task to its new place, and puts in one the list did not have", () => {
    expect(ids(putTask(list, "c", task("c", -5)))).toBe("cab")
    expect(ids(putTask(list, "n", task("n", 15)))).toBe("abnc")
    expect(ids(putTask(list, "n", task("n", 99)))).toBe("abcn")
  })
  it("orders the same place as the server does: the nearest due first, none last, then the older", () => {
    const same = [task("a", 0, { dueDate: "2026-12-10" }), task("b", 0)]
    expect(ids(putTask(same, "n", task("n", 0, { dueDate: "2026-12-05" })))).toBe("nab")
    expect(ids(putTask(same, "n", task("n", 0, { createdAt: "2026-12-02T00:00:00.000Z" })))).toBe("abn")
  })
  it("takes out a task that is no longer of the list, and leaves the given list as it was", () => {
    expect(ids(putTask(list, "b", null))).toBe("ac")
    expect(ids(putTask(list, "x", null))).toBe("abc")
    expect(ids(list)).toBe("abc")
  })
})

describe("mayHaveMadeAnother", () => {
  const open = task("a", 0, { recurrenceRule: "weekly" })
  const done = { ...open, status: "completed" }
  it("is so when a repeating task has just been finished — also where the finished one is not shown", () => {
    expect(mayHaveMadeAnother(open, done)).toBe(true)
    expect(mayHaveMadeAnother(open, null)).toBe(true)
    expect(mayHaveMadeAnother(undefined, done)).toBe(true)
  })
  it("is not so for an ordinary task, one still open, or one finished before", () => {
    expect(mayHaveMadeAnother(task("a", 0), task("a", 0, { status: "done" }))).toBe(false)
    expect(mayHaveMadeAnother(open, { ...open })).toBe(false)
    expect(mayHaveMadeAnother(done, done)).toBe(false)
  })
})

describe("listReads", () => {
  it("a whole list asked for before the edit does not undo the task read after it", async () => {
    const reads = listReads<ReturnType<typeof task>>()
    const began = reads.begin()
    await reads.one("a", async () => task("a", 0, { title: "new" }))
    expect(reads.whole(began, [task("a", 0, { title: "old" })])[0].title).toBe("new")
    // The next whole list knows better than the single read.
    expect(reads.whole(reads.begin(), [task("a", 0, { title: "newer" })])[0].title).toBe("newer")
  })
  it("a task deleted meanwhile does not come back with an older list", async () => {
    const reads = listReads<ReturnType<typeof task>>()
    const began = reads.begin()
    await reads.one("a", async () => null)
    expect(reads.whole(began, [task("a", 0), task("b", 1)]).map((x) => x.id)).toEqual(["b"])
  })
  it("an answer that comes late is dropped: after a newer read of the same task, or a newer list", async () => {
    const reads = listReads<ReturnType<typeof task>>()
    let slow!: (value: ReturnType<typeof task>) => void
    const first = reads.one("a", () => new Promise((resolve) => { slow = resolve }))
    expect(await reads.one("a", async () => task("a", 0, { title: "second" }))).toBeDefined()
    slow(task("a", 0, { title: "first" }))
    expect(await first).toBeUndefined()

    let late!: (value: ReturnType<typeof task>) => void
    const before = reads.one("b", () => new Promise((resolve) => { late = resolve }))
    reads.whole(reads.begin(), [])
    late(task("b", 0))
    expect(await before).toBeUndefined()
  })
})
