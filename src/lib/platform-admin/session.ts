/**
 * A session of the platform administration: opened by a finger, 30 minutes without work or 12 hours at
 * most, and gone the moment its device is removed. Read from the database on every request.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { hashToken, newToken } from "./secrets"
import type { PlatformRequestOrigin } from "./journal"

export const IDLE_MS = 30 * 60_000
export const LONGEST_MS = 12 * 60 * 60_000
/** A session opened by a paper code lives only until its device is added. */
export const RECOVERY_MS = 15 * 60_000
/** Changing who may sign in asks for the finger again when the last one is older than this. */
export const FRESH_MS = 10 * 60_000
const SEEN_EVERY_MS = 60_000

export interface PlatformSessionView {
  id: string
  userId: string
  /** Null: opened by a paper code — it may add a device and nothing else. */
  passkeyId: string | null
  verifiedAt: Date
  lastSeenAt: Date
  user: { id: string; name: string; email: string; organizationId: string }
}

export async function openPlatformSession(input: {
  userId: string
  passkeyId: string | null
  origin: PlatformRequestOrigin
  now?: Date
}): Promise<{ token: string; maxAgeSeconds: number }> {
  const now = input.now ?? new Date()
  const longest = input.passkeyId ? LONGEST_MS : RECOVERY_MS
  const token = newToken()
  await runWithRlsBypass(() => prisma.platformSession.create({
    data: {
      tokenHash: hashToken(token),
      userId: input.userId,
      passkeyId: input.passkeyId,
      ip: input.origin.ip,
      device: input.origin.device,
      createdAt: now,
      lastSeenAt: now,
      verifiedAt: now,
      expiresAt: new Date(now.getTime() + longest),
    },
  }))
  return { token, maxAgeSeconds: Math.floor(longest / 1000) }
}

/** The live session behind a cookie, or null. `seen: false` looks without counting as work. */
export async function readPlatformSession(
  token: string | null | undefined,
  options: { now?: Date; seen?: boolean } = {},
): Promise<PlatformSessionView | null> {
  if (!token || token.length > 128) return null
  const now = options.now ?? new Date()
  return runWithRlsBypass(async () => {
    const row = await prisma.platformSession.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        passkey: { select: { revokedAt: true } },
        admin: { select: { user: { select: { id: true, name: true, email: true, role: true, isActive: true, organizationId: true } } } },
      },
    })
    if (!row || row.endedAt || row.expiresAt <= now) return null
    if (now.getTime() - row.lastSeenAt.getTime() > IDLE_MS) return null
    if (row.passkeyId && (!row.passkey || row.passkey.revokedAt)) return null
    const user = row.admin.user
    if (user.role !== "superadmin" || !user.isActive) return null
    if (options.seen !== false && now.getTime() - row.lastSeenAt.getTime() > SEEN_EVERY_MS) {
      await prisma.platformSession.updateMany({ where: { id: row.id, endedAt: null }, data: { lastSeenAt: now } })
    }
    return {
      id: row.id,
      userId: row.userId,
      passkeyId: row.passkeyId,
      verifiedAt: row.verifiedAt,
      lastSeenAt: row.lastSeenAt,
      user: { id: user.id, name: user.name, email: user.email, organizationId: user.organizationId },
    }
  })
}

export const isFresh = (session: Pick<PlatformSessionView, "verifiedAt">, now = new Date()) =>
  now.getTime() - session.verifiedAt.getTime() <= FRESH_MS

export async function endPlatformSessions(where: { id?: string; userId?: string; passkeyId?: string }): Promise<number> {
  if (!where.id && !where.userId && !where.passkeyId) return 0
  const ended = await runWithRlsBypass(() => prisma.platformSession.updateMany({
    where: { ...where, endedAt: null },
    data: { endedAt: new Date() },
  }))
  return ended.count
}
