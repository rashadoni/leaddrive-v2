/**
 * «История» of a contract in words — GET /api/v1/contracts/[id]/timeline (src/lib/clm/contract-timeline.ts).
 * The events, the latest first; invoices and payments only for someone who may read invoices in an organization
 * with «Финансы» that this person is not hidden from (`readerHasModule`).
 * requireAuth("contracts", "read"); another organization's contract is not found.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { contractTimeline } from "@/lib/clm/contract-timeline"
import { readerHasModule } from "@/lib/org-module-check"

export const GET = withRlsAuth("contracts", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const contract = await prisma.contract.findFirst({ where: { id, organizationId: auth.orgId }, select: { id: true } })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const invoices = Boolean(auth.role && checkPermission(auth.role as Role, "invoices", "read")) && (await readerHasModule(auth, "finance"))
    const events = await contractTimeline(auth.orgId, id, { invoices })
    return NextResponse.json({ success: true, data: events })
  } catch (e) {
    console.error("[contract timeline GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
