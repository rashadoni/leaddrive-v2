/**
 * The groups of a list that has no money in it — companies since 2026-12-13 («Свои поля у
 * компаний»): how many records each value of a column holds, over every record the filters
 * match. Deals count sums too and keep their own file (src/lib/deals/list-groups.ts).
 *
 * The answer also serves the filter of a column: the values it can be filtered by are the
 * groups of that column.
 *
 * A standard column is counted by the database. An own field lives in a JSON column Prisma
 * cannot group by, so those rows are read (one column each) and counted here — up to
 * `GROUP_ROWS_MAX`, above which the answer says so (`capped`).
 */
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import { ownGroupKeys, type ListColumnSpecs } from "@/lib/list-filters"
import { ownColumnField } from "@/lib/list-columns"

export const GROUP_ROWS_MAX = 20_000

export interface ListGroup {
  /** The column's value; "" — not set. */
  key: string
  /** The value in words when the key is an id; null — the screen reads the key itself. */
  label: string | null
  count: number
  /** Deals' groups carry sums; these never do. */
  sums: null
}

export async function countListGroups(input: {
  specs: ListColumnSpecs
  groupBy: string
  ownFields: readonly OwnFieldDef[]
  locale: string
  /** Counts by one column of the table. */
  countBy: (field: string) => Promise<{ value: unknown; count: number }[]>
  /** `customFields` of at most `take` matching records. */
  readOwn: (take: number) => Promise<{ customFields: unknown }[]>
  /** Names for keys that are ids. */
  labelsOf?: (column: string, keys: string[]) => Promise<Map<string, string>>
}): Promise<{ groups: ListGroup[]; capped: boolean }> {
  const { groupBy, ownFields } = input
  const counts = new Map<string, number>()
  const add = (key: string, count: number) => counts.set(key, (counts.get(key) ?? 0) + count)

  let capped = false
  const own = ownColumnField(groupBy)
  if (own === null) {
    // No value and an empty text are one group: «not set».
    for (const row of await input.countBy(input.specs[groupBy].field)) add(String(row.value ?? ""), row.count)
  } else {
    const rows = await input.readOwn(GROUP_ROWS_MAX + 1)
    capped = rows.length > GROUP_ROWS_MAX
    // A record of a «several values» field counts in the group of each value it holds.
    for (const row of rows.slice(0, GROUP_ROWS_MAX)) {
      for (const key of ownGroupKeys(((row.customFields ?? {}) as Record<string, unknown>)[own])) add(key, 1)
    }
  }

  const keys = [...counts.keys()]
  const labels = (await input.labelsOf?.(groupBy, keys.filter(Boolean))) ?? new Map<string, string>()
  const options = own === null ? null : ownFields.find((field) => field.fieldName === own && (field.fieldType === "select" || field.fieldType === "multiselect"))?.options ?? null
  const collator = new Intl.Collator(input.locale, { numeric: true, sensitivity: "base" })
  // An own list in the order of its options, everything else alphabetically, «not set» last.
  const rank = (key: string): number => {
    if (key === "") return Number.MAX_SAFE_INTEGER
    const at = options ? options.indexOf(key) : 0
    return at < 0 ? Number.MAX_SAFE_INTEGER - 1 : at
  }
  keys.sort((a, b) => rank(a) - rank(b) || collator.compare(labels.get(a) ?? a, labels.get(b) ?? b))
  return { capped, groups: keys.map((key) => ({ key, label: labels.get(key) ?? null, count: counts.get(key)!, sums: null })) }
}
