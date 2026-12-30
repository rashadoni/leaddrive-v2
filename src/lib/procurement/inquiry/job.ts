/**
 * What an asking does by itself, once in ten minutes on the minute tick: a silent supplier is reminded (rules in `reminderDue`,
 * between nine and eighteen by the company's clock), and an asking whose day is over is closed and its author told how many answered.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { procurementNumber } from "@/lib/procurement/numbering"
import { notifyProcurement } from "@/lib/procurement/notify"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { askForDecidedTenders } from "@/lib/procurement/contracts"
import { runInfoRequests } from "@/lib/procurement/info/job"
import { tellPausesOver, tenderEnded } from "@/lib/procurement/tender/job"
import { tellPapersExpiring } from "@/lib/procurement/supplier-card/job"
import { auctionEnded } from "@/lib/procurement/auction/supplier"
import { reminderDue } from "./rules"
import { writeToSupplier } from "./store"

const BATCH = 100

/** Runs under the bypass of the tick; every asking is handled in its own organization's context. */
export async function runSupplierInquiries(now = new Date()): Promise<{ closed: number; reminded: number }> {
  let closed = 0, reminded = 0
  const over: { kind: string; id: string; organizationId: string; requestId: string; createdById: string | null }[] = await prisma.supplierInquiry.findMany({
    where: { status: "open", kind: { in: ["open", "sealed", "auction"] }, dueAt: { lte: now } }, orderBy: { dueAt: "asc" }, take: BATCH, select: { kind: true, id: true, organizationId: true, requestId: true, createdById: true },
  })
  for (const one of over) {
    try {
      await runWithTenant(one.organizationId, async () => {
        const claimed = await prisma.supplierInquiry.updateMany({ where: { id: one.id, status: "open", dueAt: { lte: now } }, data: { status: "closed", closedAt: now } })
        if (claimed.count !== 1) return
        closed += 1
        if (one.kind === "sealed") return tenderEnded(one.id, now)
        if (one.kind === "auction") return auctionEnded(one.id)
        const [asked, answered, request] = await Promise.all([
          prisma.supplierInquiryInvite.count({ where: { inquiryId: one.id } }), prisma.supplierInquiryInvite.count({ where: { inquiryId: one.id, answeredAt: { not: null } } }),
          prisma.purchaseRequest.findUniqueOrThrow({ where: { id: one.requestId }, select: { seq: true, assignedToId: true } }),
        ])
        await notifyProcurement({ orgId: one.organizationId, recipients: [one.createdById, request.assignedToId], entityType: "purchase_request", entityId: one.requestId, event: { kind: "offer.ended", number: procurementNumber("request", request.seq), answered, asked } })
      })
    } catch (error) {
      console.error("[supplier-inquiries] closing failed", error instanceof Error ? error.name : typeof error)
    }
  }

  await tellPausesOver(now)
  await askForDecidedTenders(now)
  await runInfoRequests(now)
  await tellPapersExpiring(now)

  const silent: { id: string; organizationId: string; answeredAt: Date | null; declinedAt: Date | null; emailedAt: Date | null; remindedAt: Date | null; reminders: number; inquiry: { status: string; dueAt: Date } }[] = await prisma.supplierInquiryInvite.findMany({
    where: { answeredAt: null, declinedAt: null, emailedAt: { not: null }, reminders: { lt: 2 }, inquiry: { status: "open", kind: { in: ["open", "sealed"] }, dueAt: { gt: now } } },
    orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, organizationId: true, answeredAt: true, declinedAt: true, emailedAt: true, remindedAt: true, reminders: true, inquiry: { select: { status: true, dueAt: true } } },
  })
  const hours = new Map<string, number>()
  for (const one of silent.filter((invite) => reminderDue(invite, invite.inquiry, now)).slice(0, BATCH)) {
    try {
      if (!hours.has(one.organizationId)) {
        const org = await prisma.organization.findUnique({ where: { id: one.organizationId }, select: { settings: true } })
        hours.set(one.organizationId, zoneDay(now, organizationTimezone(org?.settings) ?? "Asia/Baku").hour)
      }
      const hour = hours.get(one.organizationId)!
      if (hour < 9 || hour >= 18) continue
      await runWithTenant(one.organizationId, async () => {
        // Claimed before the letter: two passes write once.
        const claimed = await prisma.supplierInquiryInvite.updateMany({
          where: { id: one.id, answeredAt: null, declinedAt: null, reminders: one.reminders, remindedAt: one.remindedAt }, data: { reminders: { increment: 1 }, remindedAt: now },
        })
        if (claimed.count === 1 && await writeToSupplier(one.organizationId, one.id, { reminder: true, now })) reminded += 1
      })
    } catch (error) {
      console.error("[supplier-inquiries] reminder failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return { closed, reminded }
}
