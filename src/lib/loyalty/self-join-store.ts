/**
 * The customer's own join, server side (owner 2026-12-06, mockup «Клиент
 * получает карту сам» — «Давай»): what the join page says, the code sent to
 * the number, and the one transaction that turns a confirmed number into a
 * card.
 *
 * Rules are in self-join.ts; this file reads and writes. Every function here
 * runs inside the organization's tenant scope (`runWithTenant`): the caller
 * has no login, the join token names the organization.
 */
import type { Prisma } from "@prisma/client"
import QRCode from "qrcode"
import { prisma } from "@/lib/prisma"
import { normalizeEarnRuleRow } from "@/lib/prisma-decimal"
import { checkContactLimit } from "@/lib/plan-limits"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { maskSignerPhone, signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { sendSigningCode, signingCodeAvailable, signingSender, type WhatsAppDelivery } from "@/lib/esign/whatsapp-delivery"
import { SIGNING_CODE_RESEND_MS } from "@/lib/esign/signing-code"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { createContactCommand } from "@/lib/crm-commands/contact/contact"
import { dispatchCollectedCommandEffects, type CrmCommandPostCommitEffect } from "@/lib/crm-commands/execution-context"
import { applyAutoEarn } from "./auto-earn"
import { cardToken } from "./card-link"
import { evaluateEarn, type EarnRuleRow } from "./earn-pipeline"
import { newTierCache, resolveTier } from "./tier-resolver"
import { sendLoyaltyCard } from "./whatsapp-notices"
import {
  JOIN_CODES_PER_ORG_PER_HOUR,
  JOIN_CODE_TTL_MS,
  JOIN_ORG_WINDOW_MS,
  JOIN_ROW_KEPT_MS,
  checkJoinCode,
  joinCodeHash,
  joinCodeSendDecision,
  joinPhoneKey,
  joinSecret,
  joinToken,
  joinUrl,
  newJoinCode,
  phoneTail,
  readLoyaltyJoinSetting,
  type JoinLocale,
} from "./self-join"

type Tx = Prisma.TransactionClient

interface OrganizationRow {
  name: string
  settings: unknown
}

function readOrganization(orgId: string): Promise<OrganizationRow | null> {
  return prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }) as Promise<OrganizationRow | null>
}

/** Points the «signup» rule gives a new member now — 0 when the company has no such rule. */
export async function welcomePoints(orgId: string, now: Date = new Date()): Promise<number> {
  const rows = await prisma.loyaltyEarnRule.findMany({
    where: { organizationId: orgId, isActive: true, trigger: "signup" },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  })
  const rules = rows.map((row: (typeof rows)[number]) => normalizeEarnRuleRow(row)) as unknown as EarnRuleRow[]
  const tier = await resolveTier(newTierCache(), prisma, orgId, 0)
  const result = evaluateEarn(rules, { trigger: "signup", orderAmount: 0, currency: "AZN", productCategory: null, asOf: now }, tier.multiplier)
  return result.rule && result.award > 0 ? result.award : 0
}

async function canSendCodes(): Promise<boolean> {
  return signingCodeAvailable(await signingSender().catch(() => null))
}

export interface JoinOffer {
  company: string
  locale: JoinLocale
  /** The gift for joining, 0 when there is none. */
  welcomePoints: number
  /** The cheapest reward, to say what the points are for. */
  reward: { name: string; cost: number } | null
  /** Can a code be sent from this host right now? */
  codeAvailable: boolean
}

/** What the join page says — null when the company's link is off. */
export async function joinOffer(orgId: string, now: Date = new Date()): Promise<JoinOffer | null> {
  const organization = await readOrganization(orgId)
  if (!organization || !readLoyaltyJoinSetting(organization.settings).enabled) return null
  const [welcome, reward, codeAvailable]: [number, { name: string; pointsCost: number } | null, boolean] = await Promise.all([
    welcomePoints(orgId, now),
    prisma.loyaltyReward.findFirst({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "asc" }],
      select: { name: true, pointsCost: true },
    }),
    canSendCodes(),
  ])
  return {
    company: organization.name,
    locale: organizationLocale(organization.settings) as JoinLocale,
    welcomePoints: welcome,
    reward: reward ? { name: reward.name, cost: reward.pointsCost } : null,
    codeAvailable,
  }
}

