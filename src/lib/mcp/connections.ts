import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { MCP_SCOPE, MCP_WRITE_SCOPE, CODE_LIFETIME_MS, CONNECTION_LIFETIME_MS, IDLE_LIFETIME_MS, REFRESH_REPEAT_MS, ACCESS_LIFETIME_MS } from "./config"
import type { McpApp } from "./clients"
import { isWriteTool } from "./write-tools"
import { readMcpPerson, type McpPerson, type McpRefusal } from "./person"
import { accessTokenFor, codeFor, openAccessToken, openCode, openRefreshToken, refreshTokenFor, verifierMatches } from "./tokens"

type Row = {
  id: string; organizationId: string; userId: string; app: string; clientRef: string; redirectUri: string; codeChallenge: string
  codeExpiresAt: Date; codeUsedAt: Date | null; sessionFingerprint: string; identityClaims: unknown
  refreshGeneration: number; refreshedAt: Date | null; expiresAt: Date; revokedAt: Date | null; canWrite: boolean
}

/** A signature names the row, and the row names its company: until it is read there is no tenant to be in. */
const rowOf = (id: string): Promise<Row | null> => runWithRlsBypass(() => prisma.mcpConnection.findUnique({ where: { id } }))

const connected = (row: Row, now: Date) => row.revokedAt === null && row.codeUsedAt !== null && row.expiresAt > now
  && (row.refreshedAt ?? row.codeUsedAt).getTime() + IDLE_LIFETIME_MS > now.getTime()

const connectedWhere = (now: Date) => ({
  revokedAt: null, expiresAt: { gt: now },
  OR: [
    { refreshedAt: { gt: new Date(now.getTime() - IDLE_LIFETIME_MS) } },
    { refreshedAt: null, codeUsedAt: { gt: new Date(now.getTime() - IDLE_LIFETIME_MS) } },
  ],
})

/** The person pressed «Allow». Nothing is readable yet: the program must bring the code back within five minutes. */
export async function approveConnection(
  person: McpPerson, client: { app: McpApp; redirectUri: string; ref: string }, codeChallenge: string, canWrite: boolean, now = new Date(),
): Promise<string> {
  return runWithTenant(person.orgId, async () => {
    // Consents nobody finished are of no use to anyone.
    await prisma.mcpConnection.deleteMany({
      where: { organizationId: person.orgId, codeUsedAt: null, codeExpiresAt: { lt: new Date(now.getTime() - 3_600_000) } },
    })
    const row = await prisma.mcpConnection.create({
      data: {
        organizationId: person.orgId, userId: person.userId, app: client.app, clientRef: client.ref, redirectUri: client.redirectUri, codeChallenge,
        codeExpiresAt: new Date(now.getTime() + CODE_LIFETIME_MS), expiresAt: new Date(now.getTime() + CONNECTION_LIFETIME_MS),
        sessionFingerprint: person.fingerprint, identityClaims: person.identityClaims ?? Prisma.DbNull, createdAt: now,
        canWrite: canWrite && person.writesOn,
      },
      select: { id: true },
    })
    await logAudit(person.orgId, "mcp_connect", "mcp_connection", row.id, client.app, { userId: person.userId, newValue: { canWrite: canWrite && person.writesOn } })
    return codeFor(row.id)
  })
}

export type TokenPair = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string }

const pair = ({ id, canWrite }: Row, generation: number, now: Date): TokenPair => ({
  access_token: accessTokenFor(id, now), token_type: "Bearer", expires_in: ACCESS_LIFETIME_MS / 1000, refresh_token: refreshTokenFor(id, generation), scope: canWrite ? `${MCP_SCOPE} ${MCP_WRITE_SCOPE}` : MCP_SCOPE,
})

const personOf = (row: Row) => readMcpPerson(row.organizationId, row.userId, { fingerprint: row.sessionFingerprint, identityClaims: row.identityClaims })

export async function exchangeCode(
  input: { code: unknown; clientRef: string; redirectUri: unknown; verifier: unknown }, now = new Date(),
): Promise<TokenPair | null> {
  const id = openCode(input.code)
  const row = id ? await rowOf(id) : null
  if (!row || row.clientRef !== input.clientRef || row.redirectUri !== input.redirectUri || !verifierMatches(input.verifier, row.codeChallenge)) return null
  // A code presented twice was seen by somebody else (RFC 6749 §4.1.2): what it opened is closed.
  if (row.codeUsedAt) { await endConnection(row, null); return null }
  if (row.revokedAt || row.codeExpiresAt <= now || !(await personOf(row)).ok) return null
  const taken = await runWithTenant(row.organizationId, () => prisma.mcpConnection.updateMany({
    where: { id: row.id, organizationId: row.organizationId, codeUsedAt: null, revokedAt: null }, data: { codeUsedAt: now },
  }))
  return taken.count === 1 ? pair(row, 0, now) : null
}

/**
 * Each refresh token works once. The previous one is answered with the same successor for a minute — a client that lost
 * the answer asks again — and after that its return means two holders of one token: the connection ends.
 */
