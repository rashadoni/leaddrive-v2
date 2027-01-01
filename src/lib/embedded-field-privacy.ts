import { NextResponse } from "next/server"
import type { AuthResult } from "./api-auth"
import { columnsOfField } from "./field-filter"
import { isAdmin } from "./permissions"
import { prisma } from "./prisma"
import { runWithTenant } from "./rls-context"

/**
 * «Права на поля» for a record carried inside another one. A field hidden on contacts was removed from the contact's own
 * list and card, but a ticket, a contract, an invoice or a complaint still carried the same contact with the phone in
 * it. Every wrapped route answers through here (with-rls.ts), so a new route cannot forget it.
 *
 * Two shapes are recognised: a record under its own name (`contact`, `contacts`…) and a flat copy of one of its fields
 * (`contactPhone`, a ticket's `requesterPhone`). The record a route is about is filtered by the route itself. Files (Excel, PDF) are not JSON and not covered.
 */
const ENTITY_OF_KEY: Record<string, string> = {
  contact: "contact", contacts: "contact",
  company: "company", companies: "company", supplier: "company", suppliers: "company",
  deal: "deal", deals: "deal",
  lead: "lead", leads: "lead",
  ticket: "ticket", tickets: "ticket",
  task: "task", tasks: "task",
}

/** What a flat copy of a record's field is prefixed with. */
const COPY_PREFIXES: Record<string, readonly string[]> = {
  contact: ["contact", "requester"], company: ["company"], deal: ["deal"], lead: ["lead"],
}

type Hidden = ReadonlyMap<string, ReadonlySet<string>>
const cache = new Map<string, { hidden: Hidden; expiresAt: number }>()
const CACHE_TTL_MS = 60_000

async function hiddenFields(orgId: string, role: string): Promise<Hidden> {
  const key = `${orgId}:${role}`
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.hidden
  const rows = await runWithTenant(orgId, () => prisma.fieldPermission.findMany({
    where: { organizationId: orgId, roleId: role, access: "hidden" },
    select: { entityType: true, fieldName: true },
  })) as Array<{ entityType: string; fieldName: string }>
  const hidden = new Map<string, Set<string>>()
  for (const row of rows) {
    const fields = hidden.get(row.entityType) ?? new Set<string>()
    for (const column of columnsOfField(row.fieldName)) fields.add(column)
    hidden.set(row.entityType, fields)
  }
  cache.set(key, { hidden, expiresAt: Date.now() + CACHE_TTL_MS })
  return hidden
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)

/** Pure: the payload without the hidden fields of the records it carries. The same object when nothing was removed. */
export function stripEmbeddedFields(payload: unknown, hidden: Hidden): unknown {
  const copies = new Set<string>()
  for (const [entity, fields] of hidden) for (const prefix of COPY_PREFIXES[entity] ?? []) {
    for (const field of fields) copies.add(prefix + field[0].toUpperCase() + field.slice(1))
  }
  function visit(value: unknown, fields?: ReadonlySet<string>): unknown {
    if (Array.isArray(value)) {
      let changed = false
      const next = value.map((item) => {
        // A list under `deals` or `tasks` can also be counts per stage; a record has its id.
        const visited = visit(item, isRecord(item) && "id" in item ? fields : undefined)
        if (visited !== item) changed = true
        return visited
      })
      return changed ? next : value
    }
    if (!isRecord(value)) return value
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (fields?.has(key) || copies.has(key)) { changed = true; continue }
      const entity = Object.hasOwn(ENTITY_OF_KEY, key) ? ENTITY_OF_KEY[key] : undefined
      const visited = visit(item, entity ? hidden.get(entity) : undefined)
      if (visited !== item) changed = true
      next[key] = visited
    }
    return changed ? next : value
  }
  return visit(payload)
}

export async function withEmbeddedFieldPrivacy(
  orgId: string, auth: AuthResult | null, handler: () => Promise<Response> | Response,
): Promise<Response> {
  const response = await handler()
  if (!auth || auth.principalType === "api_key" || isAdmin(auth.role)) return response
  if (!response.headers.get("content-type")?.includes("application/json")) return response
  let hidden: Hidden
  try {
    hidden = await hiddenFields(orgId, auth.role)
  } catch {
    // The same choice as getFieldPermissions on a read: an unreadable table restricts nothing, and is not remembered.
    return response
  }
  if (hidden.size === 0) return response
  const payload = await response.clone().json().catch(() => undefined)
  if (payload === undefined) return response
  const stripped = stripEmbeddedFields(payload, hidden)
  if (stripped === payload) return response
  const headers = new Headers(response.headers)
  headers.delete("content-length")
  headers.delete("etag")
  return NextResponse.json(stripped, { status: response.status, headers })
}
