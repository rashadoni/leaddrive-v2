/** `settings.cashForecast` — written key by key in the database: the settings are one JSON many screens save. */
import { logAudit, prisma } from "@/lib/prisma"
import { readReserve } from "./weeks"

export async function saveForecastKey(orgId: string, key: "reserve" | "letter", value: unknown): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "organizations"
       SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{cashForecast}', COALESCE("settings"->'cashForecast', '{}'::jsonb) || jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb), true)
     WHERE "id" = ${orgId}`
}

export async function saveReserve(orgId: string, userId: string | null, reserve: number): Promise<void> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const before = readReserve(org?.settings)
  if (before === reserve) return
  await saveForecastKey(orgId, "reserve", reserve)
  await logAudit(orgId, "update", "organization", orgId, "cashForecast.reserve", { oldValue: { reserve: before }, newValue: { reserve }, userId: userId ?? undefined })
}
