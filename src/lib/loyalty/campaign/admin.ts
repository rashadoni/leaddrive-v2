/**
 * Receipt campaigns — the staff's side (/loyalty/campaigns). A campaign's rules
 * are free while it is a draft; once it has started, a change is proposed by
 * one person and applied by another (the database refuses any other way), and
 * every decision is written to the audit log with the person's name.
 */
import { Prisma } from "@prisma/client"
import QRCode from "qrcode"
import { prisma, logAudit } from "@/lib/prisma"
import { softDecryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { formatSignerPhone, maskSignerPhone } from "@/lib/esign/signer-contact"
import type { SheetSpec } from "@/lib/export/tabular"
import { isSmsConfigured, sendSms } from "@/lib/sms"
import type { JoinLocale } from "@/lib/loyalty/self-join"
import { receiptFingerprint, type RejectReason } from "./check"
import { readPrizeCode } from "./draw"
import { whoseLine } from "./prices"
import { receiptLines } from "./prices-store"
import {
  belowWon,
  dayInZone,
  productOfLine,
  readCampaignName,
  readCampaignRules,
  readCollectNote,
  readStores,
  rulesChanges,
  type CampaignRules,
  type CampaignStore,
  type RulesChange,
  type RulesProblem,
} from "./rules"
import { CAMPAIGN_ENTITY, PLAYERS_TABLE, lockCampaign, organizationFacts, phaseOf, readCampaign, receiptUsed, type CampaignPhase, type CampaignRow, type EntryRow, type Tx } from "./store"
import { campaignToken, campaignUrl } from "./tokens"

export interface StaffActor {
  userId: string
  /** loyalty write: rules, receipts, approvals. */
  mayManage: boolean
  /** The till's people: they hand prizes over. */
  mayHand: boolean
}

interface PendingChange {
  by: string
  at: string
  rules: CampaignRules
}

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
const rulesOf = (campaign: CampaignRow): CampaignRules => ({
  startsOn: campaign.startsOn,
  endsOn: campaign.endsOn,
  collectUntil: campaign.collectUntil,
  minItems: campaign.minItems,
  dailyReceipts: campaign.dailyReceipts,
  products: campaign.products,
  prizes: campaign.prizes,
})
const rulesData = (rules: CampaignRules) => ({ ...rules, products: asJson(rules.products), prizes: asJson(rules.prizes) })
const pendingOf = (campaign: CampaignRow): PendingChange | null => (campaign.pending && typeof campaign.pending === "object" ? (campaign.pending as PendingChange) : null)

async function wonByPrize(db: Tx | typeof prisma, orgId: string, campaignId: string): Promise<Map<string, number>> {
  const rows = (await db.loyaltyCampaignEntry.groupBy({ by: ["prizeId"], where: { organizationId: orgId, campaignId, result: "won" }, _count: { _all: true } })) as unknown as Array<{ prizeId: string; _count: { _all: number } }>
  return new Map(rows.map((row) => [row.prizeId, row._count._all]))
}

/* ---------- the list, and one campaign ---------- */

/**
 * The day a campaign that is over stopped taking receipts: the day a person
 * finished it, else its own last day. The planned dates stay in the rules, and
 * a campaign finished yesterday must not look as if it ran until them.
 */
export interface CampaignEnd {
  /** Null — finished by a person, and the journal no longer keeps the day. */
  on: string | null
  /** Finished before its last day, and by whom. */
  early: boolean
  by: string | null
}

type Finish = { at: Date; userId: string | null }

async function finishesOf(orgId: string, campaigns: CampaignRow[]): Promise<Map<string, Finish>> {
  const ids = campaigns.filter((row) => row.status === "finished").map((row) => row.id)
  if (ids.length === 0) return new Map()
  const rows: Array<{ entityId: string; createdAt: Date; userId: string | null }> = await prisma.auditLog.findMany({
    where: { organizationId: orgId, entityType: CAMPAIGN_ENTITY, action: "finish", entityId: { in: ids } },
    select: { entityId: true, createdAt: true, userId: true },
  })
  return new Map(rows.map((row) => [row.entityId, { at: row.createdAt, userId: row.userId }]))
}

function endOf(campaign: CampaignRow, phase: CampaignPhase | null, finish: Finish | undefined, timeZone: string, nameOf: (id: string) => string | null = () => null): CampaignEnd | null {
  if (phase !== "over") return null
  if (campaign.status !== "finished") return { on: campaign.endsOn, early: false, by: null }
  if (!finish) return { on: null, early: false, by: null }
  const day = dayInZone(finish.at, timeZone)
  return day < campaign.endsOn ? { on: day, early: true, by: finish.userId ? nameOf(finish.userId) : null } : { on: campaign.endsOn, early: false, by: null }
}

export interface CampaignListRow {
  id: string
  name: string
  status: CampaignRow["status"]
  phase: CampaignPhase | null
  startsOn: string
  endsOn: string
  ended: CampaignEnd | null
  receipts: number
  review: number
  won: number
}

export async function listCampaigns(orgId: string, now: Date = new Date()): Promise<CampaignListRow[]> {
  const [rows, counts, organization] = await Promise.all([
    prisma.loyaltyCampaign.findMany({ where: { organizationId: orgId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100 }) as Promise<CampaignRow[]>,
    prisma.loyaltyCampaignEntry.groupBy({ by: ["campaignId", "status", "result"], where: { organizationId: orgId }, _count: { _all: true } }) as unknown as Promise<Array<{ campaignId: string; status: string; result: string | null; _count: { _all: number } }>>,
    organizationFacts(orgId),
  ])
  const today = dayInZone(now, organization.timeZone)
  const finishes = await finishesOf(orgId, rows)
  return rows.map((row) => {
    const own = counts.filter((count) => count.campaignId === row.id)
    const sum = (test: (count: (typeof own)[number]) => boolean) => own.filter(test).reduce((total, count) => total + count._count._all, 0)
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      phase: phaseOf(row, today),
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      ended: endOf(row, phaseOf(row, today), finishes.get(row.id), organization.timeZone),
      receipts: sum(() => true),
      review: sum((count) => count.status === "review"),
      won: sum((count) => count.result === "won"),
    }
  })
}

export interface CampaignFigures {
  scans: number
  players: number
  senders: number
  accepted: number
  winners: number
  receipts: { all: number; approved: number; rejected: number; review: number }
  reasons: Array<{ reason: string; count: number }>
  won: number
  handed: number
  days: Array<{ day: string; count: number }>
  prizes: Array<{ id: string; won: number; handed: number; today: number }>
}

export interface CampaignState {
  id: string
  name: string
  status: CampaignRow["status"]
  phase: CampaignPhase | null
  ended: CampaignEnd | null
  today: string
  rules: CampaignRules
  /** `url` and `qr` are for printing: a campaign that is over has none, only the page a winner returns to. */
  stores: Array<CampaignStore & { url: string | null }>
  url: string | null
  qr: string | null
  collectNote: string
  /** A change of the rules not in effect yet: what it alters, and the rules as they would stand. */
  pending: { byName: string; mine: boolean; at: string; changes: RulesChange[]; rules: CampaignRules } | null
  figures: CampaignFigures
  log: Array<{ at: string; action: string; who: string | null; detail: Record<string, unknown> | null }>
  mayManage: boolean
  mayHand: boolean
}

async function peopleNames(orgId: string, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (wanted.length === 0) return new Map()
  const rows: Array<{ id: string; name: string | null; email: string }> = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, name: true, email: true } })
  return new Map(rows.map((row) => [row.id, row.name || row.email]))
}

