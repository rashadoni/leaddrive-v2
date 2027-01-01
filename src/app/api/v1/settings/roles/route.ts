import { randomBytes } from "node:crypto"
import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth, withRlsSessionAuth } from "@/lib/with-rls"
import { isAdmin, type Role } from "@/lib/permissions"
import { DEFAULT_ROLES, rolesOfOrganization } from "@/lib/org-roles"
import {
  ACCESS_LEVELS, isEditableCell, MAX_OWN_ROLES, readOwnRoles, readRoleAccess, readRoleReach, ROLE_ICONS, ROLE_NAME_MAX,
  type AccessLevel, type OwnRole, type RoleAccessMap, type RoleReachMap,
} from "@/lib/role-access"
import { rememberRoleAccess } from "@/lib/role-access-server"
import { baseRoleOf, EDITABLE_ROLES, EMPTY_BASE, isOwnRole } from "@/lib/role-ids"
import { HIDDEN_FACTS, hiddenFactsOf, rowsOfFact, type HiddenFact } from "@/lib/role-hidden-facts"
import { enforcedAccessLevel } from "@/lib/user-access-summary"
import { appRoleName } from "@/lib/role-names"

/**
 * «Rollar»: the organization's roles — the ready ones and its own — and everything one of them is made of: a level in
 * each section (`settings.roleAccess`, what `checkPermission` reads), whose records it sees (`settings.roleReach`, what
 * sharing-rules.ts reads) and what is hidden from it inside an open section (`field_permissions`).
 *
 * Whoever reads the settings gets the list (a person's card and the board teams name roles by it); the rest is the
 * administrator's. A change sends only what changed and is written under the lock of the organization's row, so two
 * administrators on two cells do not undo each other.
 */
type Settings = Record<string, unknown>

const forbidden = () => NextResponse.json({ error: "Admin role required" }, { status: 403 })
const refuse = (code: string, status: number, more: object = {}) => NextResponse.json({ error: code, code, ...more }, { status })

const roleIsHere = (role: string, settings: unknown) =>
  (EDITABLE_ROLES as readonly string[]).includes(role) || readOwnRoles(settings).some((own) => own.id === role)

async function board(orgId: string, settings: unknown) {
  const [people, hiddenRows, rules] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: orgId, anonymizedAt: null, platformSupport: false, role: { not: "reviewer" } },
      select: { id: true, name: true, email: true, role: true, isActive: true }, orderBy: { name: "asc" },
    }),
    prisma.fieldPermission.findMany({
      where: { organizationId: orgId, access: "hidden" }, select: { roleId: true, entityType: true, fieldName: true },
    }),
    prisma.sharingRule.count({ where: { organizationId: orgId, isActive: true } }),
  ])
  return {
    people, hidden: hiddenFactsOf(hiddenRows), sharingRules: rules,
    roleAccess: readRoleAccess(settings), roleReach: readRoleReach(settings),
  }
}

export const GET = withRlsAuth("settings", "read", async (_req, { orgId, role }) => {
  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const settings = organization?.settings ?? null
  const roles = rolesOfOrganization(settings).map((one) => ({ ...one, assignable: true }))
  return NextResponse.json({
    success: true, data: { roles, ...(isAdmin(role as Role) ? await board(orgId, settings) : {}) },
  })
})

/** Read the organization's settings under its lock, change them, and let every check of this process follow at once. */
async function changeSettings<T>(
  orgId: string,
  change: (tx: Prisma.TransactionClient, settings: Settings) => Promise<{ patch: Settings; result: T } | NextResponse>,
): Promise<{ result: T; settings: Settings } | NextResponse> {
  const done = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const [row] = await tx.$queryRaw<Array<{ settings: unknown }>>`SELECT settings FROM organizations WHERE id = ${orgId} FOR UPDATE`
    if (!row) return refuse("ORGANIZATION_NOT_FOUND", 404)
    const settings = (row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? row.settings : {}) as Settings
    const answer = await change(tx, settings)
    if (answer instanceof NextResponse) return answer
    await tx.$executeRaw`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || ${JSON.stringify(answer.patch)}::jsonb WHERE id = ${orgId}`
    return { result: answer.result, settings: { ...settings, ...answer.patch } }
  })
  if (!(done instanceof NextResponse)) rememberRoleAccess(orgId, done.settings)
  return done
}

