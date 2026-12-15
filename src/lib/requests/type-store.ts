/**
 * The kinds of requests of an organization: the four ready ones, each replaced
 * by its row once somebody changed it, then the organization's own.
 */
import { prisma } from "@/lib/prisma"
import { effectiveAfter, isReadyKey, READY_KEYS, READY_TYPES, readFields, readSteps, type RequestType } from "@/lib/requests/types"

interface TypeRow { key: string; name: string | null; fields: unknown; steps: unknown; after: string | null; remindDaily: boolean; isActive: boolean }

const fromRow = (row: TypeRow): RequestType => ({
  key: row.key,
  name: row.name,
  fields: readFields(row.fields),
  steps: readSteps(row.steps) ?? [{ who: "manager" }],
  // null — the row was written before kinds had an outcome: as the ready kind came
  after: effectiveAfter(row.after ?? (isReadyKey(row.key) ? READY_TYPES[row.key].after : "none"), readFields(row.fields)),
  remindDaily: row.remindDaily,
  isActive: row.isActive,
})

export async function listRequestTypes(orgId: string): Promise<RequestType[]> {
  const rows = (await prisma.approvalType.findMany({
    where: { organizationId: orgId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { key: true, name: true, fields: true, steps: true, after: true, remindDaily: true, isActive: true },
  })) as TypeRow[]
  const byKey = new Map(rows.map((row) => [row.key, fromRow(row)]))
  return [...READY_KEYS.map((key) => byKey.get(key) ?? READY_TYPES[key]), ...rows.filter((row) => !isReadyKey(row.key)).map(fromRow)]
}

export async function loadRequestType(orgId: string, key: string): Promise<RequestType | null> {
  return (await listRequestTypes(orgId)).find((type) => type.key === key) ?? null
}
