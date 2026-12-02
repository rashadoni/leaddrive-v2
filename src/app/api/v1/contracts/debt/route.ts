/**
 * «Долг клиентов» of the contracts list in the simple view
 * (src/lib/clm/simple-view.ts): what clients owe on the invoices of all
 * contracts, a line per currency (src/lib/clm/contract-money.ts).
 *
 * GET — for a person who reads contracts AND invoices; anyone else gets
 * `debt: null`, and the list draws no such figure instead of a zero.
 * `?companyId=` — one client's debt, for the «Договоры» tab of the company card (owner 2026-12-02);
 * `?contactId=` — a private person's, for the same tab of their contact card.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { clientsDebtByCurrency } from "@/lib/clm/contract-money"

export const GET = withRlsAuth("contracts", "read", async (req, { orgId, role }) => {
  if (!checkPermission(role, "invoices", "read")) return NextResponse.json({ success: true, data: { debt: null } })
  const companyId = req.nextUrl.searchParams.get("companyId") || null
  const contactId = req.nextUrl.searchParams.get("contactId") || null
  try {
    const invoices: Array<{ status: string; balanceDue: unknown; currency: string | null }> = await prisma.invoice.findMany({
      where: {
        organizationId: orgId,
        contractId: { not: null },
        status: { notIn: ["cancelled", "refunded", "draft", "paid"] },
        ...(companyId ? { contract: { companyId, organizationId: orgId } } : contactId ? { contract: { contactId, organizationId: orgId } } : {}),
      },
      select: { status: true, balanceDue: true, currency: true },
    })
    const debt = clientsDebtByCurrency(invoices.map((inv) => ({ status: inv.status, balanceDue: Number(inv.balanceDue) || 0, currency: inv.currency ?? "AZN" })))
    return NextResponse.json({ success: true, data: { debt } })
  } catch (e) {
    console.error("[contracts/debt GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
