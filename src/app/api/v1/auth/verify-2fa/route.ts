import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { auth } from "@/lib/auth"
import { verifySync } from "otplib"
import { runWithRlsBypass } from "@/lib/rls-context"
import { createTwoFactorNonce } from "@/lib/two-factor-nonce"
import { TOO_MANY_CODES, trySecondFactor } from "@/lib/sign-in-journal"

/** Enrollment stores the list as a JSON string, using a code rewrites it as an array: both are read. */
function storedBackupCodes(value: unknown): string[] {
  try {
    const codes = typeof value === "string" ? JSON.parse(value) : value
    return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === "string") : []
  } catch {
    return []
  }
}

export async function POST(req: NextRequest) {
  return runWithRlsBypass(async () => {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const userId = (session.user as any).id
  const body = await req.json()
  const { code } = body

  if (!code || typeof code !== "string") {
    return NextResponse.json({ error: "Code required" }, { status: 400 })
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, organizationId: true, totpSecret: true, totpEnabled: true },
  })

  if (!user || !user.totpEnabled || !user.totpSecret) {
    return NextResponse.json({ error: "2FA not enabled" }, { status: 400 })
  }

  const cleanCode = code.replace(/[\s-]/g, "")

  const secret = user.totpSecret
  const outcome = await trySecondFactor(user, req, async (tx) => {
    if (cleanCode.length === 6 && verifySync({ token: cleanCode, secret }).valid) return true
    if (cleanCode.length !== 8) return false

    // Backup code (8 hex chars): read under the account's lock, so one code opens one session.
    const row = await tx.user.findUnique({ where: { id: userId }, select: { backupCodes: true } })
    const backupCodes = storedBackupCodes(row?.backupCodes)
    const used = backupCodes.findIndex((bc) => bc.replace(/-/g, "").toLowerCase() === cleanCode.toLowerCase())
    if (used === -1) return false
    await tx.user.update({ where: { id: userId }, data: { backupCodes: backupCodes.filter((_, index) => index !== used) } })
    return true
  })
  if (outcome === "locked") return NextResponse.json(TOO_MANY_CODES, { status: 429 })
  if (outcome === "wrong") return NextResponse.json({ error: "Invalid code" }, { status: 400 })

  // SECURITY: Generate a server-side nonce to prove 2FA was verified.
  // The frontend must pass this nonce when calling session.update() —
  // the JWT callback will verify it against the DB before clearing needs2fa.
  const twoFactorNonce = createTwoFactorNonce()
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorNonce },
  })

  return NextResponse.json({
    success: true,
    data: { verified: true, twoFactorNonce },
  })
  })
}