async function campaignFigures(orgId: string, campaign: CampaignRow, today: string): Promise<CampaignFigures> {
  const where = { organizationId: orgId, campaignId: campaign.id }
  const [players, statuses, results, days, people] = await Promise.all([
    prisma.loyaltyCampaignPlayer.count({ where: { ...where, verifiedAt: { not: null } } }) as Promise<number>,
    prisma.loyaltyCampaignEntry.groupBy({ by: ["status", "reason"], where, _count: { _all: true } }) as unknown as Promise<Array<{ status: string; reason: string | null; _count: { _all: number } }>>,
    prisma.$queryRaw<Array<{ prizeId: string; won: bigint; handed: bigint; today: bigint }>>`
      SELECT "prizeId", COUNT(*) AS "won", COUNT("handedAt") AS "handed", COUNT(*) FILTER (WHERE "drawnOn" = ${today}) AS "today"
      FROM "loyalty_campaign_entries" WHERE "organizationId" = ${orgId} AND "campaignId" = ${campaign.id} AND "result" = 'won' GROUP BY "prizeId"`,
    prisma.loyaltyCampaignEntry.groupBy({ by: ["sentOn"], where, _count: { _all: true }, orderBy: { sentOn: "desc" }, take: 31 }) as unknown as Promise<Array<{ sentOn: string; _count: { _all: number } }>>,
    prisma.$queryRaw<Array<{ senders: bigint; accepted: bigint; winners: bigint }>>`
      SELECT COUNT(DISTINCT "playerId") AS "senders",
        COUNT(DISTINCT "playerId") FILTER (WHERE "status" = 'approved') AS "accepted",
        COUNT(DISTINCT "playerId") FILTER (WHERE "result" = 'won') AS "winners"
      FROM "loyalty_campaign_entries" WHERE "organizationId" = ${orgId} AND "campaignId" = ${campaign.id}`,
  ])
  const count = (status: string) => statuses.filter((row) => row.status === status).reduce((sum, row) => sum + row._count._all, 0)
  const wins = results as Array<{ prizeId: string; won: bigint; handed: bigint; today: bigint }>
  const prizes = wins.map((row) => ({ id: row.prizeId, won: Number(row.won), handed: Number(row.handed), today: Number(row.today) }))
  return {
    scans: campaign.scans,
    players,
    senders: Number(people[0]?.senders ?? 0),
    accepted: Number(people[0]?.accepted ?? 0),
    winners: Number(people[0]?.winners ?? 0),
    receipts: { all: count("approved") + count("rejected") + count("review"), approved: count("approved"), rejected: count("rejected"), review: count("review") },
    reasons: statuses.filter((row) => row.status === "rejected" && row.reason).map((row) => ({ reason: row.reason!, count: row._count._all })).sort((a, b) => b.count - a.count),
    won: prizes.reduce((sum, prize) => sum + prize.won, 0),
    handed: prizes.reduce((sum, prize) => sum + prize.handed, 0),
    days: days.map((row) => ({ day: row.sentOn, count: row._count._all })).reverse(),
    prizes,
  }
}

