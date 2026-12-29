/** What a tender does by itself on the tick of the askings: its last minute passes, and the pause after a decision ends. Nobody opens an envelope but a person. */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { notifyProcurement } from "@/lib/procurement/notify"
import { tenderNumber } from "./rules"
import { tenderEvent } from "./store"

/** In the organization's context, right after its asking was closed. */
export async function tenderEnded(inquiryId: string, now: Date): Promise<void> {
  const tender = await prisma.procurementTender.findUnique({ where: { inquiryId } })
  if (!tender || tender.stage !== "collecting") return
  const [answered, asked] = await Promise.all([prisma.procurementTenderBid.count({ where: { tenderId: tender.id } }), prisma.supplierInquiryInvite.count({ where: { inquiryId } })])
  const moved = await prisma.procurementTender.updateMany({ where: { id: tender.id, stage: "collecting" }, data: { stage: answered ? "waiting" : "empty" } })
  if (moved.count !== 1) return
  await tenderEvent(prisma, tender, answered ? "ended" : "empty", null, { answered, asked }, now)
  await notifyProcurement({ orgId: tender.organizationId, recipients: [tender.createdById], entityType: "procurement_tender", entityId: tender.id, event: { kind: "tender.ended", number: tenderNumber(tender.seq), answered, asked } })
}

/** Under the bypass of the tick. The event is the mark that it was told: one tender, one decision, one word. */
export async function tellPausesOver(now: Date): Promise<void> {
  const over: { id: string; organizationId: string; seq: number; title: string; createdById: string | null; decidedById: string | null; decidedAt: Date | null }[] = await prisma.procurementTender.findMany({ where: { stage: "decided", pauseDays: { gt: 0 }, pauseUntil: { lte: now, gt: new Date(now.getTime() - 3 * 86_400_000) } }, take: 100, select: { id: true, organizationId: true, seq: true, title: true, createdById: true, decidedById: true, decidedAt: true } })
  for (const one of over) {
    try {
      await runWithTenant(one.organizationId, async () => {
        if (await prisma.procurementTenderEvent.count({ where: { tenderId: one.id, kind: "pause_over", createdAt: { gte: one.decidedAt! } } })) return
        await tenderEvent(prisma, one, "pause_over", null, undefined, now)
        await notifyProcurement({ orgId: one.organizationId, recipients: [one.createdById, one.decidedById], entityType: "procurement_tender", entityId: one.id, event: { kind: "tender.pause_over", number: tenderNumber(one.seq), title: one.title } })
      })
    } catch (error) {
      console.error("[tenders] pause not told", error instanceof Error ? error.name : typeof error)
    }
  }
}
