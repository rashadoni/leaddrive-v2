import { CAME_FROM_SETTING, readCameFrom } from "@/lib/came-from"
import { askedWithoutVoen } from "@/lib/access-gate/abroad"
import { checkCompany } from "@/lib/access-gate/company"
import type { StoredRegistryState } from "@/lib/access-gate/rules"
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
 * Registering a company for a trial (the rules — ./trial.ts). One row per phone number:
 *
 *   requestTrialCode → the company's VÖEN is checked at the tax registry, and a 6-digit code goes to
 *                      the number in WhatsApp, from LeadDrive's own number;
 *   verifyTrialCode  → the code is right once, and the person gets a ticket for half an hour;
 *   askTrial         → the ticket and an e-mail: the registration goes to the owner;
 *   (the owner)      → allows or refuses it, src/lib/access-gate; «allow» mails the invite;
 *   finishTrial      → the invite and a password make the company.
 *
 * Until 2026-12-27 the ticket itself made the company. The owner: «я опасаюсь, что кто-то войдёт,
 * посмотрит, скопирует всё и у себя создаст» — so nobody is let in before he has said so.
 *
 * The row belongs to no company, so every read and write here runs under the RLS bypass. One number
 * makes one company: the row keeps the company it made, and says «used» only to someone who has just
 * proved the number — the first call never tells whether a number is known.
 */

type Tx = Prisma.TransactionClient
type Env = Record<string, string | undefined>
export type TrialLocale = "az" | "ru" | "en"

const DAY_MS = 24 * 60 * 60_000
export const TRIAL_TICKET_MS = 30 * 60_000
/** How long the allowed person has to set a password. */
export const TRIAL_INVITE_MS = 7 * DAY_MS
/** A request that is making the company holds the row this long; a crashed one frees it after. */
const FINISH_LEASE_MS = 2 * 60_000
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

type SignedFor = "ticket" | "invite"
const signedMac = (secret: string, what: SignedFor, rowId: string, expires: number) =>
  createHmac("sha256", secret).update(`trial-${what}:v1:${rowId}:${expires}`).digest("base64url")

function signed(secret: string, what: SignedFor, rowId: string, expires: number): string {
  return `${rowId}.${expires}.${signedMac(secret, what, rowId, expires)}`
}

/** The row a presented ticket or invite was signed for, while it is still good. */
function readSigned(secret: string, what: SignedFor, value: unknown, now: Date): string | null {
  if (typeof value !== "string" || value.length > 200) return null
  const [rowId, expiresText, mac, ...rest] = value.split(".")
  const expires = Number(expiresText)
  if (rest.length || !rowId || !mac || !Number.isSafeInteger(expires) || expires <= now.getTime()) return null
  const expected = Buffer.from(signedMac(secret, what, rowId, expires))
  const presented = Buffer.from(mac)
  return expected.length === presented.length && timingSafeEqual(expected, presented) ? rowId : null
}

/** What a right code gives: the number is this person's, for the next half an hour. */
export const trialTicket = (secret: string, rowId: string, now: Date) => signed(secret, "ticket", rowId, now.getTime() + TRIAL_TICKET_MS)
export const readTrialTicket = (secret: string, ticket: unknown, now: Date) => readSigned(secret, "ticket", ticket, now)

/** What the owner's «allow» mails: the right to set a password and make the company. */
export function trialInvite(rowId: string, now: Date): string | null {
  const secret = trialSecret()
  return secret ? signed(secret, "invite", rowId, now.getTime() + TRIAL_INVITE_MS) : null
}

/** Whom an invite is for, for the page it opens. Null: a made-up one, an old one, or access closed since. */
export async function readTrialInvite(invite: unknown, now: Date = new Date()): Promise<{ company: string; email: string; wants: string[]; used: boolean } | null> {
  const secret = trialSecret()
  const rowId = secret ? readSigned(secret, "invite", invite, now) : null
  if (!rowId) return null
  const row: { companyName: string; email: string | null; wants: string[]; decision: string | null; madeOrganizationId: string | null } | null =
    await runWithRlsBypass(() => prisma.trialSignup.findUnique({ where: { id: rowId }, select: { companyName: true, email: true, wants: true, decision: true, madeOrganizationId: true } }))
  if (!row?.email || row.decision !== "ALLOWED") return null
  return { company: row.companyName, email: row.email, wants: row.wants, used: row.madeOrganizationId !== null }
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
  email: string | null
  askedAt: Date | null
  decision: string | null
}

