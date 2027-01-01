import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"

/** What did not let somebody in, kept in the company's audit journal: whose account, from which address. */
export const LOGIN_FAILED = "login_failed"
export const TWO_FACTOR_FAILED = "two_factor_failed"

type Asked = { headers: Pick<Headers, "get"> } | undefined

const from = (req: Asked) => ({
  ipAddress: req ? clientIp(req) : undefined,
  userAgent: req?.headers.get("user-agent")?.slice(0, 300) || undefined,
})

/** A wrong password for an account that exists. Nobody is named as the actor: who typed it is not known. */
export async function recordWrongPassword(accounts: Array<{ id: string; email: string; organizationId: string }>, req: Asked): Promise<void> {
  await Promise.all(accounts.map((account) =>
    logAudit(account.organizationId, LOGIN_FAILED, "user", account.id, account.email, { ...from(req), newValue: { reason: "wrong_password" } })))
}

/** Guessing at addresses nobody has here. The names are the stranger's own choice, so a company's journal takes only ten a minute. */
const UNKNOWN_PER_COMPANY = { maxRequests: 10, windowMs: 60_000 }

export async function recordUnknownAccount(organizationId: string, email: string, req: Asked): Promise<void> {
  if (!checkRateLimit(`login-journal-unknown:${organizationId}`, UNKNOWN_PER_COMPANY)) return
  await logAudit(organizationId, LOGIN_FAILED, "user", "", email.slice(0, 254), { ...from(req), newValue: { reason: "unknown_account" } })
}

export const SECOND_FACTOR_TRIES = 5
export const SECOND_FACTOR_WINDOW_MS = 15 * 60_000

/** What the second-code screens recognise; the words are theirs. */
export const TOO_MANY_CODES = { error: "Too many wrong codes. Try again in 15 minutes.", code: "TOO_MANY_CODES" } as const

/**
 * Checks a second code, at most five wrong ones per account in 15 minutes. The limit by address alone let whoever knew
 * the password guess from many addresses. Wrong codes are counted from the journal rows themselves, so a release does
 * not reset them, and under a lock of the account, so a burst of requests does not slip past the count.
 *
 * `verify` returns whether the code is right; what it writes through `tx` stays only together with the outcome. Call
 * inside an RLS scope. Every route that answers «is this second code right?» asks through here.
 */
export async function trySecondFactor(
  user: { id: string; organizationId: string; email: string },
  req: Asked,
  verify: (tx: Prisma.TransactionClient) => Promise<boolean> | boolean,
): Promise<"ok" | "wrong" | "locked"> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`second-factor:${user.id}`}, 0))`
    const wrong = await tx.auditLog.count({
      where: {
        organizationId: user.organizationId, entityType: "user", entityId: user.id, action: TWO_FACTOR_FAILED,
        createdAt: { gt: new Date(Date.now() - SECOND_FACTOR_WINDOW_MS) },
      },
    })
    if (wrong >= SECOND_FACTOR_TRIES) return "locked"
    if (await verify(tx)) return "ok"
    // Written in the same transaction: a journal that cannot be written must not become a free guess.
    await logAudit(user.organizationId, TWO_FACTOR_FAILED, "user", user.id, user.email, { ...from(req), userId: user.id }, tx)
    return "wrong"
  })
}
