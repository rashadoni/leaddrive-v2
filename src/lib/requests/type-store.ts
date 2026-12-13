/**
 * The kinds of requests of an organization: the four ready ones, each replaced
 * by its row once somebody changed it, then the organization's own.
 */
import { prisma } from "@/lib/prisma"
import { isReadyKey, READY_KEYS, READY_TYPES, readFields, readSteps, type RequestType } from "@/lib/requests/types"

interface TypeRow { key: string; name: string | null; fields: unknown; steps: unknown; remindDaily: boolean; isActive: boolean }

const fromRow = (row: TypeRow): RequestType => ({
  key: row.key,
  name: row.name,
  fields: readFields(row.fields),
  steps: readSteps(row.steps) ?? [{ who: "manager" }],
  remindDaily: row.remindDaily,
  isActive: row.isActive,
})

export async function listRequestTypes(orgId: string): Promise<RequestType[]> {
  const rows = (await prisma.approvalType.findMany({
    where: { organizationId: orgId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { key: true, name: true, fields: true, steps: true, remindDaily: true, isActive: true },
  })) as TypeRow[]
  const byKey = new Map(rows.map((row) => [row.key, fromRow(row)]))
  return [...READY_KEYS.map((key) => byKey.get(key) ?? READY_TYPES[key]), ...rows.filter((row) => !isReadyKey(row.key)).map(fromRow)]
}

export async function loadRequestType(orgId: string, key: string): Promise<RequestType | null> {
  return (await listRequestTypes(orgId)).find((type) => type.key === key) ?? null
}