export async function campaignState(orgId: string, id: string, actor: StaffActor, now: Date = new Date()): Promise<CampaignState | null> {
  const campaign = await readCampaign(orgId, id)
  if (!campaign) return null
  const { timeZone } = await organizationFacts(orgId)
  const today = dayInZone(now, timeZone)
  const phase = phaseOf(campaign, today)
  const pending = pendingOf(campaign)
  const [figures, finishes, log] = await Promise.all([
    campaignFigures(orgId, campaign, today),
    finishesOf(orgId, [campaign]),
    prisma.auditLog.findMany({ where: { organizationId: orgId, entityType: CAMPAIGN_ENTITY, entityId: id }, orderBy: { createdAt: "desc" }, take: 60, select: { createdAt: true, action: true, userId: true, newValue: true } }) as Promise<Array<{ createdAt: Date; action: string; userId: string | null; newValue: unknown }>>,
  ])
  const names = await peopleNames(orgId, [pending?.by, finishes.get(id)?.userId, ...log.map((row) => row.userId)])
  const token = campaignToken(orgId, id, null)
  const url = token ? campaignUrl(token) : null
  return {
    id,
    name: campaign.name,
    status: campaign.status,
    phase,
    ended: endOf(campaign, phase, finishes.get(id), timeZone, (userId) => names.get(userId) ?? null),
    today,
    rules: rulesOf(campaign),
    stores: campaign.stores.map((store) => {
      const own = phase === "over" ? null : campaignToken(orgId, id, store.id)
      return { ...store, url: own ? campaignUrl(own) : null }
    }),
    url,
    qr: url && phase !== "over" ? await QRCode.toDataURL(url, { margin: 2, width: 480 }).catch(() => null) : null,
    collectNote: campaign.collectNote ?? "",
    pending: pending ? { byName: names.get(pending.by) ?? "—", mine: pending.by === actor.userId, at: pending.at, changes: rulesChanges(rulesOf(campaign), pending.rules), rules: pending.rules } : null,
    figures,
    log: log.map((row) => ({ at: row.createdAt.toISOString(), action: row.action, who: row.userId ? (names.get(row.userId) ?? null) : null, detail: row.newValue && typeof row.newValue === "object" ? (row.newValue as Record<string, unknown>) : null })),
    mayManage: actor.mayManage,
    mayHand: actor.mayHand,
  }
}