export interface JoinAdminState {
  enabled: boolean
  /** The company's link and its QR — null when the server cannot sign one. */
  url: string | null
  qr: string | null
  codeAvailable: boolean
  welcomePoints: number
  /** Members who made their card themselves. */
  joined: number
}

/** What the builder's card shows the staff. */
export async function joinAdminState(orgId: string): Promise<JoinAdminState> {
  const organization = await readOrganization(orgId)
  const token = joinToken(orgId)
  const url = token ? joinUrl(token) : null
  const [welcome, joined, codeAvailable, qr]: [number, number, boolean, string | null] = await Promise.all([
    welcomePoints(orgId),
    prisma.loyaltyAccount.count({ where: { organizationId: orgId, selfJoinedAt: { not: null } } }),
    canSendCodes(),
    url ? QRCode.toDataURL(url, { margin: 2, width: 640 }).catch(() => null) : Promise.resolve(null),
  ])
  return {
    enabled: readLoyaltyJoinSetting(organization?.settings).enabled,
    url,
    qr,
    codeAvailable,
    welcomePoints: welcome,
    joined,
  }
}

interface CodeRow {
  id: string
  codeHash: string | null
  codeExpiresAt: Date | null
  codeSentAt: Date | null
  codeAttempts: number
  codeSendCount: number
  codeWindowStartedAt: Date | null
}

async function lockedCodeRow(tx: Tx, orgId: string, phoneKey: string): Promise<CodeRow | null> {
  const rows = await tx.$queryRaw<CodeRow[]>`
    SELECT "id", "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
    FROM "loyalty_join_codes"
    WHERE "organizationId" = ${orgId} AND "phoneKey" = ${phoneKey} FOR UPDATE
  `
  return rows[0] ?? null
}

export type JoinCodeOutcome =
  | { kind: "off" | "bad_phone" | "unavailable" | "busy" }
  | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number; sentTo: string }
  | { kind: "not_sent"; noWhatsApp: boolean }
  | { kind: "sent"; sentTo: string; expiresInSeconds: number; resendInSeconds: number }

/**
 * Send the code that confirms the number. The limits are decided on the
 * number's locked row before anything is sent; the answer never says whether
 * the number already has a card.
 */
export async function requestJoinCode(orgId: string, input: { phone: unknown; locale: JoinLocale | null }, now: Date = new Date()): Promise<JoinCodeOutcome> {
  const organization = await readOrganization(orgId)
  if (!organization || !readLoyaltyJoinSetting(organization.settings).enabled) return { kind: "off" }
  const phone = signerPhone(input.phone, signerCountryCode(organizationTimezone(organization.settings)))
  if (!phone) return { kind: "bad_phone" }
  const secret = joinSecret()
  const sender = await signingSender().catch(() => null)
  if (!secret || !sender || !signingCodeAvailable(sender)) return { kind: "unavailable" }

  const phoneKey = joinPhoneKey(secret, orgId, phone)
  const claim = await prisma.$transaction(async (tx: Tx) => {
    // Rows nothing reads any more: the limits look an hour back.
    await tx.loyaltyJoinCode.deleteMany({ where: { organizationId: orgId, updatedAt: { lt: new Date(now.getTime() - JOIN_ROW_KEPT_MS) } } })
    const sentThisHour = await tx.loyaltyJoinCode.aggregate({
      where: { organizationId: orgId, codeWindowStartedAt: { gte: new Date(now.getTime() - JOIN_ORG_WINDOW_MS) } },
      _sum: { codeSendCount: true },
    })
    if ((sentThisHour._sum.codeSendCount ?? 0) >= JOIN_CODES_PER_ORG_PER_HOUR) return { kind: "busy" } as const
    // Through the ORM: the columns are `timestamp`, a raw Date would be shifted by the session zone.
    await tx.loyaltyJoinCode.createMany({ data: [{ organizationId: orgId, phoneKey }], skipDuplicates: true })
    const row = (await lockedCodeRow(tx, orgId, phoneKey))!
    const decision = joinCodeSendDecision(row, now)
    if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
    const code = newJoinCode()
    await tx.loyaltyJoinCode.updateMany({
      where: { id: row.id, organizationId: orgId },
      data: {
        codeHash: joinCodeHash(secret, row.id, code),
        codeExpiresAt: new Date(now.getTime() + JOIN_CODE_TTL_MS),
        codeSentAt: now,
        codeAttempts: 0,
        codeSendCount: decision.sendCount,
        codeWindowStartedAt: decision.windowStartedAt,
      },
    })
    return { kind: "claimed", code, rowId: row.id } as const
  })

  if (claim.kind === "busy") return { kind: "busy" }
  if (claim.kind === "refused") {
    return { kind: "refused", reason: claim.reason, retryAfterSeconds: claim.retryAfterSeconds, sentTo: maskSignerPhone(phone) }
  }

  const language = input.locale ?? organizationLocale(organization.settings)
  const delivery: WhatsAppDelivery = await sendSigningCode(sender, { to: phone, code: claim.code, language }).catch(
    () => ({ status: "failed", reason: "network" }) as WhatsAppDelivery,
  )
  if (delivery.status !== "sent") {
    // The code never left, so it must not stay valid. `codeSentAt` stays: a
    // number that cannot be reached is not written to again for a minute.
    await prisma.loyaltyJoinCode
      .updateMany({ where: { id: claim.rowId, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null } })
      .catch(() => {})
    if (delivery.status === "unavailable") return { kind: "unavailable" }
    // Meta 131026: the number has no WhatsApp.
    return { kind: "not_sent", noWhatsApp: delivery.reason === "meta_131026" }
  }
  return {
    kind: "sent",
    sentTo: maskSignerPhone(phone),
    expiresInSeconds: Math.round(JOIN_CODE_TTL_MS / 1000),
    resendInSeconds: Math.round(SIGNING_CODE_RESEND_MS / 1000),
  }
}

