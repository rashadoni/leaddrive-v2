/**
 * The 9 o'clock line: «Сегодня касаний: 5. Просрочено: 2.» — one bell row and one push to each person
 * with touches due today (owner 2026-12-08, mockup «Ssenari kartda, sövdələşmədə və menyuda»).
 *
 * Runs on every tick of the sequences runner (`/api/cron/sequences`, every 15 minutes), so it has no
 * crontab line of its own. It says its line between 09:00 and 12:00 of the organization's day — a tick
 * missed at nine still tells the morning — and only once a day per person: the row's id is derived from
 * the person and the day (`idempotencyKey`). Nothing is said to a person with no touch due.
 */
import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { sequenceWords } from "@/lib/sequence-text"

import { SEQUENCE_DIGEST_ENTITY, SEQUENCE_DIGEST_KIND } from "@/lib/sequence-digest-contract"

/** Most of the platform's organizations work in Baku, and no zone is set on the production host. */
const DEFAULT_ZONE = "Asia/Baku"
const FIRST_HOUR = 9
const LAST_HOUR = 12

/** The organization's calendar day and hour at `now`, and that day's bounds as instants. */
export function zoneDay(now: Date, timeZone: string): { day: string; hour: number; start: Date; end: Date } {
  let zone = timeZone
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(now)
  } catch {
    zone = "UTC"
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(now)
  }
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  const y = get("year"), m = get("month"), d = get("day"), h = get("hour")
  const localAsUtc = Date.UTC(y, m - 1, d, h, get("minute"), get("second"))
  const offsetMs = localAsUtc - Math.floor(now.getTime() / 1000) * 1000
  const start = new Date(Date.UTC(y, m - 1, d) - offsetMs)
  return {
    day: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    hour: h,
    start,
    end: new Date(start.getTime() + 86_400_000 - 1),
  }
}

type DueRow = { organizationId: string; ownerId: string | null; nextStepAt: Date | null; entityType: string; entityId: string; currentStep: number; sequence: { steps: { id: string }[] } }

/** Runs across organizations — the caller holds the RLS bypass (the runner cron). */
export async function sendSequenceTouchDigests(now: Date = new Date()): Promise<{ told: number }> {
  // Everything due within the next day and a half covers «today» in any zone.
  const horizon = new Date(now.getTime() + 36 * 3_600_000)
  const rows: DueRow[] = await prisma.sequenceEnrollment.findMany({
    where: { status: "active", ownerId: { not: null }, nextStepAt: { lte: horizon }, sequence: { isActive: true } },
    select: {
      organizationId: true, ownerId: true, nextStepAt: true, entityType: true, entityId: true, currentStep: true,
      sequence: { select: { steps: { where: { isActive: true }, select: { id: true } } } },
    },
    orderBy: { nextStepAt: "asc" },
    take: 20_000,
  })
  const byOrg = new Map<string, DueRow[]>()
  for (const row of rows) {
    if (row.currentStep >= row.sequence.steps.length) continue
    const list = byOrg.get(row.organizationId) ?? []
    list.push(row)
    byOrg.set(row.organizationId, list)
  }

  let told = 0
  for (const [organizationId, list] of byOrg) {
    try {
      const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
      const { day, hour, start, end } = zoneDay(now, organizationTimezone(org?.settings) ?? DEFAULT_ZONE)
      if (hour < FIRST_HOUR || hour >= LAST_HOUR) continue
      const words = sequenceWords(organizationLocale(org?.settings))

      const perOwner = new Map<string, DueRow[]>()
      for (const row of list) {
        if (!row.nextStepAt || row.nextStepAt > end || !row.ownerId) continue
        const mine = perOwner.get(row.ownerId) ?? []
        mine.push(row)
        perOwner.set(row.ownerId, mine)
      }
      for (const [ownerId, mine] of perOwner) {
        // Said already today: the next ticks of the window stay quiet (the derived id would refuse the
        // second row anyway, but with an error in the log on every tick).
        const said = await prisma.notification.findFirst({
          where: { organizationId, userId: ownerId, entityType: SEQUENCE_DIGEST_ENTITY, entityId: day },
          select: { id: true },
        })
        if (said) continue
        const overdue = mine.filter((row) => row.nextStepAt! < start).length
        const first = await firstName(organizationId, mine[0])
        await createNotification({
          organizationId,
          userId: ownerId,
          type: overdue > 0 ? "warning" : "info",
          title: words.digestTitle(mine.length),
          message: words.digestBody(overdue, first),
          entityType: SEQUENCE_DIGEST_ENTITY,
          entityId: day,
          kind: SEQUENCE_DIGEST_KIND,
          push: true,
          idempotencyKey: `sequence-digest:${day}`,
        })
        told += 1
      }
    } catch (error) {
      console.error("[sequence-touch-digest] organization failed:", organizationId, error)
    }
  }
  return { told }
}

async function firstName(organizationId: string, row: DueRow): Promise<string | null> {
  try {
    if (row.entityType === "lead") {
      const lead = await prisma.lead.findFirst({ where: { id: row.entityId, organizationId }, select: { contactName: true } })
      return lead?.contactName ?? null
    }
    const contact = await prisma.contact.findFirst({ where: { id: row.entityId, organizationId }, select: { fullName: true } })
    return contact?.fullName ?? null
  } catch {
    return null
  }
}
