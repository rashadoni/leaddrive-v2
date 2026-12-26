import { CAME_FROM_SETTING, readCameFrom } from "@/lib/came-from"
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import bcrypt from "bcryptjs"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { provisionTenant } from "@/lib/tenant-provisioning"
import { createTenantProvisioningRun, runTenantProvisioningV2 } from "@/lib/tenant-provisioning-v2"
import { maskSignerPhone, signerEmail, signerPhone } from "@/lib/esign/signer-contact"
import { sendSigningCode, signingCodeAvailable, signingSender, type WhatsAppDelivery } from "@/lib/esign/whatsapp-delivery"
import {
  SIGNING_CODE_RESEND_MS, SIGNING_CODE_TTL_MS, checkSigningCode, codeSendDecision, newSigningCode,
  type CodeState,
} from "@/lib/esign/signing-code"
import {
  TRIALS_PER_DAY, TRIAL_MAX_CONTACTS, TRIAL_MAX_USERS, TRIAL_PLAN, TRIAL_SETTING,
  readTrialName, readTrialWants, trialEndFrom, trialModules, trialPasswordProblem, trialSlug, type TrialState,
} from "./trial"
import { tellOwnerOfTrial } from "./owner-notice"
import { tellOwnerTrialsAreFull } from "./owner-trials"

/**
 * Registering a company for a trial (the rules — ./trial.ts). Three calls, one row per phone number:
 *
 *   requestTrialCode → a 6-digit code goes to the number in WhatsApp, from LeadDrive's own number;
 *   verifyTrialCode  → the code is right once, and the person gets a ticket for half an hour;
 *   finishTrial      → the ticket, an e-mail and a password make the company.
 *
 * The row belongs to no company, so every read and write here runs under the RLS bypass. One number
 * makes one company: the row keeps the company it made, and says «used» only to someone who has just
 * proved the number — the first call never tells whether a number is known.
 */

type Tx = Prisma.TransactionClient
type Env = Record<string, string | undefined>
export type TrialLocale = "az" | "ru" | "en"

export const TRIAL_TICKET_MS = 30 * 60_000
/** A request that is making the company holds the row this long; a crashed one frees it after. */
const FINISH_LEASE_MS = 2 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** Who made the company, as its row says: nobody of the platform — the person themselves. */
const SELF_SIGNUP = "self-signup"

export function trialSecret(env: Env = process.env): string | null {
  const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}

/** What the row is found by. */
export function trialPhoneKey(secret: string, phone: string): string {
  return createHmac("sha256", secret).update(`trial-phone:v1:${phone}`).digest("hex")
}

function codeHash(secret: string, rowId: string, code: string): string {
  return createHmac("sha256", secret).update(`trial-code:v1:${rowId}:${code}`).digest("hex")
}

function ticketMac(secret: string, rowId: string, expires: number): string {
  return createHmac("sha256", secret).update(`trial-ticket:v1:${rowId}:${expires}`).digest("base64url")
}

export function trialTicket(secret: string, rowId: string, now: Date): string {
  const expires = now.getTime() + TRIAL_TICKET_MS
  return `${rowId}.${expires}.${ticketMac(secret, rowId, expires)}`
}

/** The row a presented ticket was signed for, while it is still good. */
export function readTrialTicket(secret: string, ticket: unknown, now: Date): string | null {
  if (typeof ticket !== "string" || ticket.length > 200) return null
  const [rowId, expiresText, mac, ...rest] = ticket.split(".")
  const expires = Number(expiresText)
  if (rest.length || !rowId || !mac || !Number.isSafeInteger(expires) || expires <= now.getTime()) return null
  const expected = Buffer.from(ticketMac(secret, rowId, expires))
  const presented = Buffer.from(mac)
  return expected.length === presented.length && timingSafeEqual(expected, presented) ? rowId : null
}

export function readTrialLocale(value: unknown): TrialLocale {
  return value === "ru" || value === "en" ? value : "az"
}

type Row = CodeState & {
  id: string
  phone: string
  companyName: string
  personName: string
  wants: string[]
  locale: string
  verifiedAt: Date | null
  madeOrganizationId: string | null
}

async function lockedRow(tx: Tx, where: { phoneKey: string } | { id: string }): Promise<Row | null> {
  const rows = "id" in where
    ? await tx.$queryRaw<Row[]>`
        SELECT "id", "phone", "companyName", "personName", "wants", "locale", "verifiedAt", "madeOrganizationId",
               "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
        FROM "trial_signups" WHERE "id" = ${where.id} FOR UPDATE`
    : await tx.$queryRaw<Row[]>`
        SELECT "id", "phone", "companyName", "personName", "wants", "locale", "verifiedAt", "madeOrganizationId",
               "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
        FROM "trial_signups" WHERE "phoneKey" = ${where.phoneKey} FOR UPDATE`
  return rows[0] ?? null
}