export async function refreshConnection(input: { token: unknown; clientRef: string }, now = new Date()): Promise<TokenPair | "later" | null> {
  const token = openRefreshToken(input.token)
  const row = token ? await rowOf(token.connectionId) : null
  if (!token || !row || row.clientRef !== input.clientRef || !connected(row, now)) return null
  const person = await personOf(row)
  if (!person.ok) {
    // Switched off for now: the token stays good, or everyone would sign in again when it comes back.
    if (person.reason !== "gone") return "later"
    await endConnection(row, null)
    return null
  }
  if (token.generation === row.refreshGeneration) {
    const moved = await runWithTenant(row.organizationId, () => prisma.mcpConnection.updateMany({
      where: { id: row.id, organizationId: row.organizationId, refreshGeneration: token.generation, revokedAt: null },
      data: { refreshGeneration: token.generation + 1, refreshedAt: now },
    }))
    if (moved.count === 1) return pair(row, token.generation + 1, now)
    const fresh = await rowOf(row.id)
    return fresh && fresh.revokedAt === null && fresh.refreshGeneration === token.generation + 1 ? pair(row, fresh.refreshGeneration, now) : null
  }
  if (token.generation === row.refreshGeneration - 1 && row.refreshedAt && now.getTime() - row.refreshedAt.getTime() <= REFRESH_REPEAT_MS) {
    return pair(row, row.refreshGeneration, now)
  }
  await endConnection(row, null)
  return null
}

/** The program itself says goodbye (RFC 7009): either of its tokens will do, an expired one is already nothing. */
export async function endByToken(token: unknown, now = new Date()): Promise<void> {
  const id = openRefreshToken(token)?.connectionId ?? openAccessToken(token, now)
  const row = id ? await rowOf(id) : null
  if (row && !row.revokedAt) await endConnection(row, row.userId)
}

async function endConnection(row: { id: string; organizationId: string; app: string }, by: string | null): Promise<boolean> {
  return runWithTenant(row.organizationId, async () => {
    const ended = await prisma.mcpConnection.updateMany({
      where: { id: row.id, organizationId: row.organizationId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: by },
    })
    if (ended.count) await logAudit(row.organizationId, "mcp_disconnect", "mcp_connection", row.id, row.app, { userId: by ?? undefined })
    return ended.count === 1
  })
}

export async function endConnectionOf(organizationId: string, id: string, by: string): Promise<boolean> {
  const row: Row | null = await runWithTenant(organizationId, () => prisma.mcpConnection.findFirst({ where: { id, organizationId } }))
  return row ? endConnection(row, by) : false
}

export type Admission = { ok: true; connectionId: string; canWrite: boolean; person: McpPerson } | { ok: false; reason: McpRefusal }

/** Every request of a connected assistant passes here. */
export async function admitAccessToken(token: unknown, now = new Date()): Promise<Admission> {
  const id = openAccessToken(token, now)
  const row = id ? await rowOf(id) : null
  if (!row || !connected(row, now)) return { ok: false, reason: "gone" }
  const read = await personOf(row)
  if (read.ok) return { ok: true, connectionId: row.id, canWrite: row.canWrite && read.person.writesOn, person: read.person }
  if (read.reason === "gone") await endConnection(row, null)
  return read
}

/** What was read, for the company's audit log: the tool and the kind of record — never the words asked or answered. */
export async function noteCall(person: McpPerson, connectionId: string, tool: string, entity: string | null, ok: boolean): Promise<void> {
  await runWithTenant(person.orgId, async () => {
    await prisma.mcpConnection.updateMany({
      where: { id: connectionId, organizationId: person.orgId }, data: { lastUsedAt: new Date(), callCount: { increment: 1 } },
    })
    await logAudit(person.orgId, isWriteTool(tool) ? "mcp_write_asked" : "mcp_read", "mcp_connection", connectionId, tool, { userId: person.userId, newValue: { tool, ...(entity ? { entity } : {}), ok } })
  })
}

export type ConnectionView = { id: string; person: string; app: string; canWrite: boolean; connectedAt: string; lastUsedAt: string | null; calls: number; expiresAt: string }

export async function listConnections(organizationId: string, now = new Date()): Promise<ConnectionView[]> {
  const rows: Array<Row & { createdAt: Date; lastUsedAt: Date | null; callCount: number }> = await prisma.mcpConnection.findMany({
    where: { organizationId, ...connectedWhere(now) }, orderBy: { createdAt: "desc" }, take: 500,
  })
  const people: Array<{ id: string; name: string | null; email: string }> = await prisma.user.findMany({
    where: { organizationId, id: { in: [...new Set(rows.map((row) => row.userId))] } }, select: { id: true, name: true, email: true },
  })
  const names = new Map(people.map((one) => [one.id, one.name || one.email]))
  return rows.map((row) => ({
    id: row.id, person: names.get(row.userId) ?? "—", app: row.app, canWrite: row.canWrite, connectedAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null, calls: row.callCount, expiresAt: row.expiresAt.toISOString(),
  }))
}