/** The printed QR of a store, or the campaign's common one; none once the campaign is over — it would only be hung to refuse people. */
export async function campaignQrPng(orgId: string, id: string, storeId: string | null, now: Date = new Date()): Promise<{ name: string; bytes: Buffer } | null> {
  const campaign = await readCampaign(orgId, id)
  const store = storeId ? campaign?.stores.find((row) => row.id === storeId) : null
  if (!campaign || (storeId && !store)) return null
  if (phaseOf(campaign, dayInZone(now, (await organizationFacts(orgId)).timeZone)) === "over") return null
  const token = campaignToken(orgId, id, storeId)
  return token ? { name: store?.name ?? campaign.name, bytes: await QRCode.toBuffer(campaignUrl(token), { margin: 2, width: 1024, type: "png" }) } : null
}

/* ---------- making and changing ---------- */

export type SaveOutcome =
  | { kind: "gone" | "name" | "nothing" | "finished" }
  | { kind: "problem"; problem: RulesProblem; row?: number }
  | { kind: "below_won"; prize: string }
  | { kind: "saved" | "proposed"; id: string }

export async function createCampaign(orgId: string, actor: StaffActor, body: Record<string, unknown>): Promise<SaveOutcome> {
  const name = readCampaignName(body.name)
  if (!name) return { kind: "name" }
  const read = readCampaignRules(body)
  if (!read.ok) return { kind: "problem", problem: read.problem, row: read.row }
  const stores = readStores(body.stores)
  if (!stores) return { kind: "problem", problem: "stores" }
  const row: { id: string } = await prisma.$transaction(async (tx: Tx) => {
    const made = await tx.loyaltyCampaign.create({
      data: { organizationId: orgId, name, ...rulesData(read.rules), stores: asJson(stores), collectNote: readCollectNote(body.collectNote), createdBy: actor.userId },
      select: { id: true },
    })
    await logAudit(orgId, "create", CAMPAIGN_ENTITY, made.id, name, { userId: actor.userId }, tx)
    return made
  })
  return { kind: "saved", id: row.id }
}

export async function saveCampaign(orgId: string, id: string, actor: StaffActor, body: Record<string, unknown>, now: Date = new Date()): Promise<SaveOutcome> {
  const name = readCampaignName(body.name)
  if (!name) return { kind: "name" }
  const read = readCampaignRules(body)
  if (!read.ok) return { kind: "problem", problem: read.problem, row: read.row }
  const stores = readStores(body.stores)
  if (!stores) return { kind: "problem", problem: "stores" }
  const collectNote = readCollectNote(body.collectNote)
  return prisma.$transaction(async (tx: Tx): Promise<SaveOutcome> => {
    const campaign = await lockCampaign(tx, orgId, id)
    if (!campaign) return { kind: "gone" }
    if (campaign.status === "finished") return { kind: "finished" }
    const changes = rulesChanges(rulesOf(campaign), read.rules)
    const own = campaign.name !== name || (campaign.collectNote ?? null) !== collectNote || JSON.stringify(campaign.stores) !== JSON.stringify(stores)
    const waiting = pendingOf(campaign)
    // The form goes on from the change that waits. Sent back as it is, with a new name, it stays its author's: whoever
    // renames the campaign must still be able to approve it. The old rules put back by hand withdraw it.
    const same = waiting !== null && rulesChanges(waiting.rules, read.rules).length === 0
    const undone = waiting !== null && changes.length === 0
    if (!own && !undone && (changes.length === 0 || same)) return { kind: "nothing" }
    const low = belowWon(read.rules.prizes, await wonByPrize(tx, orgId, id))
    if (low) return { kind: "below_won", prize: campaign.prizes.find((prize) => prize.id === low)?.name ?? "" }
    const started = campaign.startedAt !== null
    const proposal: PendingChange | null = started && changes.length > 0 && !same ? { by: actor.userId, at: now.toISOString(), rules: read.rules } : null
    await tx.loyaltyCampaign.updateMany({
      where: { id, organizationId: orgId },
      data: { name, collectNote, stores: asJson(stores), ...(started ? {} : rulesData(read.rules)), ...(proposal ? { pending: asJson(proposal) } : undone ? { pending: Prisma.DbNull } : {}) },
    })
    if (own || !started) await logAudit(orgId, "update", CAMPAIGN_ENTITY, id, name, { userId: actor.userId }, tx)
    if (undone) await logAudit(orgId, "withdraw_change", CAMPAIGN_ENTITY, id, name, { userId: actor.userId }, tx)
    if (proposal) await logAudit(orgId, "propose", CAMPAIGN_ENTITY, id, name, { userId: actor.userId, newValue: { changes } }, tx)
    return { kind: proposal ? "proposed" : "saved", id }
  })
}