const log = (tx: Prisma.TransactionClient, auth: { orgId: string; userId: string }, entityName: string, oldValue: object, newValue: object) =>
  tx.auditLog.create({
    data: {
      organizationId: auth.orgId, userId: auth.userId, action: "update", entityType: "organization", entityId: auth.orgId, entityName,
      oldValue: oldValue as Prisma.InputJsonValue, newValue: newValue as Prisma.InputJsonValue,
    },
  })

const levelSchema = z.enum(ACCESS_LEVELS as [AccessLevel, ...AccessLevel[]])
const nameSchema = z.string().trim().min(1).max(ROLE_NAME_MAX)
const foldName = (name: string) => name.trim().toLocaleLowerCase("az").normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i")

/** The name is free: not another own role's, and not a ready role's in any of the three languages. */
function nameIsTaken(name: string, own: readonly OwnRole[], except?: string): boolean {
  const wanted = foldName(name)
  return own.some((role) => role.id !== except && foldName(role.name) === wanted)
    || DEFAULT_ROLES.some((role) => appRoleName(role.id).some((ready) => foldName(ready) === wanted))
}

/** Only what differs from the role's own beginning is kept. */
function withLevels(map: RoleAccessMap, role: string, levels: Record<string, AccessLevel>): RoleAccessMap {
  const row = { ...map[role] }
  for (const [scope, level] of Object.entries(levels)) {
    if (level === enforcedAccessLevel(baseRoleOf(role), scope, {})) delete row[scope]
    else row[scope] = level
  }
  return { ...map, [role]: row }
}

const createSchema = z.object({
  name: nameSchema,
  icon: z.enum(ROLE_ICONS),
  /** A ready role or one of the company's own to begin with; nothing — an empty one. */
  like: z.string().max(50).nullable(),
  levels: z.record(z.string(), levelSchema).default({}),
  reach: z.enum(["own", "team", "all"]).default("own"),
}).strict()

export const POST = withRlsSessionAuth(async (req, auth) => {
  if (!isAdmin(auth.role as Role)) return forbidden()
  const parsed = createSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: parsed.error.issues[0]?.path[0] ?? null })
  const { name, icon, like, levels, reach } = parsed.data

  const done = await changeSettings(auth.orgId, async (tx, settings) => {
    const own = readOwnRoles(settings)
    if (own.length >= MAX_OWN_ROLES) return refuse("TOO_MANY_ROLES", 409)
    if (nameIsTaken(name, own)) return refuse("NAME_TAKEN", 409)
    if (like && !roleIsHere(like, settings)) return refuse("ROLE_NOT_FOUND", 404)
    const id = `${like ? baseRoleOf(like) : EMPTY_BASE}~${randomBytes(4).toString("hex")}`
    const rejected = Object.keys(levels).filter((scope) => !isEditableCell(id, scope))
    if (rejected.length > 0) return refuse("CELL_LOCKED", 400, { rejected })

    const access = readRoleAccess(settings)
    const roleAccess = withLevels({ ...access, [id]: { ...(like ? access[like] : {}) } }, id, levels)
    const role: OwnRole = { id, name, icon }
    // What is hidden from the role it is made like stays hidden from this one.
    if (like) {
      const hidden = await tx.fieldPermission.findMany({
        where: { organizationId: auth.orgId, roleId: like }, select: { entityType: true, fieldName: true, access: true },
      })
      if (hidden.length > 0) await tx.fieldPermission.createMany({ data: hidden.map((row: object) => ({ ...row, organizationId: auth.orgId, roleId: id })) as Prisma.FieldPermissionCreateManyInput[] })
    }
    await log(tx, auth, `role created: ${name}`, {}, { role, like, levels: roleAccess[id], reach })
    return {
      patch: { ownRoles: [...own, role], roleAccess, roleReach: { ...readRoleReach(settings), ...(reach === "own" ? {} : { [id]: reach }) } },
      result: id,
    }
  })
  if (done instanceof NextResponse) return done
  return NextResponse.json({ success: true, data: { id: done.result } }, { status: 201 })
})

const changeSchema = z.object({
  access: z.record(z.string(), z.record(z.string(), levelSchema)).default({}),
  reach: z.record(z.string(), z.enum(["own", "team", "all"])).default({}),
  hidden: z.record(z.string(), z.partialRecord(z.enum(HIDDEN_FACTS as unknown as [HiddenFact, ...HiddenFact[]]), z.boolean())).default({}),
  own: z.record(z.string(), z.object({ name: nameSchema, icon: z.enum(ROLE_ICONS) }).strict()).default({}),
}).strict()

