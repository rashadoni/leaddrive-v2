/**
 * Receipt campaigns — the shopper's side (`/k/win/<token>`). Every function runs
 * in the organization's tenant scope; the caller has no login, the signed QR
 * token names the organization and the campaign.
 *
 * Whatever must not happen twice — a receipt accepted, a prize won — is decided
 * on the campaign's locked row.
 */
import { createHash, randomBytes } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { encryptForTenantBound, softDecryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { maskSignerPhone, signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { SIGNING_CODE_RESEND_MS } from "@/lib/esign/signing-code"
import { sendSigningCode, signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { isSmsConfigured, sendSms } from "@/lib/sms"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { JOIN_CODE_TTL_MS, checkJoinCode, joinCodeSendDecision, joinSecret, newJoinCode, type JoinLocale } from "@/lib/loyalty/self-join"
import { NUMBERS_PER_DEVICE, judgeReceipt, receiptFingerprint, sameReceipt, type ReceiptChecks, type ReceiptRead } from "./check"
import { newPrizeCode, newRoll, prizeOfRoll } from "./draw"
import type { CampaignRival } from "./prices"
import { removeReceiptPhoto, storeReceiptPhoto, type ReceiptPhotoType } from "./photos"
import { readReceipt } from "./read"
import { dayInZone, productOfLine, type CampaignPrize, type CampaignProduct, type CampaignStatus, type CampaignStore } from "./rules"
import { campaignCodeHash, campaignPhoneKey, playerToken, readPlayerToken } from "./tokens"

export type Tx = Prisma.TransactionClient
export const PLAYERS_TABLE = "loyalty_campaign_players"
export const CAMPAIGN_ENTITY = "loyalty_campaign"
/** Every code is a paid message: one company's campaigns send at most this many an hour, whoever asks. */
export const CODES_PER_ORG_PER_HOUR = 600
/** Photos one number may send in a day, accepted or not: each one is read by a paid model. */
export const photosPerDay = (dailyReceipts: number) => dailyReceipts * 3

export interface CampaignRow {
  id: string
  organizationId: string
  name: string
  status: CampaignStatus
  startsOn: string
  endsOn: string
  collectUntil: string
  minItems: number
  dailyReceipts: number
  products: CampaignProduct[]
  prizes: CampaignPrize[]
  stores: CampaignStore[]
  rivals: CampaignRival[]
  collectNote: string | null
  pending: unknown
  scans: number
  createdBy: string | null
  startedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface EntryRow {
  id: string
  campaignId: string
  playerId: string
  storeId: string | null
  status: "review" | "approved" | "rejected"
  reason: string | null
  photo: string | null
  photoHash: string
  fingerprint: string | null
  read: ReceiptRead | null
  checks: ReceiptChecks | null
  readAt: Date | null
  reviewedBy: string | null
  reviewedAt: Date | null
  result: "won" | "lost" | null
  prizeId: string | null
  prizeCode: string | null
  drawnOn: string | null
  handedAt: Date | null
  handedBy: string | null
  sentOn: string
  createdAt: Date
}

interface OrganizationFacts {
  name: string
  locale: JoinLocale
  timeZone: string
  countryCode: string | null
}

export async function organizationFacts(orgId: string): Promise<OrganizationFacts> {
  const row: { name: string; settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const timeZone = organizationTimezone(row?.settings)
  return { name: row?.name ?? "", locale: organizationLocale(row?.settings) as JoinLocale, timeZone: timeZone || "Asia/Baku", countryCode: signerCountryCode(timeZone) }
}

export function readCampaign(orgId: string, id: string): Promise<CampaignRow | null> {
  return prisma.loyaltyCampaign.findFirst({ where: { id, organizationId: orgId } }) as Promise<CampaignRow | null>
}

/** The campaign's row, held until the transaction ends. */
export async function lockCampaign(tx: Tx, orgId: string, id: string): Promise<CampaignRow | null> {
  const held = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "loyalty_campaigns" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  if (held.length === 0) return null
  return (await tx.loyaltyCampaign.findFirst({ where: { id, organizationId: orgId } })) as unknown as CampaignRow | null
}

export type CampaignPhase = "soon" | "open" | "paused" | "over"

export function phaseOf(campaign: Pick<CampaignRow, "status" | "startsOn" | "endsOn">, today: string): CampaignPhase | null {
  if (campaign.status === "draft") return null
  if (campaign.status === "finished" || today > campaign.endsOn) return "over"
  if (campaign.status === "paused") return "paused"
  return today < campaign.startsOn ? "soon" : "open"
}

/** How a code leaves: the company's own SMS provider when it has one, else LeadDrive's WhatsApp number. */
async function codeChannel(orgId: string): Promise<{ kind: "sms" } | { kind: "whatsapp"; sender: NonNullable<Awaited<ReturnType<typeof signingSender>>> } | null> {
  if (await isSmsConfigured(orgId).catch(() => false)) return { kind: "sms" }
  const sender = await signingSender().catch(() => null)
  return sender && signingCodeAvailable(sender) ? { kind: "whatsapp", sender } : null
}

const SMS_CODE: Record<JoinLocale, (code: string, campaign: string) => string> = {
  az: (code, campaign) => `${campaign}: tesdiq kodunuz ${code}. Kodu hec kime demeyin.`,
  ru: (code, campaign) => `${campaign}: ваш код ${code}. Никому его не сообщайте.`,
  en: (code, campaign) => `${campaign}: your code is ${code}. Do not share it.`,
}

export type ShopperEntryState = "review" | "rejected" | "box" | "won" | "lost"

export interface ShopperEntry {
  id: string
  at: string
  state: ShopperEntryState
  reason: string | null
  found: number | null
  items: Array<{ text: string; quantity: number; counted: boolean }>
  prize: string | null
  code: string | null
  handedAt: string | null
}

export interface ShopperOffer {
  company: string
  campaign: string
  locale: JoinLocale
  phase: CampaignPhase
  startsOn: string
  endsOn: string
  collectUntil: string
  collectNote: string | null
  minItems: number
  dailyReceipts: number
  products: string[]
  prizes: string[]
  store: string | null
  channel: "sms" | "whatsapp" | null
  me: { phone: string; usedToday: number; entries: ShopperEntry[] } | null
}

function shopperEntry(entry: EntryRow, campaign: CampaignRow, counted: (text: string) => boolean): ShopperEntry {
  const state: ShopperEntryState = entry.result ?? (entry.status === "approved" ? "box" : entry.status)
  return {
    id: entry.id,
    at: entry.createdAt.toISOString(),
    state,
    reason: entry.status === "rejected" ? entry.reason : null,
    found: entry.checks?.found ?? null,
    // What was found is told only where it explains the refusal.
    items: entry.status === "rejected" && entry.reason === "too_few" ? (entry.read?.items ?? []).slice(0, 12).map((item) => ({ text: item.text, quantity: item.quantity, counted: counted(item.text) })) : [],
    prize: entry.prizeId ? (campaign.prizes.find((prize) => prize.id === entry.prizeId)?.name ?? null) : null,
    code: entry.prizeCode,
    handedAt: entry.handedAt?.toISOString() ?? null,
  }
}

interface PlayerRow {
  id: string
  phone: string
  deviceKey: string | null
  verifiedAt: Date | null
}

async function playerOf(orgId: string, campaignId: string, session: string | null | undefined, now: Date): Promise<PlayerRow | null> {
  const id = session ? readPlayerToken(campaignId, session, now) : null
  if (!id) return null
  const row: PlayerRow | null = await prisma.loyaltyCampaignPlayer.findFirst({
    where: { id, organizationId: orgId, campaignId },
    select: { id: true, phone: true, deviceKey: true, verifiedAt: true },
  })
  return row?.verifiedAt ? row : null
}

/** What the page shows — null when there is no such campaign, or it has not been started yet. */
export async function campaignOffer(
  orgId: string,
  input: { campaignId: string; storeId: string | null; session: string | null; firstVisit: boolean },
  now: Date = new Date(),
): Promise<ShopperOffer | null> {
  const campaign = await readCampaign(orgId, input.campaignId)
  if (!campaign) return null
  const organization = await organizationFacts(orgId)
  const today = dayInZone(now, organization.timeZone)
  const phase = phaseOf(campaign, today)
  if (!phase) return null
  if (input.firstVisit) await prisma.$executeRaw`UPDATE "loyalty_campaigns" SET "scans" = "scans" + 1 WHERE "id" = ${campaign.id} AND "organizationId" = ${orgId}`
  const [channel, player] = await Promise.all([phase === "open" ? codeChannel(orgId) : null, playerOf(orgId, campaign.id, input.session, now)])
  return {
    company: organization.name,
    campaign: campaign.name,
    locale: organization.locale,
    phase,
    startsOn: campaign.startsOn,
    endsOn: campaign.endsOn,
    collectUntil: campaign.collectUntil,
    collectNote: campaign.collectNote,
    minItems: campaign.minItems,
    dailyReceipts: campaign.dailyReceipts,
    products: campaign.products.map((product) => product.name),
    prizes: campaign.prizes.filter((prize) => prize.chance > 0).map((prize) => prize.name),
    store: campaign.stores.find((store) => store.id === input.storeId)?.name ?? null,
    channel: channel?.kind ?? null,
    me: player ? await playerView(orgId, campaign, player, today) : null,
  }
}

async function playerView(orgId: string, campaign: CampaignRow, player: PlayerRow, today: string): Promise<ShopperOffer["me"]> {
  const entries: EntryRow[] = await prisma.loyaltyCampaignEntry.findMany({
    where: { organizationId: orgId, campaignId: campaign.id, playerId: player.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
  })
  return {
    phone: maskSignerPhone(softDecryptForTenantBound(orgId, PLAYERS_TABLE, "phone", player.phone)),
    usedToday: entries.filter((entry) => entry.sentOn === today && entry.status !== "rejected").length,
    entries: entries.map((entry) => shopperEntry(entry, campaign, (text) => productOfLine(text, campaign.products) !== null)),
  }
}

/* ---------- the number and its code ---------- */

interface CodeRow {
  id: string
  codeHash: string | null
  codeExpiresAt: Date | null
  codeSentAt: Date | null
  codeAttempts: number
  codeSendCount: number
  codeWindowStartedAt: Date | null
}

async function lockPlayer(tx: Tx, orgId: string, campaignId: string, phoneKey: string): Promise<CodeRow | null> {
  const rows = await tx.$queryRaw<CodeRow[]>`
    SELECT "id", "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
    FROM "loyalty_campaign_players"
    WHERE "organizationId" = ${orgId} AND "campaignId" = ${campaignId} AND "phoneKey" = ${phoneKey} FOR UPDATE`
  return rows[0] ?? null
}

export type CodeOutcome =
  | { kind: "gone" | "closed" | "bad_phone" | "unavailable" | "busy" }
  | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number; sentTo: string }
  | { kind: "not_sent"; noWhatsApp: boolean }
  | { kind: "sent"; sentTo: string; resendInSeconds: number }

export async function requestCampaignCode(
  orgId: string,
  input: { campaignId: string; storeId: string | null; phone: unknown; locale: JoinLocale | null },
  now: Date = new Date(),
): Promise<CodeOutcome> {
  const campaign = await readCampaign(orgId, input.campaignId)
  if (!campaign) return { kind: "gone" }
  const organization = await organizationFacts(orgId)
  const phase = phaseOf(campaign, dayInZone(now, organization.timeZone))
  if (!phase) return { kind: "gone" }
  // A finished campaign still lets a winner back to their code.
  if (phase === "soon") return { kind: "closed" }
  const phone = signerPhone(input.phone, organization.countryCode)
  if (!phone) return { kind: "bad_phone" }
  const secret = joinSecret()
  const channel = await codeChannel(orgId)
  if (!secret || !channel) return { kind: "unavailable" }

  const phoneKey = campaignPhoneKey(secret, campaign.id, phone)
  if (phase !== "open") {
    const known: number = await prisma.loyaltyCampaignPlayer.count({ where: { organizationId: orgId, campaignId: campaign.id, phoneKey, verifiedAt: { not: null } } })
    if (known === 0) return { kind: "closed" }
  }
  const storeId = campaign.stores.some((store) => store.id === input.storeId) ? input.storeId : null
  const claim = await prisma.$transaction(async (tx: Tx) => {
    const sent = await tx.loyaltyCampaignPlayer.aggregate({
      where: { organizationId: orgId, codeWindowStartedAt: { gte: new Date(now.getTime() - 60 * 60_000) } },
      _sum: { codeSendCount: true },
    })
    if ((sent._sum.codeSendCount ?? 0) >= CODES_PER_ORG_PER_HOUR) return { kind: "busy" } as const
    await tx.loyaltyCampaignPlayer.createMany({
      data: [{ organizationId: orgId, campaignId: campaign.id, phoneKey, phone: encryptForTenantBound(orgId, PLAYERS_TABLE, "phone", phone), storeId }],
      skipDuplicates: true,
    })
    const row = (await lockPlayer(tx, orgId, campaign.id, phoneKey))!
    const decision = joinCodeSendDecision(row, now)
    if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
    const code = newJoinCode()
    await tx.loyaltyCampaignPlayer.updateMany({
      where: { id: row.id, organizationId: orgId },
      data: {
        codeHash: campaignCodeHash(secret, row.id, code),
        codeExpiresAt: new Date(now.getTime() + JOIN_CODE_TTL_MS),
        codeSentAt: now,
        codeAttempts: 0,
        codeSendCount: decision.sendCount,
        codeWindowStartedAt: decision.windowStartedAt,
      },
    })
    return { kind: "claimed", code, id: row.id } as const
  })
  if (claim.kind === "busy") return { kind: "busy" }
  if (claim.kind === "refused") return { ...claim, sentTo: maskSignerPhone(phone) }

  const language = input.locale ?? organization.locale
  const sent = channel.kind === "sms"
    ? await sendSms({ to: phone, message: SMS_CODE[language](claim.code, campaign.name), organizationId: orgId }).then((answer) => ({ ok: answer.success, noWhatsApp: false }), () => ({ ok: false, noWhatsApp: false }))
    : await sendSigningCode(channel.sender, { to: phone, code: claim.code, language }).then(
        // Meta 131026: the number has no WhatsApp.
        (answer) => ({ ok: answer.status === "sent", noWhatsApp: answer.status === "failed" && answer.reason === "meta_131026" }),
        () => ({ ok: false, noWhatsApp: false }),
      )
  if (!sent.ok) {
    // The code never left, so it must not stay valid; `codeSentAt` stays, the number is not tried again for a minute.
    await prisma.loyaltyCampaignPlayer.updateMany({ where: { id: claim.id, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null } }).catch(() => {})
    return { kind: "not_sent", noWhatsApp: sent.noWhatsApp }
  }
  return { kind: "sent", sentTo: maskSignerPhone(phone), resendInSeconds: Math.round(SIGNING_CODE_RESEND_MS / 1000) }
}

export type ConfirmOutcome =
  | { kind: "gone" | "bad_phone" | "unavailable" }
  | { kind: "code"; reason: "none" | "expired" | "locked" | "wrong"; attemptsLeft?: number }
  | { kind: "in"; session: string }

export async function confirmCampaignCode(
  orgId: string,
  input: { campaignId: string; phone: unknown; code: string; deviceKey: string },
  now: Date = new Date(),
): Promise<ConfirmOutcome> {
  const campaign = await readCampaign(orgId, input.campaignId)
  if (!campaign || campaign.status === "draft") return { kind: "gone" }
  const organization = await organizationFacts(orgId)
  const phone = signerPhone(input.phone, organization.countryCode)
  if (!phone) return { kind: "bad_phone" }
  const secret = joinSecret()
  if (!secret) return { kind: "unavailable" }
  const phoneKey = campaignPhoneKey(secret, campaign.id, phone)
  const settled = await prisma.$transaction(async (tx: Tx) => {
    const row = await lockPlayer(tx, orgId, campaign.id, phoneKey)
    if (!row) return { kind: "code", reason: "none" } as const
    const check = checkJoinCode(row, campaignCodeHash(secret, row.id, input.code), now)
    if (!check.ok) {
      if (check.reason !== "wrong") return { kind: "code", reason: check.reason } as const
      await tx.loyaltyCampaignPlayer.updateMany({ where: { id: row.id, organizationId: orgId }, data: { codeAttempts: { increment: 1 } } })
      return { kind: "code", reason: "wrong", attemptsLeft: check.attemptsLeft } as const
    }
    await tx.loyaltyCampaignPlayer.updateMany({ where: { id: row.id, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null, codeAttempts: 0, deviceKey: input.deviceKey } })
    // The day a number first took part is kept through every later sign-in.
    await tx.loyaltyCampaignPlayer.updateMany({ where: { id: row.id, organizationId: orgId, verifiedAt: null }, data: { verifiedAt: now } })
    return { kind: "player", id: row.id } as const
  })
  if (settled.kind === "code") return settled
  const session = playerToken(campaign.id, settled.id, now)
  return session ? { kind: "in", session } : { kind: "unavailable" }
}

/* ---------- the receipt ---------- */

export type ReceiptOutcome =
  | { kind: "gone" | "closed" | "signed_out" | "limit" }
  | { kind: "entry"; entry: ShopperEntry; usedToday: number }

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

export async function submitReceipt(
  orgId: string,
  input: { campaignId: string; storeId: string | null; session: string | null; bytes: Buffer; type: ReceiptPhotoType },
  now: Date = new Date(),
): Promise<ReceiptOutcome> {
  const campaign = await readCampaign(orgId, input.campaignId)
  if (!campaign) return { kind: "gone" }
  const player = await playerOf(orgId, campaign.id, input.session, now)
  if (!player) return { kind: "signed_out" }
  const { timeZone } = await organizationFacts(orgId)
  const today = dayInZone(now, timeZone)
  if (phaseOf(campaign, today) !== "open") return { kind: "closed" }

  const photoHash = createHash("sha256").update(input.bytes).digest("hex")
  const photo = await storeReceiptPhoto(orgId, input.bytes, input.type)
  // The receipt stands in the queue before it is read: a reader that never answers leaves it to a person.
  const entryId: string | null = await prisma.$transaction(async (tx: Tx) => {
    const held = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "loyalty_campaign_players" WHERE "id" = ${player.id} AND "organizationId" = ${orgId} FOR UPDATE`
    if (held.length === 0) return null
    const sent = (await tx.loyaltyCampaignEntry.findMany({
      where: { organizationId: orgId, campaignId: campaign.id, playerId: player.id, sentOn: today },
      select: { status: true },
    })) as Array<{ status: string }>
    if (sent.length >= photosPerDay(campaign.dailyReceipts) || sent.filter((row) => row.status !== "rejected").length >= campaign.dailyReceipts) return null
    const storeId = campaign.stores.some((store) => store.id === input.storeId) ? input.storeId : null
    const row = await tx.loyaltyCampaignEntry.create({
      data: { organizationId: orgId, campaignId: campaign.id, playerId: player.id, storeId, photo, photoHash, reason: "not_read", sentOn: today, createdAt: now },
      select: { id: true },
    })
    return row.id
  })
  if (!entryId) {
    await removeReceiptPhoto(orgId, photo).catch(() => {})
    return { kind: "limit" }
  }
  // The very same picture was already sent: the model is not paid to read it again.
  const samePhoto: number = await prisma.loyaltyCampaignEntry.count({
    where: { organizationId: orgId, campaignId: campaign.id, photoHash, id: { not: entryId }, OR: [{ status: { in: ["approved", "review"] } }, { status: "rejected", reason: "fake" }] },
  })
  const read = samePhoto > 0 ? null : await readReceipt(orgId, { bytes: input.bytes, type: input.type }, campaign.products, today).catch((error) => {
    console.warn("[loyalty/campaign] receipt not read", error instanceof Error ? error.name : typeof error)
    return null
  })
  await settleReceipt(orgId, { campaignId: campaign.id, entryId, read, samePhoto: samePhoto > 0, deviceKey: player.deviceKey, today }, now)
  const [entry, me] = await Promise.all([
    prisma.loyaltyCampaignEntry.findFirst({ where: { id: entryId, organizationId: orgId } }) as Promise<EntryRow | null>,
    playerView(orgId, campaign, player, today),
  ])
  const shown = me?.entries.find((row) => row.id === entry?.id)
  return shown ? { kind: "entry", entry: shown, usedToday: me!.usedToday } : { kind: "gone" }
}

/** Receipts that count as used: accepted, waiting for a person, or refused as a fake. */
const USED = { OR: [{ status: { in: ["approved", "review"] } }, { status: "rejected", reason: "fake" }] }

/** Is there another entry of this very receipt? Read inside the lock. */
export async function receiptUsed(tx: Tx, orgId: string, campaignId: string, entryId: string, read: ReceiptRead | null): Promise<boolean> {
  if (!read) return false
  const fingerprint = receiptFingerprint(read)
  if (!fingerprint && !(read.day && read.total)) return false
  const near = (await tx.loyaltyCampaignEntry.findMany({
    where: {
      organizationId: orgId,
      campaignId,
      id: { not: entryId },
      AND: [
        USED,
        {
          OR: [
            ...(fingerprint ? [{ fingerprint }] : []),
            ...(read.day && read.total ? [{ AND: [{ read: { path: ["day"], equals: read.day } }, { read: { path: ["total"], equals: read.total } }] }] : []),
          ],
        },
      ],
    },
    select: { read: true },
    take: 200,
  })) as unknown as Array<{ read: ReceiptRead | null }>
  return near.some((row) => row.read !== null && sameReceipt(row.read, read))
}

async function settleReceipt(
  orgId: string,
  input: { campaignId: string; entryId: string; read: ReceiptRead | null; samePhoto: boolean; deviceKey: string | null; today: string },
  now: Date,
): Promise<void> {
  await prisma.$transaction(async (tx: Tx) => {
    const campaign = await lockCampaign(tx, orgId, input.campaignId)
    if (!campaign) return
    const used = input.samePhoto || (await receiptUsed(tx, orgId, campaign.id, input.entryId, input.read))
    const numbers = input.deviceKey
      ? await tx.loyaltyCampaignPlayer.count({ where: { organizationId: orgId, campaignId: campaign.id, deviceKey: input.deviceKey, verifiedAt: { not: null } } })
      : 0
    const verdict = judgeReceipt({ read: input.read, rules: campaign, today: input.today, used, manyNumbers: numbers >= NUMBERS_PER_DEVICE })
    // Only while nobody has decided it: a person may have been quicker than the reader.
    await tx.loyaltyCampaignEntry.updateMany({
      where: { id: input.entryId, organizationId: orgId, status: "review", readAt: null, reviewedAt: null },
      data: {
        status: verdict.status,
        reason: verdict.reason,
        checks: asJson(verdict.checks),
        readAt: now,
        ...(input.read ? { read: asJson(input.read), fingerprint: receiptFingerprint(input.read) } : {}),
      },
    })
  }, { timeout: 15_000 })
}

/* ---------- the box ---------- */

export type DrawOutcome = { kind: "gone" | "signed_out" | "not_ready" } | { kind: "drawn"; entry: ShopperEntry }

export async function openBox(
  orgId: string,
  input: { campaignId: string; session: string | null; entryId: unknown },
  now: Date = new Date(),
): Promise<DrawOutcome> {
  const known = await readCampaign(orgId, input.campaignId)
  if (!known) return { kind: "gone" }
  const player = await playerOf(orgId, known.id, input.session, now)
  if (!player) return { kind: "signed_out" }
  if (typeof input.entryId !== "string") return { kind: "not_ready" }
  const entryId = input.entryId
  const { timeZone } = await organizationFacts(orgId)
  const today = dayInZone(now, timeZone)
  const drawn = await prisma.$transaction(async (tx: Tx) => {
    const campaign = await lockCampaign(tx, orgId, known.id)
    const entry = (await tx.loyaltyCampaignEntry.findFirst({ where: { id: entryId, organizationId: orgId, campaignId: known.id, playerId: player.id } })) as unknown as EntryRow | null
    if (!campaign || !entry || entry.status !== "approved") return null
    // Opened already: the box holds what it held.
    if (entry.result) return { campaign, entry }
    const wins = (await tx.loyaltyCampaignEntry.groupBy({
      by: ["prizeId", "drawnOn"],
      where: { organizationId: orgId, campaignId: campaign.id, result: "won" },
      _count: { _all: true },
    })) as unknown as Array<{ prizeId: string; drawnOn: string; _count: { _all: number } }>
    const inAll = new Map<string, number>()
    const wonToday = new Map<string, number>()
    for (const row of wins) {
      inAll.set(row.prizeId, (inAll.get(row.prizeId) ?? 0) + row._count._all)
      if (row.drawnOn === today) wonToday.set(row.prizeId, row._count._all)
    }
    const prize = prizeOfRoll(campaign.prizes, { inAll, today: wonToday }, newRoll())
    let code: string | null = null
    while (prize && !code) {
      const next = newPrizeCode()
      if ((await tx.loyaltyCampaignEntry.count({ where: { organizationId: orgId, prizeCode: next } })) === 0) code = next
    }
    const data = { result: prize ? "won" : "lost", prizeId: prize?.id ?? null, prizeCode: code, drawnOn: today }
    await tx.loyaltyCampaignEntry.updateMany({ where: { id: entry.id, organizationId: orgId, result: null }, data })
    if (prize) await logAudit(orgId, "prize_won", CAMPAIGN_ENTITY, campaign.id, campaign.name, { newValue: { entryId: entry.id, prize: prize.name } }, tx)
    return { campaign, entry: { ...entry, ...data } as EntryRow }
  }, { timeout: 15_000 })
  return drawn ? { kind: "drawn", entry: shopperEntry(drawn.entry, drawn.campaign, () => false) } : { kind: "not_ready" }
}

export const newDeviceKey = (): string => randomBytes(16).toString("hex")