export const CAMPAIGN_ACTIONS = ["start", "pause", "resume", "finish", "approve_change", "withdraw_change", "delete"] as const
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number]
export type ActionOutcome = { kind: "gone" | "done" | "wrong_state" | "over" | "own_change" | "no_change" } | { kind: "below_won"; prize: string }

export async function actOnCampaign(orgId: string, id: string, actor: StaffActor, action: CampaignAction, now: Date = new Date()): Promise<ActionOutcome> {
  const { timeZone } = await organizationFacts(orgId)
  const today = dayInZone(now, timeZone)
  return prisma.$transaction(async (tx: Tx): Promise<ActionOutcome> => {
    const campaign = await lockCampaign(tx, orgId, id)
    if (!campaign) return { kind: "gone" }
    const where = { id, organizationId: orgId }
    const write = async (data: Prisma.LoyaltyCampaignUpdateManyMutationInput, detail?: unknown): Promise<ActionOutcome> => {
      await tx.loyaltyCampaign.updateMany({ where, data })
      await logAudit(orgId, action, CAMPAIGN_ENTITY, id, campaign.name, { userId: actor.userId, newValue: detail }, tx)
      return { kind: "done" }
    }
    switch (action) {
      case "start":
        if (campaign.status !== "draft") return { kind: "wrong_state" }
        if (today > campaign.endsOn) return { kind: "over" }
        return write({ status: "active", startedAt: now })
      case "pause":
        return campaign.status === "active" ? write({ status: "paused" }) : { kind: "wrong_state" }
      case "resume":
        return campaign.status === "paused" ? write({ status: "active" }) : { kind: "wrong_state" }
      case "finish":
        return campaign.status === "active" || campaign.status === "paused" ? write({ status: "finished" }) : { kind: "wrong_state" }
      case "delete": {
        // Only a campaign nobody has seen: a started one keeps its receipts and prizes.
        if (campaign.startedAt) return { kind: "wrong_state" }
        await tx.loyaltyCampaign.deleteMany({ where })
        await logAudit(orgId, "delete", CAMPAIGN_ENTITY, id, campaign.name, { userId: actor.userId }, tx)
        return { kind: "done" }
      }
      case "withdraw_change":
        return pendingOf(campaign) ? write({ pending: Prisma.DbNull }) : { kind: "no_change" }
      case "approve_change": {
        const pending = pendingOf(campaign)
        if (!pending) return { kind: "no_change" }
        if (pending.by === actor.userId) return { kind: "own_change" }
        const low = belowWon(pending.rules.prizes, await wonByPrize(tx, orgId, id))
        if (low) return { kind: "below_won", prize: campaign.prizes.find((prize) => prize.id === low)?.name ?? "" }
        return write({ ...rulesData(pending.rules), pending: Prisma.DbNull }, { changes: rulesChanges(rulesOf(campaign), pending.rules), proposedBy: pending.by })
      }
    }
  })
}

/* ---------- receipts ---------- */

export const ENTRY_FILTERS = ["review", "all", "approved", "rejected", "winners"] as const
export type EntryFilter = (typeof ENTRY_FILTERS)[number]
const PAGE = 40

export interface StaffEntry {
  id: string
  at: string
  phone: string
  store: string | null
  status: EntryRow["status"]
  reason: string | null
  hasPhoto: boolean
  read: { day: string | null; time: string | null; number: string | null; fiscalId: string | null; total: string | null; store: string | null; address: string | null; items: Array<{ text: string; quantity: number; price: string | null; product: string | null; doubtful: boolean }> } | null
  checks: EntryRow["checks"]
  reviewedBy: string | null
  reviewedAt: string | null
  result: EntryRow["result"]
  prize: string | null
  code: string | null
  handedAt: string | null
  handedBy: string | null
}

