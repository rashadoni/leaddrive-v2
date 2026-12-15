/**
 * Which devices may sign in, and how a new one gets in.
 *
 * A new device always needs the code from a letter first, and then one of two things: a finger on a
 * device that is already in, or a paper code. A paper code opens a session that can only add a device,
 * and adding it removes every earlier one — the paper is for the day they are all gone.
 * The very first device has nothing to stand on yet: it starts from the administrator's own password —
 * asked on the sign-in page itself, or already given in the old administration — plus the same letter.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { sendEmail } from "@/lib/email"
import { pickCandidateByPassword } from "@/lib/auth-credentials"
import { resolveTwoFactorMethod } from "@/lib/two-factor-policy"
import { hashMailCode, hashRecoveryCode, hashToken, newMailCode, newRecoveryCode, newToken, readRecoveryCode, RECOVERY_CODE_COUNT } from "./secrets"
import { PLATFORM_ADMIN_ORIGIN, PLATFORM_SETUP_PATH } from "./host"
import { openPlatformSession, type PlatformSessionView } from "./session"
import type { PlatformRequestOrigin } from "./journal"
import type { NewPasskey } from "./passkeys"

const STEP_MS = 15 * 60_000
const CODE_TRIES = 5
const LETTER_PAUSE_MS = 30_000
const LETTERS_PER_ADDRESS_HOUR = 5
const LETTERS_PER_HOUR = 20

const activeKeys = (userId: string) => ({ userId, revokedAt: null })

/** The one administrator the sign-in page stands for: the first whose account still runs the platform. */
async function administrator() {
  const admin = await prisma.platformAdmin.findFirst({
    where: { user: { role: "superadmin", isActive: true } },
    orderBy: { createdAt: "asc" },
    select: { user: { select: { id: true, name: true, email: true } } },
  })
  return admin?.user ?? null
}

/** Starts the first device, and only while none is in. The caller has checked the person. */
async function makeSetupToken(userId: string, origin: PlatformRequestOrigin): Promise<string | null> {
  return runWithRlsBypass(async () => {
    const user = await prisma.user.findFirst({ where: { id: userId, role: "superadmin", isActive: true }, select: { id: true } })
    if (!user) return null
    await prisma.platformAdmin.upsert({ where: { userId }, create: { userId }, update: {} })
    if (await prisma.platformPasskey.count({ where: activeKeys(userId) }) > 0) return null
    const token = newToken()
    await prisma.platformSignInStep.updateMany({ where: { userId, purpose: "setup", usedAt: null }, data: { usedAt: new Date() } })
    await prisma.platformSignInStep.create({
      data: { secretHash: hashToken(token), purpose: "setup", userId, ip: origin.ip, expiresAt: new Date(Date.now() + STEP_MS) },
    })
    return token
  })
}

/** From the old administration. After the «#»: the token never reaches a server log or a referrer. */
export async function makeSetupLink(userId: string, origin: PlatformRequestOrigin): Promise<string | null> {
  const token = await makeSetupToken(userId, origin)
  return token && `${PLATFORM_ADMIN_ORIGIN}${PLATFORM_SETUP_PATH}#${token}`
}

const WRONG_PASSWORDS_PER_HOUR = 20

/** Whether the sign-in page asks for the password: nobody has a device, nobody has closed the password. */
export async function firstSignInOpen(): Promise<boolean> {
  return runWithRlsBypass(async () =>
    await prisma.platformPasskey.count({ where: { revokedAt: null } }) === 0
    && await prisma.platformAdmin.count({ where: { passwordSignInOffAt: { not: null } } }) === 0)
}

export type FirstSignInResult = { ok: true; setupToken: string } | { ok: false; reason: "closed" | "wrong" | "too_many" | "second_factor" }

/**
 * The first device, from the sign-in page and from no company's CRM: the same e-mail may have accounts
 * in several, and the shared sign-in picks one by the password (owner, 2026-12-14). Here only the
 * administrator's own account is looked at. An account with a second factor goes the old way, which asks it.
 */
