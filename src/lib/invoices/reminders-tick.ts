/**
 * The plans «CRM özü xatırladır» of the invoices (src/lib/invoices/remind.ts), under a lease of their own: two processes
 * never work one day of one invoice. Never throws: it runs after a scheduled route has already answered.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { tellPassedPromises } from "@/lib/invoices/answers-store"
import { runInvoicePlans } from "@/lib/invoices/remind"
import { watchTexts } from "@/lib/invoices/whatsapp/switch"

/** Twice an hour: a plan counts in days. */
export function isInvoiceReminderMinute(now: Date): boolean {
  return now.getUTCMinutes() % 30 === 25
}

export async function invoiceRemindersTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "invoice-reminders", ttlMs: 10 * 60_000 }, async () => {
      // First what Meta says of the texts: a reminder due this half-hour may already go in WhatsApp.
      const texts = await watchTexts()
      const promises = await tellPassedPromises(now)
      return { ...(await runInvoicePlans(now)), texts, promises }
    })
    if (run.status !== "skipped" && run.value.sent + run.value.failed + run.value.promises > 0) console.info("[invoice-reminders] run", JSON.stringify(run.value))
  } catch (error) {
    console.error("[invoice-reminders] run failed", error instanceof Error ? error.name : typeof error)
  }
}