async function staffEntries(orgId: string, campaign: CampaignRow, rows: EntryRow[], full = false): Promise<StaffEntry[]> {
  const players: Array<{ id: string; phone: string }> = rows.length
    ? await prisma.loyaltyCampaignPlayer.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.map((row) => row.playerId))] } }, select: { id: true, phone: true } })
    : []
  const phones = new Map(players.map((row) => [row.id, softDecryptForTenantBound(orgId, PLAYERS_TABLE, "phone", row.phone)]))
  const names = await peopleNames(orgId, rows.flatMap((row) => [row.reviewedBy, row.handedBy]))
  return rows.map((row) => {
    const phone = phones.get(row.playerId) ?? null
    return {
      id: row.id,
      at: row.createdAt.toISOString(),
      phone: full ? formatSignerPhone(phone) : maskSignerPhone(phone),
      store: campaign.stores.find((store) => store.id === row.storeId)?.name ?? null,
      status: row.status,
      reason: row.reason,
      hasPhoto: Boolean(row.photo),
      read: row.read
        ? {
            day: row.read.day,
            time: row.read.time,
            number: row.read.number,
            fiscalId: row.read.fiscalId,
            total: row.read.total,
            store: row.read.store,
            address: row.read.address ?? null,
            items: row.read.items.slice(0, 60).map((item) => {
              const id = productOfLine(item.text, campaign.products)
              return { text: item.text, quantity: item.quantity, price: item.price ?? null, product: campaign.products.find((product) => product.id === id)?.name ?? null, doubtful: !id && item.guess > 0 && item.guess <= campaign.products.length }
            }),
          }
        : null,
      checks: row.checks,
      reviewedBy: row.reviewedBy ? (names.get(row.reviewedBy) ?? "—") : null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      result: row.result,
      prize: row.prizeId ? (campaign.prizes.find((prize) => prize.id === row.prizeId)?.name ?? null) : null,
      code: row.prizeCode,
      handedAt: row.handedAt?.toISOString() ?? null,
      handedBy: row.handedBy ? (names.get(row.handedBy) ?? "—") : null,
    }
  })
}

/** A prize code is money: only those who run the campaign read it here, the counter hears it from the winner. */
export async function listEntries(orgId: string, id: string, filter: EntryFilter, page: number, actor: StaffActor): Promise<{ entries: StaffEntry[]; more: boolean } | null> {
  const campaign = await readCampaign(orgId, id)
  if (!campaign) return null
  const rows: EntryRow[] = await prisma.loyaltyCampaignEntry.findMany({
    where: { organizationId: orgId, campaignId: id, ...(filter === "all" ? {} : filter === "winners" ? { result: "won" } : { status: filter }) },
    // The longest waiting first; everything else — the newest.
    orderBy: filter === "review" ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    skip: page * PAGE,
    take: PAGE + 1,
  })
  const entries = await staffEntries(orgId, campaign, rows.slice(0, PAGE))
  return { entries: actor.mayManage ? entries : entries.map((entry) => ({ ...entry, code: null })), more: rows.length > PAGE }
}

export async function entryPhotoName(orgId: string, campaignId: string, entryId: string): Promise<string | null> {
  const row: { photo: string | null } | null = await prisma.loyaltyCampaignEntry.findFirst({ where: { id: entryId, campaignId, organizationId: orgId }, select: { photo: true } })
  return row?.photo ?? null
}

export type DecisionOutcome = { kind: "gone" | "decided" | "duplicate" } | { kind: "done"; entry: StaffEntry; told: boolean }

const REVIEW_SMS: Record<JoinLocale, { approved: (campaign: string, url: string) => string; rejected: (campaign: string, url: string) => string }> = {
  az: { approved: (campaign, url) => `${campaign}: qebziniz tesdiqlendi. Qutunu acin: ${url}`, rejected: (campaign, url) => `${campaign}: qebziniz qebul olunmadi. Sebeb: ${url}` },
  ru: { approved: (campaign, url) => `${campaign}: чек принят. Откройте коробку: ${url}`, rejected: (campaign, url) => `${campaign}: чек не принят. Причина: ${url}` },
  en: { approved: (campaign, url) => `${campaign}: your receipt is accepted. Open the box: ${url}`, rejected: (campaign, url) => `${campaign}: your receipt was not accepted. Reason: ${url}` },
}

