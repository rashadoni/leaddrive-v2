import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"

type Db = Prisma.TransactionClient | typeof prisma
/** An auction of the request that goes on or waits for a decision; one nobody came to holds nothing. */
export async function auctionHolds(db: Db, orgId: string, requestId: string, now = new Date()): Promise<boolean> {
  const auction = await db.procurementAuction.findFirst({ where: { organizationId: orgId, requestId, status: "set" }, orderBy: { seq: "desc" }, select: { id: true, inquiryId: true } })
  if (!auction) return false
  const inquiry = await db.supplierInquiry.findUniqueOrThrow({ where: { id: auction.inquiryId }, select: { dueAt: true } })
  return inquiry.dueAt > now || (await db.procurementAuctionBid.count({ where: { organizationId: orgId, auctionId: auction.id } })) > 0
}
/** A request under a tender or an auction is bought from only through it. */
export async function saleOfRequest(db: Db, orgId: string, requestId: string, now = new Date()): Promise<"TENDER_RUNS" | "AUCTION_RUNS" | null> {
  if (await db.procurementTender.count({ where: { organizationId: orgId, requestId, stage: { notIn: ["cancelled", "empty"] } } })) return "TENDER_RUNS"
  return await auctionHolds(db, orgId, requestId, now) ? "AUCTION_RUNS" : null
}
