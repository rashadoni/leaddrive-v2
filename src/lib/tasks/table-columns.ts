/**
 * The columns of the /tasks table (owner 2026-12-13, docs/module-plans/own-fields.md).
 *
 * The table could hide columns before there were saved columns: a person's choice lives in their
 * browser as the HIDDEN keys (a custom field is `cf:<id>`), the organisation's default — as the
 * same list in a reserved shared view; the boards' tables read both. That choice is kept: it is
 * what the table shows while no saved view is applied. A saved view remembers columns the way
 * every list does — an ordered list of ids, an own field as `own:<fieldName>`.
 *
 * Pure: no React, no browser.
 */
import { ownColumnField, ownColumnId } from "@/lib/list-columns"

/** In the order the table always had them. The task's name is always first and is not one. */
export const TASK_COLUMNS = ["category", "type", "eventType", "priority", "status", "dueDate", "assignee", "project"] as const
export type TaskColumn = (typeof TASK_COLUMNS)[number]

interface TaskField { id: string; fieldName: string }

/** What the hidden keys leave on the table, in the order the person last gave (`order`); the rest in the usual one. */
export function shownTaskColumns(hidden: ReadonlySet<string>, fields: readonly TaskField[], order: readonly string[] = []): string[] {
  const shown = [
    ...TASK_COLUMNS.filter((key) => !hidden.has(key)),
    ...fields.filter((field) => !hidden.has(`cf:${field.id}`)).map((field) => ownColumnId(field.fieldName)),
  ]
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length + shown.indexOf(id))
  return [...shown].sort((a, b) => place(a) - place(b))
}

/** The same choice as hidden keys — how the browser and the boards' tables keep it. */
export function hiddenTaskColumns(columns: readonly string[], fields: readonly TaskField[]): string[] {
  const shown = new Set(columns)
  return [
    ...TASK_COLUMNS.filter((key) => !shown.has(key)),
    ...fields.filter((field) => !shown.has(ownColumnId(field.fieldName))).map((field) => `cf:${field.id}`),
  ]
}

/** A column id as the table draws it: a standard key, or the custom field. */
export function taskColumnField<Field extends TaskField>(id: string, fields: readonly Field[]): Field | null {
  const name = ownColumnField(id)
  return name === null ? null : fields.find((field) => field.fieldName === name) ?? null
}