/** A person's word on a receipt in the queue. */
export async function decideEntry(
  orgId: string,
  input: { campaignId: string; entryId: string; actor: StaffActor; decision: { approve: true } | { approve: false; reason: RejectReason } },
  now: Date = new Date(),
): Promise<DecisionOutcome> {
  const { campaignId, entryId, actor, decision } = input
  const outcome = await prisma.$transaction(async (tx: Tx) => {
    const campaign = await lockCampaign(tx, orgId, campaignId)
    const entry = campaign ? ((await tx.loyaltyCampaignEntry.findFirst({ where: { id: entryId, campaignId, organizationId: orgId } })) as unknown as EntryRow | null) : null
    if (!campaign || !entry) return { kind: "gone" } as const
    if (entry.status !== "review") return { kind: "decided" } as const
    // The same receipt may have been accepted while this one waited.
    if (decision.approve) {
      const samePhoto = await tx.loyaltyCampaignEntry.count({ where: { organizationId: orgId, campaignId, photoHash: entry.photoHash, status: "approved" } })
      if (samePhoto > 0 || (await receiptUsed(tx, orgId, campaignId, entryId, entry.read))) return { kind: "duplicate" } as const
    }
    const data = { status: decision.approve ? "approved" : "rejected", reason: decision.approve ? null : decision.reason, reviewedBy: actor.userId, reviewedAt: now, ...(entry.read ? { fingerprint: receiptFingerprint(entry.read) } : {}) }
    await tx.loyaltyCampaignEntry.updateMany({ where: { id: entryId, organizationId: orgId, status: "review" }, data })
    await logAudit(orgId, decision.approve ? "approve_receipt" : "reject_receipt", CAMPAIGN_ENTITY, campaignId, campaign.name, { userId: actor.userId, newValue: { entryId, ...(decision.approve ? {} : { reason: decision.reason }) } }, tx)
    return { kind: "done", campaign, entry: { ...entry, ...data } as EntryRow } as const
  }, { timeout: 15_000 })
  if (outcome.kind !== "done") return outcome
  const [entry] = await staffEntries(orgId, outcome.campaign, [outcome.entry])
  return { kind: "done", entry, told: await tellShopper(orgId, outcome.campaign, outcome.entry, decision.approve).catch(() => false) }
}

/** By SMS, when the company sends SMS. Without it the shopper's page itself shows the answer. */
async function tellShopper(orgId: string, campaign: CampaignRow, entry: EntryRow, approved: boolean): Promise<boolean> {
  if (!(await isSmsConfigured(orgId))) return false
  const player: { phone: string } | null = await prisma.loyaltyCampaignPlayer.findFirst({ where: { id: entry.playerId, organizationId: orgId }, select: { phone: true } })
  const phone = player ? softDecryptForTenantBound(orgId, PLAYERS_TABLE, "phone", player.phone) : null
  const token = campaignToken(orgId, campaign.id, entry.storeId)
  if (!phone || !token) return false
  const { locale } = await organizationFacts(orgId)
  const words = REVIEW_SMS[locale]
  return (await sendSms({ to: phone, organizationId: orgId, message: (approved ? words.approved : words.rejected)(campaign.name, campaignUrl(token)) })).success
}

/* ---------- prizes ---------- */

export type PrizeOutcome = { kind: "bad_code" | "unknown" | "late" } | { kind: "used" | "waiting" | "handed"; entry: StaffEntry }

/** A winner names the code: what it is worth, and — with `give` — that the prize has been handed over. */
export async function prizeByCode(
  orgId: string,
  input: { campaignId: string; code: unknown; give: boolean; actor: StaffActor },
  now: Date = new Date(),
): Promise<PrizeOutcome> {
  const code = readPrizeCode(input.code)
  if (!code) return { kind: "bad_code" }
  const campaign = await readCampaign(orgId, input.campaignId)
  if (!campaign) return { kind: "unknown" }
  const find = () => prisma.loyaltyCampaignEntry.findFirst({ where: { organizationId: orgId, campaignId: campaign.id, prizeCode: code, result: "won" } }) as Promise<EntryRow | null>
  const entry = await find()
  if (!entry) return { kind: "unknown" }
  const show = async (row: EntryRow) => (await staffEntries(orgId, campaign, [row]))[0]
  if (entry.handedAt) return { kind: "used", entry: await show(entry) }
  // After the last day a prize is the manager's decision, not the counter's.
  const today = dayInZone(now, (await organizationFacts(orgId)).timeZone)
  if (today > campaign.collectUntil && !input.actor.mayManage) return { kind: "late" }
  if (!input.give) return { kind: "waiting", entry: await show(entry) }
  const won: number = await prisma.$transaction(async (tx: Tx) => {
    const taken = await tx.loyaltyCampaignEntry.updateMany({ where: { id: entry.id, organizationId: orgId, handedAt: null }, data: { handedAt: now, handedBy: input.actor.userId } })
    if (taken.count === 1) {
      await logAudit(orgId, "hand_prize", CAMPAIGN_ENTITY, campaign.id, campaign.name, { userId: input.actor.userId, newValue: { entryId: entry.id, prize: campaign.prizes.find((prize) => prize.id === entry.prizeId)?.name ?? "" } }, tx)
    }
    return taken.count
  })
  const after = (await find())!
  return { kind: won === 1 ? "handed" : "used", entry: await show(after) }
}

