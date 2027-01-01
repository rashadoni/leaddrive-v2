import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { readTrialState } from "@/lib/trial/trial"
import { FUNNEL_DAYS, siteFunnel, type FunnelStep, type SiteFunnel, type SiteSource, type SiteStepSeen } from "./steps"

/** The counter's rows belong to no company, and the funnel crosses companies: both run under the RLS bypass. */

const DAY_MS = 24 * 60 * 60_000
/** The day in Baku, where whoever reads the card lives. */
const bakuDay = (at: Date): string => new Date(at.getTime() + 4 * 60 * 60_000).toISOString().slice(0, 10)

export async function countSiteStep(seen: SiteStepSeen, now: Date = new Date()): Promise<void> {
  await runWithRlsBypass(async () => {
    await prisma.$executeRaw`
      INSERT INTO "site_step_counts" ("day", "page", "step", "source", "count")
      VALUES (${bakuDay(now)}::date, ${seen.page}, ${seen.step}, ${seen.source}, 1)
      ON CONFLICT ("day", "page", "step", "source") DO UPDATE SET "count" = "site_step_counts"."count" + 1`
  })
}

type DemoRow = { id: string; voen: string | null; status: string; createdAt: Date }
type SignupRow = { id: string; voen: string | null; decision: string | null; askedAt: Date | null; madeOrganizationId: string | null }

/**
 * The last 7 and 30 days. «Asked» and what follows are the companies that asked in those days and how far each has
 * come by now, so a later step never holds more than an earlier one. A company that asked for both the demo and the
 * trial is one: it is known by its VÖEN.
 */
export async function readSiteFunnels(now: Date = new Date()): Promise<SiteFunnel[]> {
  return await runWithRlsBypass(async () => {
    const firstDay = (days: number) => bakuDay(new Date(now.getTime() - (days - 1) * DAY_MS))
    const since = (days: number) => new Date(`${firstDay(days)}T00:00:00+04:00`)
    const longest = Math.max(...FUNNEL_DAYS)
    const [rows, demos, signups]: [Array<{ day: string; step: string; source: string; count: number }>, DemoRow[], SignupRow[]] = await Promise.all([
      prisma.$queryRaw`
        SELECT to_char("day", 'YYYY-MM-DD') AS "day", "step", "source", SUM("count")::int AS "count"
        FROM "site_step_counts" WHERE "day" >= ${firstDay(longest)}::date GROUP BY 1, 2, 3`,
      prisma.demoRequest.findMany({ where: { createdAt: { gte: since(longest) } }, select: { id: true, voen: true, status: true, createdAt: true } }),
      prisma.trialSignup.findMany({ where: { askedAt: { gte: since(longest) } }, select: { id: true, voen: true, decision: true, askedAt: true, madeOrganizationId: true } }),
    ])
    const made = signups.flatMap((row) => (row.madeOrganizationId ? [row.madeOrganizationId] : []))
    const organizations: Array<{ id: string; settings: unknown; isActive: boolean }> = made.length
      ? await prisma.organization.findMany({ where: { id: { in: made } }, select: { id: true, settings: true, isActive: true } })
      : []
    // Moved to a plan: the company is there and its trial has left its settings (moveTrialToPlan).
    const onPlan = new Set(organizations.filter((organization) => organization.isActive && !readTrialState(organization.settings)).map((organization) => organization.id))

    return FUNNEL_DAYS.map((days) => {
      const from = since(days)
      const reached: Record<"asked" | "allowed" | "started" | "paid", Set<string>> = { asked: new Set(), allowed: new Set(), started: new Set(), paid: new Set() }
      for (const row of demos) {
        if (row.createdAt < from) continue
        const company = row.voen ?? row.id
        reached.asked.add(company)
        if (row.status === "FULFILLED") reached.allowed.add(company)
      }
      for (const row of signups) {
        if (!row.askedAt || row.askedAt < from) continue
        const company = row.voen ?? row.id
        reached.asked.add(company)
        if (row.decision === "ALLOWED" || row.madeOrganizationId) reached.allowed.add(company)
        if (row.madeOrganizationId) reached.started.add(company)
        if (row.madeOrganizationId && onPlan.has(row.madeOrganizationId)) reached.paid.add(company)
      }
      const counts: Record<FunnelStep, number> = { open: 0, press: 0, asked: reached.asked.size, allowed: reached.allowed.size, started: reached.started.size, paid: reached.paid.size }
      const sources: Partial<Record<SiteSource, number>> = {}
      for (const row of rows) {
        if (row.day < firstDay(days)) continue
        if (row.step === "press") counts.press += row.count
        else {
          counts.open += row.count
          sources[row.source as SiteSource] = (sources[row.source as SiteSource] ?? 0) + row.count
        }
      }
      return siteFunnel(days, counts, sources)
    })
  })
}
