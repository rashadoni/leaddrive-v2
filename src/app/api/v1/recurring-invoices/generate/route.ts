import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { issueRecurringInvoices } from "@/lib/invoices/recurring-issue"

/**
 * «Make now» on the recurring invoices page: the same run the finance job makes by itself
 * (src/lib/invoices/recurring-issue.ts) — the days that came get their invoices, sent where the schedule asks.
 */
export const POST = withRls(async (_req, { orgId }) => {
  try {
    const issued = await issueRecurringInvoices(orgId, new Date())
    const report = issued.map((invoice) => ({
      invoiceNumber: invoice.invoiceNumber,
      company: invoice.company ?? undefined,
      status: invoice.status,
      ...(invoice.problem && { error: invoice.problem }),
    }))
    return NextResponse.json({
      success: true,
      data: {
        generated: report.length,
        sent: report.filter((row) => row.status === "sent").length,
        failed: report.filter((row) => row.status === "send_failed").length,
        report,
      },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
