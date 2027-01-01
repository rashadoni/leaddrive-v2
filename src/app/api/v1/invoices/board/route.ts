import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight, withReachShown } from "@/lib/field-sight"
import { listSearchTerm } from "@/lib/list-view"
import { BOARD_GROUPS, type AgeBucket, type BoardGroup } from "@/lib/invoices/board"
import { loadCustomerDebts, loadInvoiceBoard } from "@/lib/invoices/board-store"

/**
 * «Счета»: what the customers owe and the invoices in their groups; with `view=customers` — who owes.
 * `group`, `age` (0–3, with its `currency`), `search`, `dealId`, `take` rows of a group.
 */
export const GET = withRlsAuth("invoices", "read", async (req, { orgId, role }) => {
  const params = req.nextUrl.searchParams
  const search = listSearchTerm(params)
  try {
    const sight = await fieldSight(orgId, role)
    if (params.get("view") === "customers") return NextResponse.json({ success: true, data: withReachShown(sight, await loadCustomerDebts(orgId, search)) })
    const group = params.get("group")
    const age = params.get("age")
    return NextResponse.json({
      success: true,
      data: withReachShown(sight, await loadInvoiceBoard(orgId, {
        group: (BOARD_GROUPS as readonly string[]).includes(group ?? "") ? (group as BoardGroup) : null,
        age: age && /^[0-3]$/.test(age) ? (Number(age) as AgeBucket) : null,
        currency: params.get("currency")?.toUpperCase() || null, search, dealId: params.get("dealId"), take: Number.parseInt(params.get("take") ?? "", 10) || undefined,
      })),
    })
  } catch (error) {
    console.error("[invoices/board]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
