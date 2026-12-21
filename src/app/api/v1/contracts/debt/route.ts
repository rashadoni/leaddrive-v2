/**
 * «Долг клиентов» of the contracts list in the simple view
 * (src/lib/clm/simple-view.ts): what clients owe on the invoices of all
 * contracts, a line per currency (src/lib/clm/contract-money.ts).
 *
 * GET — for a person who reads contracts AND invoices, in an organization with «Финансы» that this
 * person is not hidden from (`readerHasModule`, as the counterparties list asks); anyone else gets
 * `debt: null`, and the list draws no such figure instead of a zero. The right to invoices alone was
 * not enough: every role's matrix carries it, whether or not the organization has the module.
 * `?companyId=` — one client's debt, for the «Договоры» tab of the company card (owner 2026-12-02);
 * `?contactId=` — a private person's, for the same tab of their contact card.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { clientsDebtByCurrency } from "@/lib/clm/contract-money"
import { readerHasModule } from "@/lib/org-module-check"

export const GET = withRlsAuth("contracts", "read", async (req, auth) => {
  const { orgId, role } = auth
  if (!checkPermission(role, "invoices", "read")) return NextResponse.json({ success: true, data: { debt: null } })
  try {
    if (!(await readerHasModule(auth, "finance"))) return NextResponse.json({ success: true, data: { debt: null } })
  } catch (e) {
    console.error("[contracts/debt GET] module", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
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
