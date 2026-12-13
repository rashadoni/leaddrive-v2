import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { requireCronAuth } from "@/lib/cron-auth"
import { plannedReminders, sendReminder } from "@/lib/booking/whatsapp-reminders"
import { readWhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import { sendBookingBirthdayNotices } from "@/lib/booking/birthdays"

/**
 * Reminders before a visit — by default the day before and two hours before,
 * and whatever the organization set instead (`reminders` in its settings).
 *
 * Runs across all tenants, hence the bypass scope; every send then happens
 * inside the meeting's own organization. A booking is marked as reminded only
 * when the message actually went out, so a run that could not deliver (no
 * approved template outside Meta's 24-hour window, a provider hiccup) leaves
 * it for the next run instead of swallowing it silently.
 *
 * The same tick tells the people of Meetings about clients' birthdays the
 * morning before (lib/booking/birthdays) — no crontab line of its own.
 */
const BATCH_SIZE = 100

export async function POST(req: NextRequest) {
  const denied = requireCronAuth(req)
  if (denied) return denied
  const now = new Date()
  const counted = { sent: 0, templateMissing: 0, failed: 0, skipped: 0 }

  const organizations = await runWithRlsBypass(() => prisma.organization.findMany({
    where: { settings: { path: ["bookingWhatsApp", "mode"], equals: "book" } },
    select: { id: true, settings: true },
  }))

  for (const organization of organizations) {
    const setting = readWhatsAppBookingSetting(organization.settings)
    if (setting.mode !== "book") continue
    // Which reminders this organization sends, and how far ahead, is its own
    // setting; one switched off produces no run at all.
    for (const { kind, leadMinutes, openMinutes } of plannedReminders(setting.reminders)) {
      // The window is «this far ahead, give or take», so a late run still
      // reminds rather than skipping the meeting entirely.
      const from = new Date(now.getTime() + (leadMinutes - openMinutes) * 60_000)
      const to = new Date(now.getTime() + leadMinutes * 60_000)
      const candidates = await runWithTenant(organization.id, () => prisma.booking.findMany({
        where: { organizationId: organization.id, status: "confirmed", startsAt: { gt: from, lte: to } },
        orderBy: { startsAt: "asc" },
        take: BATCH_SIZE,
        select: { id: true, startsAt: true, phone: true, name: true, snapshot: true, bookingPageId: true },
      }))
      const marks = candidates.length ? await runWithTenant(organization.id, () => prisma.bookingReminder.findMany({
        where: { organizationId: organization.id, bookingId: { in: candidates.map((booking) => booking.id) } },
      })) : []
      const due = candidates.filter((booking) => {
        const mark = marks.find((row) => row.bookingId === booking.id)
        if (!mark) return true
        // A client who already said they are coming does not need the second
        // reminder; the day-before one has already done its work.
        if (kind === "hour" && mark.clientConfirmedAt) return false
        return kind === "day" ? !mark.remindedDayAt : !mark.remindedHourAt
      })
      for (const booking of due) {
        if (!booking.phone) { counted.skipped += 1; continue }
        const outcome = await runWithTenant(organization.id, () => sendReminder({ organizationId: organization.id, booking, kind, now }))
        if (outcome === "sent") {
          counted.sent += 1
          const mark = kind === "day" ? { remindedDayAt: now } : { remindedHourAt: now }
          await runWithTenant(organization.id, () => prisma.bookingReminder.upsert({
            where: { bookingId: booking.id },
            create: { organizationId: organization.id, bookingId: booking.id, ...mark },
            update: mark,
          }))
        } else if (outcome === "template_missing") {
          counted.templateMissing += 1
        } else {
          counted.failed += 1
        }
      }
    }
  }

  // Never at the cost of the reminders: they are sent by now, and a fault here is only logged.
  const birthdays = await sendBookingBirthdayNotices(now).catch((error) => {
    console.error("[booking birthdays] run failed:", error)
    return { told: 0 }
  })

  return NextResponse.json({ ok: true, ...counted, birthdayNotices: birthdays.told })
}
