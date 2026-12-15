/**
 * The groups of the deals list (src/lib/deals/list-filters.ts): one row per value of the
 * grouping column — its deals counted, their sums by currency (never added across
 * currencies) — over every deal the list's filters match, not the page in the browser.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import { ownColumnField } from "@/lib/list-columns"
import { monthKey, ownGroupKeys } from "@/lib/deals/list-filters"

export interface DealListGroup {
  key: string
  /** Owner's and company's names; stage, month and own values the screen names itself. */
  label: string | null
  count: number
  /** By currency; null when the role may not see the amount. */
  sums: { currency: string; amount: number }[] | null
}

/** More deals than this are not read one by one to group them by a month or an own field. */
export const GROUP_ROWS_MAX = 20_000

const STANDARD_GROUP_FIELD: Record<string, "stage" | "assignedTo" | "companyId"> = {
  stage: "stage", owner: "assignedTo", company: "companyId",
}

export async function dealListGroups(
  orgId: string,
  where: Prisma.DealWhereInput,
  groupBy: string,
  ownFields: readonly OwnFieldDef[],
  showSums: boolean,
): Promise<{ groups: DealListGroup[]; capped: boolean }> {
  const acc = new Map<string, { count: number; sums: Map<string, number> }>()
  const add = (key: string, currency: string | null, count: number, amount: number) => {
    const group = acc.get(key) ?? { count: 0, sums: new Map<string, number>() }
    group.count += count
    const code = (currency || DEFAULT_CURRENCY).toUpperCase()
    group.sums.set(code, (group.sums.get(code) ?? 0) + amount)
    acc.set(key, group)
  }

  let capped = false
  const standard = STANDARD_GROUP_FIELD[groupBy]
  if (standard) {
    const rows = await prisma.deal.groupBy({
      by: [standard, "currency"],
      where,
      _count: { _all: true },
      _sum: { valueAmount: true },
    })
    for (const row of rows as Array<Record<string, unknown> & { currency: string | null; _count: { _all: number }; _sum: { valueAmount: unknown } }>) {
      add(String(row[standard] ?? ""), row.currency, row._count._all, decimalToNumber(row._sum.valueAmount as never))
    }
  } else {
    const own = ownColumnField(groupBy)
    const rows = await prisma.deal.findMany({
      where,
      select: { expectedClose: true, customFields: true, valueAmount: true, currency: true },
      take: GROUP_ROWS_MAX + 1,
    })
    capped = rows.length > GROUP_ROWS_MAX
    for (const row of rows.slice(0, GROUP_ROWS_MAX)) {
      // A deal of a «several values» field stands in the group of each value it holds, with its whole sum.
      const keys = own === null
        ? [monthKey(row.expectedClose)]
        : ownGroupKeys(((row.customFields ?? {}) as Record<string, unknown>)[own])
      for (const key of keys) add(key, row.currency, 1, decimalToNumber(row.valueAmount))
    }
  }

  const keys = [...acc.keys()]
  const labels = new Map<string, string>()
  if (groupBy === "owner") {
    const users = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: keys.filter(Boolean) } }, select: { id: true, name: true, email: true } })
    for (const user of users) labels.set(user.id, user.name || user.email)
  } else if (groupBy === "company") {
    const companies = await prisma.company.findMany({ where: { organizationId: orgId, id: { in: keys.filter(Boolean) } }, select: { id: true, name: true } })
    for (const company of companies) labels.set(company.id, company.name)
  }

  // Order: names alphabetically, months by time, an own list by its options; «not set» last.
  const ownDef = ownFields.find((field) => field.fieldName === ownColumnField(groupBy))
  const rank = (key: string): [number, string] => {
    if (key === "") return [2, ""]
    if (ownDef?.fieldType === "select" || ownDef?.fieldType === "multiselect") {
      const at = ownDef.options.indexOf(key)
      return [at < 0 ? 1 : 0, at < 0 ? key : String(at).padStart(4, "0")]
    }
    return [0, (labels.get(key) ?? key).toLocaleLowerCase()]
  }
  keys.sort((a, b) => {
    const [ra, sa] = rank(a)
    const [rb, sb] = rank(b)
    return ra - rb || sa.localeCompare(sb)
  })

  return {
    capped,
    groups: keys.map((key) => {
      const group = acc.get(key)!
      return {
        key,
        label: labels.get(key) ?? null,
        count: group.count,
        sums: showSums
          ? [...group.sums.entries()].filter(([, amount]) => amount !== 0).map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
          : null,
      }
    }),
  }
}