export type JoinOutcome =
  | { kind: "off" | "bad_phone" | "unavailable" | "full" }
  | { kind: "code"; reason: "none" | "expired" | "locked" }
  | { kind: "code"; reason: "wrong"; attemptsLeft: number }
  /** `existing` — the number already had a card and this is it. */
  | { kind: "joined"; token: string; existing: boolean; welcomePoints: number }

type Settled =
  | { kind: "code"; reason: "none" | "expired" | "locked" }
  | { kind: "code"; reason: "wrong"; attemptsLeft: number }
  | { kind: "member"; contactId: string; accountId: string; cardLinkVersion: number; fresh: boolean }

/** The contact this number belongs to: one that already has a card first, else the oldest. */
async function contactOfNumber(tx: Tx, orgId: string, phone: string) {
  const tail = phoneTail(phone)
  // LITERAL 9 in RIGHT(): a bound integer there leaves Postgres unable to type the parameter.
  const rows = await tx.$queryRaw<Array<{ id: string; accountId: string | null; cardLinkVersion: number | null }>>`
    SELECT c."id", a."id" AS "accountId", a."cardLinkVersion"
    FROM "contacts" c
    LEFT JOIN "loyalty_accounts" a ON a."contactId" = c."id" AND a."organizationId" = c."organizationId"
    WHERE c."organizationId" = ${orgId}
      AND (
        RIGHT(regexp_replace(COALESCE(c."phone", ''), '[^0-9]', '', 'g'), 9) = ${tail}
        OR EXISTS (
          SELECT 1 FROM unnest(c."phones") AS other
          WHERE RIGHT(regexp_replace(other, '[^0-9]', '', 'g'), 9) = ${tail}
        )
      )
    ORDER BY (a."id" IS NULL), c."createdAt" ASC, c."id" ASC
    LIMIT 1
  `
  return rows[0] ?? null
}

