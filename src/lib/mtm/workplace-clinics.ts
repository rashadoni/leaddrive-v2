import { Prisma } from "@prisma/client"

/**
 * The clinics a doctor's new workplace is chosen from in «İş yerini dəyiş»
 * (owner, 2026-12-09: «чинить, чтобы агент находил любую клинику компании»).
 *
 * The list was the organizations search with the agent's own scope: only the
 * clinics assigned to him personally. Zeytun assigns doctors, not clinics, so
 * an agent standing in the polyclinic the doctor moved to found nothing, and
 * the request created a second card of a clinic the base already had. A
 * workplace is chosen from every clinic of the company — any place that is
 * not itself a doctor — and the manager approves the move as before.
 *
 * Typed as people type on a phone: «Xest» finds «Xəstəxana», «1 sayli»
 * finds «1 saylı» — the Azerbaijani letters and the dotted/dotless i read as
 * the plain Latin ones, on both sides.
 */

const FOLD_FROM = "İIıƏəÖöÜüŞşÇçĞğ"
const FOLD_TO = "iiieeoouussccgg"

/** The same folding as the SQL below, for the words typed. */
export function foldWorkplaceSearch(value: string): string {
  let out = ""
  for (const char of value) {
    const at = FOLD_FROM.indexOf(char)
    out += at >= 0 ? FOLD_TO[at] : char
  }
  return out.toLowerCase().replace(/\s+/g, " ").trim()
}

/** A clinic a doctor may be moved to: any active place of the company that is not a doctor. */
export function workplaceClinicWhere(organizationId: string, customerId: string): Prisma.MtmCustomerWhereInput {
  return { id: customerId, organizationId, deletedAt: null, status: "ACTIVE", objectType: { not: "DOCTOR" } }
}

export interface WorkplaceClinicRow {
  id: string
  name: string
  objectType: string
  address: string | null
  city: string | null
  district: string | null
  cityDistrict: string | null
  latitude: number | null
  longitude: number | null
}

type RawReader = { $queryRaw: <T>(query: Prisma.Sql) => Promise<T> }

const folded = (column: Prisma.Sql) => Prisma.sql`lower(translate(coalesce(${column}, ''), ${FOLD_FROM}, ${FOLD_TO}))`

/**
 * Every word typed must be in the name, the address, the city or the district
 * (in any of them). Names that begin with the first word come first.
 */
export async function searchWorkplaceClinics(
  db: RawReader,
  input: { organizationId: string; search: string; limit: number },
): Promise<WorkplaceClinicRow[]> {
  const words = foldWorkplaceSearch(input.search).split(" ").filter(Boolean).slice(0, 6)
  if (words.length === 0) return []
  const haystack = Prisma.sql`(${folded(Prisma.sql`"name"`)} || ' ' || ${folded(Prisma.sql`"address"`)} || ' ' || ${folded(Prisma.sql`"city"`)} || ' ' || ${folded(Prisma.sql`"district"`)} || ' ' || ${folded(Prisma.sql`"cityDistrict"`)})`
  const like = (word: string) => `%${word.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
  const matches = Prisma.join(words.map((word) => Prisma.sql`${haystack} LIKE ${like(word)}`), " AND ")
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit)))
  return db.$queryRaw<WorkplaceClinicRow[]>(Prisma.sql`
    SELECT "id", "name", "objectType"::text AS "objectType", "address", "city", "district", "cityDistrict", "latitude", "longitude"
    FROM "mtm_customers"
    WHERE "organizationId" = ${input.organizationId}
      AND "deletedAt" IS NULL
      AND "status" = 'ACTIVE'
      AND "objectType" <> 'DOCTOR'
      AND ${matches}
    ORDER BY (${folded(Prisma.sql`"name"`)} LIKE ${`${words[0].replace(/[\\%_]/g, (match) => `\\${match}`)}%`}) DESC, "name" ASC
    LIMIT ${limit}
  `)
}

/**
 * The phone's workplace picker: a mobile token (an agent, or a manager in
 * Route Field) asking with a search of two letters or more and no other
 * parameter than `limit` — the app reads this list for nothing else. Every
 * other reading of it, the web pages included, keeps the reader's own scope.
 */
export function workplacePickRequest(
  principal: "web" | "mobile",
  params: URLSearchParams,
): { search: string; limit: number } | null {
  if (principal !== "mobile") return null
  if ([...params.keys()].some((key) => key !== "search" && key !== "limit")) return null
  const search = params.get("search")?.trim() ?? ""
  if (search.length < 2 || search.length > 100) return null
  const limit = Math.min(50, Math.max(1, Number.parseInt(params.get("limit") ?? "20", 10) || 20))
  return { search, limit }
}