export async function startFirstDevice(email: string, password: string, origin: PlatformRequestOrigin): Promise<FirstSignInResult> {
  if (!await firstSignInOpen()) return { ok: false, reason: "closed" }
  const user = await runWithRlsBypass(async () => {
    const wrong = await prisma.platformEvent.count({
      where: { kind: "sign_in_refused", at: { gt: new Date(Date.now() - 3_600_000) }, detail: { path: ["reason"], equals: "password" } },
    })
    if (wrong >= WRONG_PASSWORDS_PER_HOUR) return "too_many" as const
    const found = await prisma.user.findMany({ where: { role: "superadmin", isActive: true, email: { equals: email, mode: "insensitive" } } })
    return pickCandidateByPassword<(typeof found)[number]>(found, password)
  })
  if (user === "too_many") return { ok: false, reason: "too_many" }
  if (!user) return { ok: false, reason: "wrong" }
  if (resolveTwoFactorMethod(user)) return { ok: false, reason: "second_factor" }
  const setupToken = await makeSetupToken(user.id, origin)
  return setupToken ? { ok: true, setupToken } : { ok: false, reason: "closed" }
}

async function liveStep(token: string | null | undefined) {
  if (!token) return null
  return prisma.platformSignInStep.findFirst({
    where: { secretHash: hashToken(token), purpose: { in: ["new_device", "setup"] }, usedAt: null, expiresAt: { gt: new Date() } },
    include: { user: { select: { id: true, name: true, email: true, role: true, isActive: true } } },
  })
}

export type LetterResult = { ok: true; stepToken: string; userId: string } | { ok: false; reason: "too_many" | "expired" | "not_ready" | "mail_failed" }

/** Sends the six digits to the administrator's own e-mail. The page never learns or asks the address. */
export async function sendDeviceCode(setupToken: string | null, origin: PlatformRequestOrigin): Promise<LetterResult> {
  return runWithRlsBypass(async (): Promise<LetterResult> => {
    const setup = setupToken ? await liveStep(setupToken) : null
    if (setupToken && setup?.purpose !== "setup") return { ok: false, reason: "expired" }
    const user = setup ? setup.user : await administrator()
    if (!user) return { ok: false, reason: "not_ready" }

    const hourAgo = new Date(Date.now() - 3_600_000)
    const recent = await prisma.platformSignInStep.findMany({ where: { mailSentAt: { gt: hourAgo } }, select: { ip: true, mailSentAt: true } })
    const here = recent.filter((step: { ip: string | null }) => step.ip === origin.ip)
    if (recent.length >= LETTERS_PER_HOUR || here.length >= LETTERS_PER_ADDRESS_HOUR
      || here.some((step: { mailSentAt: Date | null }) => Date.now() - step.mailSentAt!.getTime() < LETTER_PAUSE_MS)) {
      return { ok: false, reason: "too_many" }
    }

    const token = setupToken ?? newToken()
    const step = setup ?? await prisma.platformSignInStep.create({
      data: { secretHash: hashToken(token), purpose: "new_device", userId: user.id, ip: origin.ip, expiresAt: new Date(Date.now() + STEP_MS) },
    })
    const code = newMailCode()
    await prisma.platformSignInStep.update({
      where: { id: step.id },
      data: { mailCodeHash: hashMailCode(step.id, code), mailSentAt: new Date(), tries: 0, ip: origin.ip },
    })
    const sent = await sendEmail({
      to: user.email,
      subject: "Код для нового устройства — управление LeadDrive",
      html: `<p>Кто-то добавляет новое устройство в управление LeadDrive.</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>Код действует 15 минут. ${origin.device}${origin.ip ? `, ${origin.ip}` : ""}.</p><p>Если это не вы, никому не говорите код и ничего не нажимайте.</p>`,
      transactional: true,
      oneTimeLink: true,
    })
    if (!sent?.success) return { ok: false, reason: "mail_failed" }
    return { ok: true, stepToken: token, userId: user.id }
  })
}

/** Counts the try before it looks: five answers per letter, however many come at once. */
async function countTry(stepId: string): Promise<boolean> {
  const counted = await prisma.platformSignInStep.updateMany({ where: { id: stepId, usedAt: null, tries: { lt: CODE_TRIES } }, data: { tries: { increment: 1 } } })
  return counted.count === 1
}

