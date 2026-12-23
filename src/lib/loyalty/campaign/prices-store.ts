/** Receipt campaigns — the lines behind the «Qiymətlər» tab, and the competitors a person marks there. */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { priceReport, withRival, type PriceLine, type PriceReport, type RivalProblem } from "./prices"
import { CAMPAIGN_ENTITY, lockCampaign, readCampaign, type Tx } from "./store"

/** The newest receipts a report is made of: a year of a big campaign must not be read into memory on every look. */
export const REPORT_RECEIPTS = 5_000

/**
 * Receipts that say what a shelf asks: accepted ones, and those refused only because the campaign did not want them
 * (too few of its products, another day). A second photo of one receipt, a fake and whatever still waits for a person
 * are no price; one receipt sent twice counts once.
 */
export async function receiptLines(orgId: string, campaignId: string): Promise<{ lines: PriceLine[]; receipts: number }> {
  const kept = Prisma.sql`
    SELECT "id", "read" FROM (
      SELECT DISTINCT ON (COALESCE("fingerprint", "id")) "id", "read", "createdAt"
      FROM "loyalty_campaign_entries"
      WHERE "organizationId" = ${orgId} AND "campaignId" = ${campaignId}
        AND jsonb_typeof("read"->'items') = 'array' AND "read"->>'readable' = 'true'
        AND ("status" = 'approved' OR ("status" = 'rejected' AND "reason" IN ('too_few', 'day_out')))
      ORDER BY COALESCE("fingerprint", "id"), ("status" = 'approved') DESC, "createdAt" DESC
    ) AS "one" ORDER BY "createdAt" DESC LIMIT ${REPORT_RECEIPTS}`
  const [rows, counted] = (await Promise.all([
    prisma.$queryRaw(Prisma.sql`
      SELECT "kept"."id" AS "entry", "kept"."read"->>'store' AS "store", "kept"."read"->>'address' AS "address", "kept"."read"->>'day' AS "day",
        "item"->>'text' AS "text", ("item"->>'quantity')::int AS "quantity", "item"->>'price' AS "price"
      FROM (${kept}) AS "kept", jsonb_array_elements("kept"."read"->'items') AS "item"`),
    prisma.$queryRaw(Prisma.sql`SELECT COUNT(*)::int AS "count" FROM (${kept}) AS "kept"`),
  ])) as [PriceLine[], Array<{ count: number }>]
  return { lines: rows.filter((row) => row.text), receipts: counted[0]?.count ?? 0 }
}

export interface CampaignPrices extends PriceReport {
  /** Only the newest `REPORT_RECEIPTS` were counted. */
  cut: boolean
  mayManage: boolean
}

export async function campaignPrices(orgId: string, id: string, actor: { mayManage: boolean }): Promise<CampaignPrices | null> {
  const campaign = await readCampaign(orgId, id)
  if (!campaign) return null
  const { lines, receipts } = await receiptLines(orgId, id)
  return { ...priceReport(lines, campaign.products, campaign.rivals, receipts), cut: receipts >= REPORT_RECEIPTS, mayManage: actor.mayManage }
}

export type RivalOutcome = { kind: "gone" | "done" } | { kind: "problem"; problem: RivalProblem }

export async function markRival(orgId: string, id: string, userId: string, asked: { text: unknown; against: unknown; same: unknown }): Promise<RivalOutcome> {
  return prisma.$transaction(async (tx: Tx): Promise<RivalOutcome> => {
    const campaign = await lockCampaign(tx, orgId, id)
    if (!campaign) return { kind: "gone" }
    const made = withRival(campaign.rivals, campaign.products, { ...asked, id: `r${randomBytes(4).toString("hex")}` })
    if (!made.ok) return { kind: "problem", problem: made.problem }
    await tx.loyaltyCampaign.updateMany({ where: { id, organizationId: orgId }, data: { rivals: JSON.parse(JSON.stringify(made.rivals)) as Prisma.InputJsonValue } })
    await logAudit(orgId, "mark_rival", CAMPAIGN_ENTITY, id, campaign.name, { userId, newValue: { rival: made.rival.name } }, tx)
    return { kind: "done" }
  })
}

export async function unmarkRival(orgId: string, id: string, userId: string, rivalId: unknown): Promise<RivalOutcome> {
  return prisma.$transaction(async (tx: Tx): Promise<RivalOutcome> => {
    const campaign = await lockCampaign(tx, orgId, id)
    const rival = campaign?.rivals.find((row) => row.id === rivalId)
    if (!campaign || !rival) return { kind: "gone" }
    await tx.loyaltyCampaign.updateMany({ where: { id, organizationId: orgId }, data: { rivals: JSON.parse(JSON.stringify(campaign.rivals.filter((row) => row.id !== rival.id))) as Prisma.InputJsonValue } })
    await logAudit(orgId, "unmark_rival", CAMPAIGN_ENTITY, id, campaign.name, { userId, newValue: { rival: rival.name } }, tx)
    return { kind: "done" }
  })
}
