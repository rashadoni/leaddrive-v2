import { Prisma } from "@prisma/client"

/**
 * The newest fixes of each employee: so many, and no more, are read from the database.
 *
 * `locations: { take: 5 }` inside a findMany of a whole roster is not that: Prisma sends the relation's query without a
 * limit and drops the rest itself. The live map read 99 341 rows, 23 MB, for the 57 it draws from — on every refresh
 * (measured on prod 2026-12-31: 1.4 s an answer). Here the database stops at the last one, by (agentId, recordedAt).
 */
export interface NewestFix {
  agentId: string
  latitude: number
  longitude: number
  accuracy: number | null
  speed: number | null
  heading: number | null
  battery: number | null
  isMoving: boolean
  recordedAt: Date
}

type Reader = { $queryRaw: (query: Prisma.Sql) => Promise<unknown> }

/** `maxAccuracyMeters` — only what liveMapAdmissibleLocationWhere lets a marker be drawn from; absent, every fix. */
export async function readNewestFixes(
  db: Reader,
  { organizationId, agentIds, take, maxAccuracyMeters }: { organizationId: string; agentIds: readonly string[]; take: number; maxAccuracyMeters?: number },
): Promise<Map<string, NewestFix[]>> {
  const byAgent = new Map<string, NewestFix[]>()
  if (agentIds.length === 0) return byAgent
  const admissible = maxAccuracyMeters === undefined ? Prisma.empty : Prisma.sql`
           AND l."latitude" BETWEEN -90 AND 90 AND l."longitude" BETWEEN -180 AND 180
           AND (l."accuracy" IS NULL OR l."accuracy" BETWEEN 0 AND ${maxAccuracyMeters})`
  const rows = await db.$queryRaw(Prisma.sql`
    SELECT fix.* FROM unnest(${[...agentIds]}::text[]) AS asked(id)
     CROSS JOIN LATERAL (
        SELECT l."agentId", l."latitude", l."longitude", l."accuracy", l."speed", l."heading", l."battery", l."isMoving", l."recordedAt"
          FROM "mtm_agent_locations" l
         WHERE l."agentId" = asked.id AND l."organizationId" = ${organizationId}${admissible}
         ORDER BY l."recordedAt" DESC LIMIT ${take}) fix`) as NewestFix[]
  for (const row of rows) {
    const known = byAgent.get(row.agentId)
    if (known) known.push(row)
    else byAgent.set(row.agentId, [row])
  }
  for (const fixes of byAgent.values()) fixes.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime())
  return byAgent
}