/** Companies that registered themselves in the last 24 hours, on the whole platform. */
export async function trialsToday(now: Date = new Date()): Promise<number> {
  return await runWithRlsBypass(() =>
    prisma.trialSignup.count({ where: { finishedAt: { gte: new Date(now.getTime() - DAY_MS) } } }))
}

/** The day's cap is reached: the person is sent to the request form, and whoever sells is told — once a day. */
function full(): { kind: "full" } {
  void tellOwnerTrialsAreFull().catch((error) => console.error("[trial] the owner was not told of the cap:", error))
  return { kind: "full" }
}

export type TrialCodeOutcome =
  | { kind: "bad_company" | "bad_name" | "bad_phone" | "unavailable" | "full" | "dropped" }
  | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number }
  | { kind: "not_sent"; noWhatsApp: boolean }
  | { kind: "sent"; sentTo: string; expiresInSeconds: number; resendInSeconds: number }

/**
 * Send the code that proves the number. The limits are decided on the number's locked row before
 * anything is sent. `challengeSalt` is the solved bot check: one check lets one number in.
 */
export async function requestTrialCode(
  input: { company: unknown; name: unknown; phone: unknown; wants: unknown; locale: unknown; challengeSalt: string },
  now: Date = new Date(),
): Promise<TrialCodeOutcome> {
  const companyName = readTrialName(input.company)
  if (!companyName) return { kind: "bad_company" }
  const personName = readTrialName(input.name, 80)
  if (!personName) return { kind: "bad_name" }
  const phone = signerPhone(input.phone, "994")
  if (!phone) return { kind: "bad_phone" }
  const secret = trialSecret()
  const sender = await signingSender().catch(() => null)
  if (!secret || !sender || !signingCodeAvailable(sender)) return { kind: "unavailable" }
  if ((await trialsToday(now)) >= TRIALS_PER_DAY) return full()

  const phoneKey = trialPhoneKey(secret, phone)
  const locale = readTrialLocale(input.locale)
  const wants = readTrialWants(input.wants)
  const claim = await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx) => {
    // Through the ORM: the columns are `timestamp`, a raw Date would be shifted by the session zone.
    await tx.trialSignup.createMany({ data: [{ phoneKey, phone, companyName, personName, wants, locale }], skipDuplicates: true })
    const row = (await lockedRow(tx, { phoneKey }))!
    const decision = codeSendDecision(row, now)
    if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
    const code = newSigningCode()
    await tx.trialSignup.updateMany({
      where: { id: row.id },
      data: {
        // What the person typed this time — until the number has made its company.
        ...(row.madeOrganizationId ? {} : { companyName, personName, wants, locale }),
        formChallengeSalt: input.challengeSalt,
        codeHash: codeHash(secret, row.id, code),
        codeExpiresAt: new Date(now.getTime() + SIGNING_CODE_TTL_MS),
        codeSentAt: now,
        codeAttempts: 0,
        codeSendCount: decision.sendCount,
        codeWindowStartedAt: decision.windowStartedAt,
        verifiedAt: null,
      },
    })
    return { kind: "claimed", code, rowId: row.id } as const
  })).catch((error: unknown) => {
    // The same solved check presented for another number: a script, not a person.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { kind: "dropped" } as const
    throw error
  })
  if (claim.kind === "dropped") return { kind: "dropped" }
  if (claim.kind === "refused") return claim

  const delivery: WhatsAppDelivery = await sendSigningCode(sender, { to: phone, code: claim.code, language: locale }).catch(
    () => ({ status: "failed", reason: "network" }) as WhatsAppDelivery,
  )
  if (delivery.status !== "sent") {
    // The code never left, so it must not stay valid. `codeSentAt` stays: a number that cannot be
    // reached is not written to again for a minute.
    await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { id: claim.rowId }, data: { codeHash: null, codeExpiresAt: null } })).catch(() => {})
    if (delivery.status === "unavailable") return { kind: "unavailable" }
    // Meta 131026: the number has no WhatsApp.
    return { kind: "not_sent", noWhatsApp: delivery.reason === "meta_131026" }
  }
  return {
    kind: "sent",
    sentTo: maskSignerPhone(phone),
    expiresInSeconds: Math.round(SIGNING_CODE_TTL_MS / 1000),
    resendInSeconds: Math.round(SIGNING_CODE_RESEND_MS / 1000),
  }
}

export type TrialVerifyOutcome =
  | { kind: "bad_phone" | "unavailable" | "used" }
  | { kind: "code"; reason: "none" | "expired" | "locked" }
  | { kind: "code"; reason: "wrong"; attemptsLeft: number }
  | { kind: "ok"; ticket: string }