async function lockedRow(tx: Tx, where: { phoneKey: string } | { id: string }): Promise<Row | null> {
  const rows = "id" in where
    ? await tx.$queryRaw<Row[]>`
        SELECT "id", "phone", "companyName", "personName", "wants", "locale", "verifiedAt", "madeOrganizationId", "email", "askedAt", "decision",
               "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
        FROM "trial_signups" WHERE "id" = ${where.id} FOR UPDATE`
    : await tx.$queryRaw<Row[]>`
        SELECT "id", "phone", "companyName", "personName", "wants", "locale", "verifiedAt", "madeOrganizationId", "email", "askedAt", "decision",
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
  | { kind: "bad_voen" | "company_missing" | "company_closed" | "bad_company" | "bad_name" | "bad_phone" | "no_consent" | "unavailable" | "full" | "dropped" }
  | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number }
  | { kind: "not_sent"; noWhatsApp: boolean }
  | { kind: "sent"; sentTo: string; expiresInSeconds: number; resendInSeconds: number }

/**
 * Send the code that proves the number. The company comes first: without a VÖEN the tax registry
 * confirms there is no paid message. When the registry does not answer, the name is the typed one and
 * the owner is told it was not checked. The limits are decided on the number's locked row before
 * anything is sent. `country`: where a visitor from abroad comes from — such a company has no VÖEN and
 * goes by its typed name. `challengeSalt` is the solved bot check: one check lets one number in.
 */
export async function requestTrialCode(
  input: { voen: unknown; company?: unknown; name: unknown; phone: unknown; wants: unknown; locale: unknown; noCopy: unknown; country?: string | null; challengeSalt: string },
  now: Date = new Date(),
): Promise<TrialCodeOutcome> {
  const personName = readTrialName(input.name, 80)
  if (!personName) return { kind: "bad_name" }
  const country = input.country ?? null
  const abroad = askedWithoutVoen(input.voen, country) ? country : null
  // A number without its country is ours at home only; from abroad it would be a guess.
  const phone = signerPhone(input.phone, abroad ? null : "994")
  if (!phone) return { kind: "bad_phone" }
  if (input.noCopy !== true) return { kind: "no_consent" }
  const company = abroad ? { voen: null, state: null, name: null } : await checkCompany(input.voen)
  if (!company) return { kind: "bad_voen" }
  if (company.state === "missing") return { kind: "company_missing" }
  if (company.state === "closed") return { kind: "company_closed" }
  const companyName = readTrialName(company.name ?? input.company)
  if (!companyName) return { kind: "bad_company" }
  const registryState: StoredRegistryState | null = company.state
  const secret = trialSecret()
  const sender = await signingSender().catch(() => null)
  if (!secret || !sender || !signingCodeAvailable(sender)) return { kind: "unavailable" }
  if ((await trialsToday(now)) >= TRIALS_PER_DAY) return full()

  const phoneKey = trialPhoneKey(secret, phone)
  const locale = readTrialLocale(input.locale)
  const wants = readTrialWants(input.wants)
  const claim = await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx) => {
    // Through the ORM: the columns are `timestamp`, a raw Date would be shifted by the session zone.
    await tx.trialSignup.createMany({ data: [{ phoneKey, phone, companyName, personName, wants, locale, voen: company.voen, registryState, abroadCountry: abroad, noCopyAt: now }], skipDuplicates: true })
    const row = (await lockedRow(tx, { phoneKey }))!
    const decision = codeSendDecision(row, now)
    if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
    const code = newSigningCode()
    await tx.trialSignup.updateMany({
      where: { id: row.id },
      data: {
        // What the person typed this time — until the owner has it: he answers what he has read.
        ...(row.madeOrganizationId || row.askedAt ? {} : { companyName, personName, wants, locale, voen: company.voen, registryState, abroadCountry: abroad, noCopyAt: now }),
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
  | { kind: "bad_phone" | "unavailable" | "used" | "refused" }
  /** The registration is with the owner already; the ticket lets the person correct their e-mail. */
  | { kind: "waiting"; ticket: string; email: string }
  /** The owner has allowed it: the letter goes again. */
  | { kind: "allowed"; email: string; rowId: string }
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
    if (row.decision === "REFUSED") return { kind: "refused" }
    if (row.decision === "ALLOWED" && row.email) return { kind: "allowed", email: row.email, rowId: row.id }
    const ticket = trialTicket(secret, row.id, now)
    return row.askedAt && row.email ? { kind: "waiting", ticket, email: row.email } : { kind: "ok", ticket }
  }))
}

export type TrialAskOutcome =
  | { kind: "bad_ticket" | "bad_email" | "email_taken" | "used" }
  /** `first`: the owner has yet to be told of it; false — the person corrected the address. */
  | { kind: "asked"; rowId: string; email: string; first: boolean }

/**
 * The registration goes to the owner: the proven number, the checked company, and the e-mail his
 * answer goes to. Asked once — pressed again while it waits, it only corrects the e-mail.
 */
export async function askTrial(input: { ticket: unknown; email: unknown; from?: unknown }, now: Date = new Date()): Promise<TrialAskOutcome> {
  const secret = trialSecret()
  const rowId = secret ? readTrialTicket(secret, input.ticket, now) : null
  if (!rowId) return { kind: "bad_ticket" }
  const email = signerEmail(input.email)
  if (!email) return { kind: "bad_email" }
  // One e-mail signs in to one company: the address is the login.
  const taken = await runWithRlsBypass(() => prisma.user.findFirst({ where: { email }, select: { id: true } }))
  if (taken) return { kind: "email_taken" }
  return await runWithRlsBypass(() => prisma.$transaction(async (tx: Tx): Promise<TrialAskOutcome> => {
    const row = await lockedRow(tx, { id: rowId })
    if (!row?.verifiedAt) return { kind: "bad_ticket" }
    if (row.madeOrganizationId) return { kind: "used" }
    // Decided while the page stood open: the answer is on its way to the address he answered.
    if (row.decision) return { kind: "bad_ticket" }
    const first = row.askedAt === null
    await tx.trialSignup.updateMany({ where: { id: row.id }, data: { email, ...(first ? { askedAt: now, cameFrom: readCameFrom(input.from) } : {}) } })
    return { kind: "asked", rowId: row.id, email, first }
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
  | { kind: "bad_invite" | "email_taken" | "used" | "busy" | "failed" }
  | { kind: "password"; problem: "short" | "long" | "weak" }
  | { kind: "made"; organizationId: string; email: string }

/**
 * Make the company the owner has allowed. The invite came to the person's own mailbox, so the address is
 * proven by being here. The row is taken by compare-and-set before anything is created, so two presses
 * of the last button — or two tabs with one invite — end in one company.
 */
export async function finishTrial(
  input: { invite: unknown; password: unknown; browserZone?: unknown },
  now: Date = new Date(),
): Promise<TrialFinishOutcome> {
  const secret = trialSecret()
  const rowId = secret ? readSigned(secret, "invite", input.invite, now) : null
  if (!rowId) return { kind: "bad_invite" }
  const problem = trialPasswordProblem(input.password)
  if (problem) return { kind: "password", problem }

  const row = await runWithRlsBypass(() => prisma.trialSignup.findUnique({
    where: { id: rowId },
    select: { id: true, phone: true, companyName: true, personName: true, wants: true, locale: true, email: true, cameFrom: true, decision: true, madeOrganizationId: true, ownerLeadId: true, abroadCountry: true },
  }))
  if (!row?.email || row.decision !== "ALLOWED") return { kind: "bad_invite" }
  const email: string = row.email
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

  const claimed = await runWithRlsBypass(() => prisma.trialSignup.updateMany({
    where: { id: row.id, madeOrganizationId: null, OR: [{ finishingAt: null }, { finishingAt: { lt: new Date(now.getTime() - FINISH_LEASE_MS) } }] },
    data: { finishingAt: now },
  }))
  if (!claimed.count) return { kind: "busy" }

  const cameFrom = readCameFrom(row.cameFrom)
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
      country: row.abroadCountry,
      browserZone: typeof input.browserZone === "string" ? input.browserZone : null,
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