export async function checkDeviceCode(stepToken: string | null | undefined, code: string): Promise<{ ok: boolean; reason?: "expired" | "wrong" | "too_many"; userId: string | null }> {
  return runWithRlsBypass(async () => {
    const step = await liveStep(stepToken)
    if (!step?.mailCodeHash || !step.user) return { ok: false, reason: "expired" as const, userId: null }
    if (!await countTry(step.id)) return { ok: false, reason: "too_many" as const, userId: step.user.id }
    if (hashMailCode(step.id, code) !== step.mailCodeHash) return { ok: false, reason: "wrong" as const, userId: step.user.id }
    const now = Date.now()
    await prisma.platformSignInStep.update({
      where: { id: step.id },
      data: { mailVerifiedAt: new Date(now), mailCodeHash: null, tries: 0, expiresAt: new Date(now + STEP_MS) },
    })
    return { ok: true, userId: step.user.id }
  })
}

export type PaperResult =
  | { ok: true; userId: string; token: string; maxAgeSeconds: number; left: number }
  | { ok: false; reason: "expired" | "wrong" | "too_many"; userId: string | null }

export async function usePaperCode(stepToken: string | null | undefined, typed: string, origin: PlatformRequestOrigin): Promise<PaperResult> {
  return runWithRlsBypass(async (): Promise<PaperResult> => {
    const step = await liveStep(stepToken)
    if (!step?.mailVerifiedAt || !step.user || step.user.role !== "superadmin" || !step.user.isActive) return { ok: false, reason: "expired", userId: null }
    const userId = step.user.id
    if (!await countTry(step.id)) return { ok: false, reason: "too_many", userId }
    const code = readRecoveryCode(typed)
    const used = code
      ? await prisma.platformRecoveryCode.updateMany({ where: { userId, codeHash: hashRecoveryCode(userId, code), usedAt: null }, data: { usedAt: new Date() } })
      : { count: 0 }
    if (used.count !== 1) return { ok: false, reason: "wrong", userId }
    const session = await openPlatformSession({ userId, passkeyId: null, origin })
    return { ok: true, userId, ...session, left: await prisma.platformRecoveryCode.count({ where: { userId, usedAt: null } }) }
  })
}

export type AddDeviceRight =
  | { how: "first" | "another" | "paper"; user: { id: string; name: string; email: string }; stepId: string | null }
  | null

/** Who may add a device right now. `fresh` — the finger of this session was given a moment ago. */
export async function rightToAddDevice(session: PlatformSessionView | null, fresh: boolean, stepToken: string | null | undefined): Promise<AddDeviceRight> {
  if (session && !session.passkeyId) return { how: "paper", user: session.user, stepId: null }
  return runWithRlsBypass(async (): Promise<AddDeviceRight> => {
    const step = await liveStep(stepToken)
    if (!step?.mailVerifiedAt || !step.user || step.user.role !== "superadmin" || !step.user.isActive) return null
    if (session) return fresh && session.userId === step.user.id ? { how: "another", user: session.user, stepId: step.id } : null
    if (step.purpose !== "setup") return null
    return await prisma.platformPasskey.count({ where: activeKeys(step.user.id) }) === 0
      ? { how: "first", user: step.user, stepId: step.id }
      : null
  })
}

/**
 * Writes the device. «paper» removes every earlier one with its sessions; «another» removes the one it
 * was said to replace. Under a lock on the administrator's row, so two first devices cannot both be first.
 */