/** The code is right → a ticket to finish with. Checking it and counting a wrong try are one transaction on the locked row. */
export async function verifyTrialCode(input: { phone: unknown; code: string }, now: Date = new Date()): Promise<TrialVerifyOutcome> {
  const phone = signerPhone(input.phone, "994")
  if (!phone) return { kind: "bad_phone" }
  const secret = trialSecret()
  if (!secret) return { kind: "unavailable" }
  const phoneKey = trialPhoneKey(secret, phone)
  return await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx): Promise<TrialVerifyOutcome> => {
    const row = await lockedRow(tx, { phoneKey })
    if (!row) return { kind: "code", reason: "none" }
    const check = checkSigningCode(row, codeHash(secret, row.id, input.code), now)
    if (!check.ok) {
      if (check.reason === "wrong") {
        await tx.trialSignup.updateMany({ where: { id: row.id }, data: { codeAttempts: { increment: 1 } } })
        return { kind: "code", reason: "wrong", attemptsLeft: check.attemptsLeft }
      }
      return { kind: "code", reason: check.reason }
    }
    // Works once.
    await tx.trialSignup.updateMany({ where: { id: row.id }, data: { codeHash: null, codeExpiresAt: null, codeAttempts: 0, verifiedAt: now } })
    // Said only now, to the person who holds the phone.
    if (row.madeOrganizationId) return { kind: "used" }
    return { kind: "ok", ticket: trialTicket(secret, row.id, now) }
  }))
}

/**
 * The company an earlier press of this same registration made: it stands at the registration's own
 * address word, was made by a sign-up, and carries the registration's name.
 */
async function companyMadeEarlier(slug: string, companyName: string): Promise<{ organizationId: string; email: string; features: string[] } | null> {
  return await runWithRlsBypass(async () => {
    const organization: { id: string; name: string; provisionedBy: string | null; features: unknown } | null = await prisma.organization.findUnique({
      where: { slug },
      select: { id: true, name: true, provisionedBy: true, features: true },
    })
    if (!organization || organization.provisionedBy !== SELF_SIGNUP || organization.name !== companyName) return null
    const admin: { email: string } | null = await prisma.user.findFirst({
      where: { organizationId: organization.id, role: "admin" },
      orderBy: { createdAt: "asc" },
      select: { email: true },
    })
    if (!admin) return null
    const features = Array.isArray(organization.features) ? organization.features.filter((item): item is string => typeof item === "string") : []
    return { organizationId: organization.id, email: admin.email, features }
  })
}

/**
 * The company's starting set-up (its pipeline, its settings rows), brought to the end when the
 * request that made the company did not get there. Every step of it may be repeated; a step that
 * fails costs the company that step, never the person their way in.
 */
async function finishSetup(input: { organizationId: string; key: string; companyName: string; features: string[]; addons: string[]; channels: string[] }): Promise<void> {
  try {
    await runWithRlsBypass(async () => {
      const run: { id: string; status: string } | null = await prisma.tenantProvisioningRun.findFirst({
        where: { organizationId: input.organizationId },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
      })
      if (run?.status === "completed") return
      const runId = run?.id ?? (await createTenantProvisioningRun({
        organizationId: input.organizationId,
        idempotencyKey: input.key,
        provisioning: { companyName: input.companyName, features: input.features, addons: input.addons, channels: input.channels, createdBy: SELF_SIGNUP },
      })).id
      await runTenantProvisioningV2({ organizationId: input.organizationId, runId, retryFailed: true })
    })
  } catch (error) {
    console.error("[trial] the company's set-up was not finished:", error)
  }
}

export type TrialFinishOutcome =
  | { kind: "bad_ticket" | "bad_email" | "email_taken" | "used" | "full" | "busy" | "failed" }
  | { kind: "password"; problem: "short" | "long" | "weak" }
  | { kind: "made"; organizationId: string; email: string }

/**
 * Make the company. The row is taken by compare-and-set before anything is created, so two presses
 * of the last button — or two tabs with one ticket — end in one company.
 */