/* ---------- Excel ---------- */

export interface ExportWords {
  receipts: string
  winners: string
  participants: string
  lines: string
  columns: { at: string; phone: string; store: string; status: string; reason: string; day: string; total: string; fiscalId: string; found: string; result: string; prize: string; code: string; handedAt: string; handedBy: string; reviewedBy: string; sent: string; accepted: string; won: string; address: string; line: string; quantity: string; price: string; whose: string }
  status: Record<EntryRow["status"], string>
  result: Record<"won" | "lost", string>
  whose: Record<"own" | "rival" | "other", string>
  reason: (code: string) => string
}

const EXPORT_ROWS = 50_000

export async function campaignSheets(orgId: string, id: string, words: ExportWords): Promise<{ name: string; sheets: SheetSpec[] } | null> {
  const campaign = await readCampaign(orgId, id)
  if (!campaign) return null
  const { timeZone } = await organizationFacts(orgId)
  const rows: EntryRow[] = await prisma.loyaltyCampaignEntry.findMany({ where: { organizationId: orgId, campaignId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: EXPORT_ROWS })
  const entries = await staffEntries(orgId, campaign, rows, true)
  const at = (iso: string | null) => (iso ? new Intl.DateTimeFormat("ru-RU", { timeZone, dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "")
  const c = words.columns
  const { lines } = await receiptLines(orgId, id)
  const people = new Map<string, { sent: number; accepted: number; won: number }>()
  for (const entry of entries) {
    const person = people.get(entry.phone) ?? { sent: 0, accepted: 0, won: 0 }
    person.sent += 1
    if (entry.status === "approved") person.accepted += 1
    if (entry.result === "won") person.won += 1
    people.set(entry.phone, person)
  }
  return {
    name: campaign.name,
    sheets: [
      {
        name: words.receipts,
        headers: [c.at, c.phone, c.store, c.status, c.reason, c.day, c.total, c.fiscalId, c.found, c.result, c.prize, c.reviewedBy],
        rows: entries.map((entry) => [at(entry.at), entry.phone, entry.store ?? "", words.status[entry.status], entry.reason ? words.reason(entry.reason) : "", entry.read?.day ?? "", entry.read?.total ? Number(entry.read.total) : "", entry.read?.fiscalId ?? "", entry.checks?.found ?? "", entry.result ? words.result[entry.result] : "", entry.prize ?? "", entry.reviewedBy ?? ""]),
      },
      {
        name: words.winners,
        headers: [c.at, c.phone, c.store, c.prize, c.code, c.handedAt, c.handedBy],
        rows: entries.filter((entry) => entry.result === "won").map((entry) => [at(entry.at), entry.phone, entry.store ?? "", entry.prize ?? "", entry.code ?? "", at(entry.handedAt), entry.handedBy ?? ""]),
      },
      {
        // Every line of the receipts whose prices the «Qiymətlər» tab is made of, for whoever counts in Excel.
        name: words.lines,
        headers: [c.day, c.store, c.address, c.line, c.quantity, c.price, c.whose],
        rows: lines.map((line) => [line.day ?? "", line.store ?? "", line.address ?? "", line.text, line.quantity, line.price ? Number(line.price) : "", words.whose[whoseLine(line.text, campaign.products, campaign.rivals)?.of ?? "other"]]),
      },
      { name: words.participants, headers: [c.phone, c.sent, c.accepted, c.won], rows: [...people].map(([phone, person]) => [phone, person.sent, person.accepted, person.won]) },
    ],
  }
}
