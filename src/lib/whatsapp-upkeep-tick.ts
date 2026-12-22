/**
 * The hourly look at the WhatsApp numbers, under its own lease: is every number's key still accepted by Meta
 * (lib/whatsapp-key-watch), and does the number LeadDrive writes from hold its signing templates
 * (lib/esign/signing-template-upkeep). Never throws: it runs after a scheduled route has already answered,
 * where nobody is left to catch.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { runSigningTemplateUpkeep } from "@/lib/esign/signing-template-upkeep"
import { runWhatsAppKeyWatch } from "@/lib/whatsapp-key-watch"

/** Rides the minute schedule of `commitment-escalation`: one minute of the hour, apart from the other riders. */
export function isWhatsAppUpkeepMinute(now: Date): boolean {
  return now.getUTCMinutes() === 43
}

export async function whatsAppUpkeepTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "whatsapp-upkeep", ttlMs: 10 * 60_000 }, async () => {
      const keys = await runWhatsAppKeyWatch(now)
      // The templates are a courtesy on top of the watch: their failure costs the watch nothing.
      const templates = await runSigningTemplateUpkeep(now).catch((error) => {
        console.error("[whatsapp-upkeep] signing templates failed", error instanceof Error ? error.name : typeof error)
        return null
      })
      return { keys, templates }
    })
    if (run.status === "skipped") return
    const { keys, templates } = run.value
    if (keys.dead + keys.told > 0 || (templates && templates.submitted + templates.told > 0)) {
      console.info("[whatsapp-upkeep] run", JSON.stringify({ keys, templates }))
    }
  } catch (error) {
    console.error("[whatsapp-upkeep] run failed", error instanceof Error ? error.name : typeof error)
  }
}