export async function addDevice(right: NonNullable<AddDeviceRight>, key: NewPasskey, label: string, replaces: string | null): Promise<{ id: string; removed: string[] } | null> {
  const userId = right.user.id
  return runWithRlsBypass(() => prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "userId" FROM "platform_admins" WHERE "userId" = ${userId} FOR UPDATE`
    const active: { id: string; label: string }[] = await tx.platformPasskey.findMany({ where: activeKeys(userId), select: { id: true, label: true } })
    if (right.how === "first" && active.length > 0) return null
    const now = new Date()
    const gone = right.how === "paper" ? active : active.filter((device) => device.id === replaces)
    if (gone.length > 0) {
      const ids = gone.map((device) => device.id)
      await tx.platformPasskey.updateMany({ where: { id: { in: ids } }, data: { revokedAt: now } })
      await tx.platformSession.updateMany({ where: { passkeyId: { in: ids }, endedAt: null }, data: { endedAt: now } })
    }
    if (right.how === "paper") await tx.platformSession.updateMany({ where: { userId, endedAt: null }, data: { endedAt: now } })
    if (right.stepId) await tx.platformSignInStep.updateMany({ where: { id: right.stepId }, data: { usedAt: now } })
    const created = await tx.platformPasskey.create({
      data: { userId, credentialId: key.credentialId, publicKey: key.publicKey, counter: key.counter, transports: key.transports, label },
      select: { id: true },
    })
    return { id: created.id as string, removed: gone.map((device) => device.label) }
  }))
}

/** Never the last one: that would lock the administrator out until the paper is found. */
export async function removeDevice(userId: string, deviceId: string): Promise<{ ok: true; label: string } | { ok: false; reason: "not_found" | "last" }> {
  return runWithRlsBypass(() => prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "userId" FROM "platform_admins" WHERE "userId" = ${userId} FOR UPDATE`
    const active: { id: string; label: string }[] = await tx.platformPasskey.findMany({ where: activeKeys(userId), select: { id: true, label: true } })
    const device = active.find((candidate) => candidate.id === deviceId)
    if (!device) return { ok: false as const, reason: "not_found" as const }
    if (active.length === 1) return { ok: false as const, reason: "last" as const }
    const now = new Date()
    await tx.platformPasskey.update({ where: { id: deviceId }, data: { revokedAt: now } })
    await tx.platformSession.updateMany({ where: { passkeyId: deviceId, endedAt: null }, data: { endedAt: now } })
    return { ok: true as const, label: device.label }
  }))
}

/** A new set replaces the old paper entirely; the codes are shown once and stored nowhere. */
export async function makePaperCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode)
  await runWithRlsBypass(() => prisma.$transaction([
    prisma.platformRecoveryCode.deleteMany({ where: { userId } }),
    prisma.platformRecoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: hashRecoveryCode(userId, readRecoveryCode(code)!) })) }),
  ]))
  return codes
}

export type PasswordOffNeeds = { devices: number; proven: number; paper: number; ready: boolean }

/** The password closes only after two devices have each signed in and there is paper to fall back on. */
export async function passwordOffNeeds(userId: string): Promise<PasswordOffNeeds> {
  return runWithRlsBypass(async () => {
    const [devices, proven, paper] = await Promise.all([
      prisma.platformPasskey.count({ where: activeKeys(userId) }),
      prisma.platformPasskey.count({ where: { ...activeKeys(userId), lastUsedAt: { not: null } } }),
      prisma.platformRecoveryCode.count({ where: { userId, usedAt: null } }),
    ])
    return { devices, proven, paper, ready: proven >= 2 && paper > 0 }
  })
}

export async function setPasswordSignIn(userId: string, open: boolean): Promise<boolean> {
  if (!open && !(await passwordOffNeeds(userId)).ready) return false
  await runWithRlsBypass(() => prisma.platformAdmin.update({ where: { userId }, data: { passwordSignInOffAt: open ? null : new Date() } }))
  return true
}

/** Telegram links of the person with the administrator's own e-mail, in whichever company's bot. */
export async function telegramChoices(userId: string): Promise<{ userId: string; company: string }[]> {
  return runWithRlsBypass(async () => {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
    if (!user) return []
    const links = await prisma.telegramStaffLink.findMany({
      where: { bot: { isActive: true }, user: { email: user.email, isActive: true } },
      select: { userId: true, organization: { select: { name: true } } },
    })
    return links.map((link: { userId: string; organization: { name: string } }) => ({ userId: link.userId, company: link.organization.name }))
  })
}

export async function setAlertTelegram(userId: string, alertUserId: string | null): Promise<boolean> {
  if (alertUserId && !(await telegramChoices(userId)).some((choice) => choice.userId === alertUserId)) return false
  await runWithRlsBypass(() => prisma.platformAdmin.update({ where: { userId }, data: { alertUserId } }))
  return true
}