export const PUT = withRlsSessionAuth(async (req, auth) => {
  if (!isAdmin(auth.role as Role)) return forbidden()
  const parsed = changeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const change = parsed.data

  const done = await changeSettings(auth.orgId, async (tx, settings) => {
    const named = [change.access, change.reach, change.hidden, change.own].flatMap((part) => Object.keys(part))
    // A role nobody may change (the administrator's) or that a colleague has just deleted: refused, never half-saved.
    const unknown = named.filter((role) => !roleIsHere(role, settings))
    if (unknown.length > 0) return refuse("ROLE_NOT_FOUND", 409, { rejected: unknown })
    const locked = Object.entries(change.access).flatMap(([role, levels]) =>
      Object.keys(levels).filter((scope) => !isEditableCell(role, scope)).map((scope) => `${role}.${scope}`))
    if (locked.length > 0) return refuse("CELL_LOCKED", 400, { rejected: locked })
    if ("manager" in change.reach) return refuse("CELL_LOCKED", 400, { rejected: ["manager"] })

    let ownRoles = readOwnRoles(settings)
    for (const [id, look] of Object.entries(change.own)) {
      if (!isOwnRole(id)) return refuse("CELL_LOCKED", 400, { rejected: [id] })
      if (nameIsTaken(look.name, ownRoles, id)) return refuse("NAME_TAKEN", 409, { role: id })
      ownRoles = ownRoles.map((role) => (role.id === id ? { ...role, ...look } : role))
    }
    const before = { roleAccess: readRoleAccess(settings), roleReach: readRoleReach(settings) }
    let roleAccess = before.roleAccess
    for (const [role, levels] of Object.entries(change.access)) roleAccess = withLevels(roleAccess, role, levels)
    const roleReach: RoleReachMap = { ...before.roleReach }
    for (const [role, reach] of Object.entries(change.reach)) {
      if (reach === "own") delete roleReach[role]
      else roleReach[role] = reach
    }
    for (const [roleId, facts] of Object.entries(change.hidden)) {
      for (const [fact, hide] of Object.entries(facts) as Array<[HiddenFact, boolean]>) {
        for (const at of rowsOfFact(fact)) {
          if (!hide) {
            await tx.fieldPermission.deleteMany({ where: { organizationId: auth.orgId, roleId, ...at, access: "hidden" } })
            continue
          }
          await tx.fieldPermission.upsert({
            where: { organizationId_roleId_entityType_fieldName: { organizationId: auth.orgId, roleId, ...at } },
            update: { access: "hidden" }, create: { organizationId: auth.orgId, roleId, ...at, access: "hidden" },
          })
        }
      }
    }
    await log(tx, auth, "role access", before, change)
    return { patch: { ownRoles, roleAccess, roleReach }, result: null }
  })
  if (done instanceof NextResponse) return done
  return NextResponse.json({ success: true, data: { roles: rolesOfOrganization(done.settings), ...(await board(auth.orgId, done.settings)) } })
})

/** An own role goes only when nobody works under it: a person left with it would open nothing. */
export const DELETE = withRlsSessionAuth(async (req, auth) => {
  if (!isAdmin(auth.role as Role)) return forbidden()
  const id = new URL(req.url).searchParams.get("id") ?? ""
  const done = await changeSettings(auth.orgId, async (tx, settings) => {
    const role = readOwnRoles(settings).find((one) => one.id === id)
    if (!role) return refuse("ROLE_NOT_FOUND", 404)
    const people = await tx.user.count({ where: { organizationId: auth.orgId, role: id, anonymizedAt: null } })
    if (people > 0) return refuse("ROLE_IN_USE", 409, { people })
    await tx.fieldPermission.deleteMany({ where: { organizationId: auth.orgId, roleId: id } })
    const roleAccess = readRoleAccess(settings), roleReach = readRoleReach(settings)
    await log(tx, auth, `role deleted: ${role.name}`, { role, levels: roleAccess[id] }, {})
    delete roleAccess[id]
    delete roleReach[id]
    return { patch: { ownRoles: readOwnRoles(settings).filter((one) => one.id !== id), roleAccess, roleReach }, result: null }
  })
  return done instanceof NextResponse ? done : NextResponse.json({ success: true })
})
