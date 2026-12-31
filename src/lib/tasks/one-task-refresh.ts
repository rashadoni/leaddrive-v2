/**
 * One changed task goes back into a list of tasks without the list being read again.
 *
 * Measured on prod 2026-12-31: every edit in a task's card, and every closing of it, read the
 * whole board again — 860 KB for a usual board — and drew all of it; three presses out of four on
 * a board were answered in up to 0.6 s. The list now asks for that one task under its own filters
 * (`&taskId=`), so the answer also says whether the task still belongs to it: moved to another
 * board, deleted, or finished on a page of open tasks — it is gone.
 */

export interface PlacedTask {
  id: string
  boardPosition?: number | null
  dueDate?: string | null
  createdAt?: string
  status?: string
  recurrenceRule?: string | null
}

/** The server's order of a task list: place on the board, then due date (none last), then age, then id. */
function comesBefore(a: PlacedTask, b: PlacedTask): boolean {
  const place = (a.boardPosition ?? 0) - (b.boardPosition ?? 0)
  if (place !== 0) return place < 0
  const due = (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")
  if (due !== 0) return due < 0
  const age = (a.createdAt ?? "").localeCompare(b.createdAt ?? "")
  return age !== 0 ? age < 0 : a.id < b.id
}

const samePlace = (a: PlacedTask, b: PlacedTask) =>
  (a.boardPosition ?? 0) === (b.boardPosition ?? 0) && (a.dueDate ?? null) === (b.dueDate ?? null)

/** The list with this task as it is now; `null` — the task is no longer of this list. */
export function putTask<T extends PlacedTask>(list: readonly T[], id: string, fresh: T | null): T[] {
  const at = list.findIndex((task) => task.id === id)
  if (fresh && at >= 0 && samePlace(list[at], fresh)) return list.map((task, i) => (i === at ? fresh : task))
  const rest = at >= 0 ? list.filter((_, i) => i !== at) : [...list]
  if (!fresh) return rest
  const next = rest.findIndex((task) => comesBefore(fresh, task))
  rest.splice(next < 0 ? rest.length : next, 0, fresh)
  return rest
}

const finished = (task: PlacedTask) => task.status === "done" || task.status === "completed"

/**
 * Finishing a repeating task makes the next one on the server: only the whole list shows it.
 * `before` is the row on screen; on a page of open tasks the finished one is simply gone (`null`).
 */
export function mayHaveMadeAnother(before: PlacedTask | undefined, after: PlacedTask | null): boolean {
  if (!before?.recurrenceRule && !after?.recurrenceRule) return false
  return !(before && finished(before)) && (!after || finished(after))
}

/** `scope` is the list's own query («divisionId=…»). Throws when the server did not answer. */
export async function fetchTaskOfList<T extends PlacedTask>(scope: string, id: string): Promise<T | null> {
  const res = await fetch(`/api/v1/tasks?${scope}&taskId=${encodeURIComponent(id)}&limit=1`, { credentials: "include" })
  if (!res.ok) throw new Error(`Failed to load the task (${res.status})`)
  const body = await res.json()
  // A server from before this filter answers with the list's first task: not this one, not an answer.
  const found = (body?.data?.tasks ?? []) as T[]
  if (found.length && found[0].id !== id) throw new Error("Not the task asked for")
  return found[0] ?? null
}

/**
 * Reads of one list that overlap: an answer speaks for the moment its read BEGAN. A whole-list
 * answer keeps the single tasks read after it began, and a single task older than the list on
 * screen, or than another read of the same task, is dropped.
 */
export function listReads<T extends PlacedTask>() {
  let clock = 0
  let listBegan = 0
  const asked = new Map<string, number>()
  const singles = new Map<string, { began: number; task: T | null }>()

  return {
    begin: (): number => ++clock,
    /** The whole list, read since `began`, with what single reads have learned after that. */
    whole(began: number, list: T[]): T[] {
      listBegan = Math.max(listBegan, began)
      let shown = list
      for (const [id, one] of singles) {
        if (one.began > began) shown = putTask(shown, id, one.task)
        else singles.delete(id)
      }
      return shown
    },
    /** One task; undefined when a newer read has already answered for it. */
    async one(id: string, read: () => Promise<T | null>): Promise<{ task: T | null } | undefined> {
      const began = ++clock
      asked.set(id, began)
      const task = await read()
      if (asked.get(id) !== began || listBegan > began) return undefined
      singles.set(id, { began, task })
      return { task }
    },
  }
}