async function numberIsKnown(orgId: string, phone: string): Promise<boolean> {
  const tail = phoneTail(phone)
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "contacts"
    WHERE "organizationId" = ${orgId}
      AND (
        RIGHT(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 9) = ${tail}
        OR EXISTS (
          SELECT 1 FROM unnest("phones") AS other
          WHERE RIGHT(regexp_replace(other, '[^0-9]', '', 'g'), 9) = ${tail}
        )
      )
    LIMIT 1
  `
  return rows.length > 0
}

/**
 * The code is right → the number has a card. Checking the code, counting a
 * wrong try, finding or making the contact and making the card are one
 * transaction on the number's locked code row, so two joins with one number
 * end in one contact and one card.
 */
export async function confirmJoin(
  orgId: string,
  input: { name: string; phone: unknown; code: string; locale: JoinLocale | null },
  now: Date = new Date(),
): Promise<JoinOutcome> {
  const organization = await readOrganization(orgId)
  if (!organization || !readLoyaltyJoinSetting(organization.settings).enabled) return { kind: "off" }
  const phone = signerPhone(input.phone, signerCountryCode(organizationTimezone(organization.settings)))
  if (!phone) return { kind: "bad_phone" }
  const secret = joinSecret()
  if (!secret) return { kind: "unavailable" }

  // The plan's contact limit, read out here: a read through the global client
  // inside the transaction below would not see the organization's rows.
  if (!(await numberIsKnown(orgId, phone))) {
    const limit = await checkContactLimit(orgId)
    if (!limit.allowed) return { kind: "full" }
  }

  const phoneKey = joinPhoneKey(secret, orgId, phone)
  const effects: CrmCommandPostCommitEffect[] = []
  const settled: Settled = await prisma.$transaction(async (tx: Tx) => {
    const row = await lockedCodeRow(tx, orgId, phoneKey)
    if (!row) return { kind: "code", reason: "none" } as const
    const check = checkJoinCode(row, joinCodeHash(secret, row.id, input.code), now)
    if (!check.ok) {
      if (check.reason === "wrong") {
        await tx.loyaltyJoinCode.updateMany({ where: { id: row.id, organizationId: orgId }, data: { codeAttempts: { increment: 1 } } })
        return { kind: "code", reason: "wrong", attemptsLeft: check.attemptsLeft } as const
      }
      return { kind: "code", reason: check.reason } as const
    }
    // Works once.
    await tx.loyaltyJoinCode.updateMany({ where: { id: row.id, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null, codeAttempts: 0 } })

    const known = await contactOfNumber(tx, orgId, phone)
    if (known?.accountId) {
      return { kind: "member", contactId: known.id, accountId: known.accountId, cardLinkVersion: known.cardLinkVersion ?? 1, fresh: false } as const
    }
    let contactId = known?.id ?? null
    if (!contactId) {
      // The CRM's own command: the role's fields, and what follows a new
      // contact (workflows, the notification) after this transaction commits.
      const { entity } = await createContactCommand(
        createRestActorContext({ organizationId: orgId, userId: null, role: "admin" }),
        { fullName: input.name, phone, source: "loyalty", ...(input.locale ? { preferredLanguage: input.locale } : {}) },
        { transaction: tx, postCommitEffects: effects },
      )
      contactId = entity.id
    }
    const account: { id: string; cardLinkVersion: number } = await tx.loyaltyAccount.create({
      data: { organizationId: orgId, contactId, points: 0, lifetimePoints: 0, tier: null, selfJoinedAt: now },
      select: { id: true, cardLinkVersion: true },
    })
    return { kind: "member", contactId, accountId: account.id, cardLinkVersion: account.cardLinkVersion, fresh: true } as const
  })

  if (settled.kind === "code") return settled

  let welcome = 0
  if (settled.fresh) {
    // The gift for joining — once per contact, whoever credits it: the
    // reference is the contact, and the contact command's own «signup» hook
    // (dispatched below) finds it already given.
    const earned = await applyAutoEarn(prisma, {
      orgId,
      contactId: settled.contactId,
      trigger: "signup",
      referenceId: settled.contactId,
      reason: "Welcome bonus — joined by the company's link",
      now,
    }).catch((error) => {
      console.error("[loyalty/self-join] welcome failed", error instanceof Error ? error.name : typeof error)
      return null
    })
    if (earned?.status === "earned") welcome = earned.earned
  }
  void dispatchCollectedCommandEffects(effects)

  if (settled.fresh && welcome === 0) {
    // Nothing was credited, so no message about points will carry the card's
    // link: send the card itself, when the company's messages are on. Not
    // waited for longer than a moment — the card is already on the screen.
    const sending = sendLoyaltyCard(orgId, settled.accountId, now).catch(() => null)
    await Promise.race([sending, new Promise((resolve) => setTimeout(resolve, 2_500))])
  }

  const token = cardToken(settled.accountId, settled.cardLinkVersion)
  if (!token) return { kind: "unavailable" }
  return { kind: "joined", token, existing: !settled.fresh, welcomePoints: welcome }
}