export async function finishTrial(
  input: { ticket: unknown; email: unknown; password: unknown; from?: unknown },
  now: Date = new Date(),
): Promise<TrialFinishOutcome> {
  const secret = trialSecret()
  const rowId = secret ? readTrialTicket(secret, input.ticket, now) : null
  if (!rowId) return { kind: "bad_ticket" }
  const email = signerEmail(input.email)
  if (!email) return { kind: "bad_email" }
  const problem = trialPasswordProblem(input.password)
  if (problem) return { kind: "password", problem }

  const row = await runWithRlsBypass(() => prisma.trialSignup.findUnique({
    where: { id: rowId },
    select: { id: true, phone: true, companyName: true, personName: true, wants: true, locale: true, verifiedAt: true, madeOrganizationId: true },
  }))
  if (!row || !row.verifiedAt) return { kind: "bad_ticket" }
  if (row.madeOrganizationId) return { kind: "used" }

  // The company's address word comes from the registration itself, so a second press after a
  // request that made the company and died before saying so finds that company instead of an
  // «e-mail taken» with no way on.
  const slug = trialSlug(row.companyName, createHash("sha256").update(`trial-slug:${row.id}`).digest("hex"))
  const wants = readTrialWants(row.wants)
  const modules = trialModules(wants)
  const earlier = await companyMadeEarlier(slug, row.companyName)
  if (earlier) {
    // What the dead request left undone: the company's starting set-up, the mark on the number, the word to the owner.
    await finishSetup({ organizationId: earlier.organizationId, key: `trial:${row.id}`, companyName: row.companyName, features: earlier.features, addons: modules.addons, channels: modules.channels })
    await runWithRlsBypass(() => prisma.trialSignup.updateMany({
      where: { id: row.id, madeOrganizationId: null },
      data: { madeOrganizationId: earlier.organizationId, finishedAt: now, finishingAt: null },
    }))
    if (!row.ownerLeadId) {
      void tellOwnerOfTrial({ signupId: row.id, organizationId: earlier.organizationId, companyName: row.companyName, personName: row.personName, phone: row.phone, email: earlier.email, wants })
        .catch((error) => console.error("[trial] the owner was not told:", error))
    }
    return { kind: "made", organizationId: earlier.organizationId, email: earlier.email }
  }

  // One e-mail signs in to one company: the address is the login.
  const taken = await runWithRlsBypass(() => prisma.user.findFirst({ where: { email }, select: { id: true } }))
  if (taken) return { kind: "email_taken" }
  if ((await trialsToday(now)) >= TRIALS_PER_DAY) return full()

  const claimed = await runWithRlsBypass(() => prisma.trialSignup.updateMany({
    where: { id: row.id, madeOrganizationId: null, OR: [{ finishingAt: null }, { finishingAt: { lt: new Date(now.getTime() - FINISH_LEASE_MS) } }] },
    data: { finishingAt: now },
  }))
  if (!claimed.count) return { kind: "busy" }

  const cameFrom = readCameFrom(input.from)
  const trial: TrialState = { startedAt: now.toISOString(), endsAt: trialEndFrom(now).toISOString() }
  try {
    const passwordHash = await bcrypt.hash(input.password as string, 12)
    // Somebody else's company already stands at that word: a random one.
    const standing = await runWithRlsBypass(() => prisma.organization.findUnique({ where: { slug }, select: { id: true } }))
    const freeSlug = standing ? trialSlug(row.companyName, randomBytes(4).toString("hex")) : slug
    const made = await runWithRlsBypass(() => provisionTenant({
      companyName: row.companyName,
      slug: freeSlug,
      plan: TRIAL_PLAN,
      adminName: row.personName,
      adminEmail: email,
      features: modules.features,
      channels: modules.channels,
      provisionedBy: SELF_SIGNUP,
      idempotencyKey: `trial:${row.id}`,
      selfSignup: {
        passwordHash,
        adminPhone: row.phone,
        adminLanguage: readTrialLocale(row.locale),
        maxUsers: TRIAL_MAX_USERS,
        maxContacts: TRIAL_MAX_CONTACTS,
        addons: modules.addons,
        settings: { language: readTrialLocale(row.locale), [TRIAL_SETTING]: trial, ...(cameFrom ? { [CAME_FROM_SETTING]: cameFrom } : {}) },
      },
    }))
    await runWithRlsBypass(() => prisma.trialSignup.updateMany({
      where: { id: row.id },
      data: { madeOrganizationId: made.organization.id, finishedAt: now, finishingAt: null },
    }))
    // After the company exists; a notice that fails costs the owner a message, never the person their CRM.
    void tellOwnerOfTrial({ signupId: row.id, organizationId: made.organization.id, companyName: row.companyName, personName: row.personName, phone: row.phone, email, wants })
      .catch((error) => console.error("[trial] the owner was not told:", error))
    return { kind: "made", organizationId: made.organization.id, email }
  } catch (error) {
    await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { id: row.id, madeOrganizationId: null }, data: { finishingAt: null } })).catch(() => {})
    if (error instanceof Error && /already registered|already exists/.test(error.message)) return { kind: "email_taken" }
    console.error("[trial] the company was not made:", error)
    return { kind: "failed" }
  }
}
