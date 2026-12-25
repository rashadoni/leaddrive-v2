/** Saved reports of the builder: how one is stored, shown again and mailed. */
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { ReportError, readReportDefinition, type ReportDefinition } from "./fields"

export const SCHEDULES = ["daily", "weekly", "monthly"] as const
export type Schedule = (typeof SCHEDULES)[number]
export const MAX_RECIPIENTS = 20

const inputSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullish(),
  chartType: z.string().max(50).optional(),
  isShared: z.boolean().optional(),
  // Absent — the schedule stays as it is; null or "" — no schedule.
  scheduleFreq: z.enum(SCHEDULES).or(z.literal("")).nullish(),
  scheduleEmails: z.array(z.string().trim().email()).max(MAX_RECIPIENTS).optional(),
})

export interface SavedReportRow {
  id: string; name: string; description: string | null; entityType: string; columns: unknown; filters: unknown
  groupBy: string | null; sortBy: string | null; sortOrder: string; chartType: string | null; isShared: boolean; createdBy: string
  scheduleFreq: string | null; scheduleEmails: string[]; scheduleStartedAt: Date | null; scheduleProblem: string | null
  lastRunAt: Date | null; createdAt: Date; updatedAt: Date
}

export const storedDefinition = (row: SavedReportRow): ReportDefinition => readReportDefinition(row as unknown as Record<string, unknown>)

/** The report as the builder opens it. One this version cannot read is listed with `config: null`. */
export function savedReportView(row: SavedReportRow) {
  let config: (Omit<ReportDefinition, "filters"> & { chartType: string; filters: Array<{ id: string; field: string; operator: string; value: string }> }) | null = null
  try {
    const { filters, ...definition } = storedDefinition(row)
    config = { ...definition, chartType: row.chartType || "table", filters: filters.map(({ field, op, value }, index) => ({ id: `${row.id}-${index}`, field, operator: op, value })) }
  } catch (error) {
    if (!(error instanceof ReportError)) throw error
  }
  return {
    ...row,
    config,
    /** `needs_saving` — a schedule from before the mailing existed. */
    mailing: !row.scheduleFreq || row.scheduleEmails.length === 0 ? "off" as const : row.scheduleStartedAt ? "on" as const : "needs_saving" as const,
  }
}

export type SaveOutcome =
  | { ok: true; report: ReturnType<typeof savedReportView> }
  | { ok: false; status: 400 | 404; code: string; field?: string }

/** Creates a report, or changes one: what the request does not name stays as it was. */
export async function saveReport(input: { orgId: string; userId: string; id?: string; body: unknown; now?: Date }): Promise<SaveOutcome> {
  const { orgId, userId, id } = input
  if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) return { ok: false, status: 400, code: "INVALID" }
  const sent = input.body as Record<string, unknown>
  const parsed = inputSchema.safeParse(sent)
  if (!parsed.success) return { ok: false, status: 400, code: parsed.error.issues[0]?.path[0] === "scheduleEmails" ? "BAD_RECIPIENTS" : "INVALID" }
  const data = parsed.data
  const existing: SavedReportRow | null = id ? await prisma.savedReport.findFirst({ where: { id, organizationId: orgId } }) : null
  if (id && !existing) return { ok: false, status: 404, code: "NOT_FOUND" }
  const name = data.name ?? existing?.name
  if (!name) return { ok: false, status: 400, code: "NAME_REQUIRED" }

  // The screen puts the report under `config`; the API takes it at the top as well.
  const config = (sent.config && typeof sent.config === "object" ? sent.config : sent) as Record<string, unknown>
  let definition: ReportDefinition
  try {
    const given = (key: string) => (config[key] !== undefined ? config[key] : (existing as Record<string, unknown> | null)?.[key])
    definition = readReportDefinition({
      entityType: config.entityType ?? config.entity ?? existing?.entityType,
      columns: given("columns"), filters: given("filters"), groupBy: given("groupBy"), sortBy: given("sortBy"), sortOrder: given("sortOrder"),
    })
  } catch (error) {
    if (error instanceof ReportError) return { ok: false, status: 400, code: error.code, field: error.field }
    throw error
  }

  const scheduleFreq = data.scheduleFreq === undefined ? existing?.scheduleFreq ?? null : data.scheduleFreq || null
  const scheduleEmails = [...new Set((data.scheduleEmails ?? existing?.scheduleEmails ?? []).map((email) => email.toLowerCase()))]
  if (scheduleFreq && scheduleEmails.length === 0) return { ok: false, status: 400, code: "RECIPIENTS_REQUIRED" }
  const running = Boolean(existing?.scheduleStartedAt) && existing?.scheduleFreq === scheduleFreq
  const values = {
    name,
    description: data.description === undefined ? existing?.description ?? null : data.description,
    entityType: definition.entity,
    columns: definition.columns,
    filters: definition.filters.map(({ field, op, value }) => ({ field, operator: op, value })),
    groupBy: definition.groupBy || null,
    sortBy: definition.sortBy || null,
    sortOrder: definition.sortOrder,
    chartType: data.chartType ?? (typeof config.chartType === "string" ? config.chartType : existing?.chartType) ?? "table",
    isShared: data.isShared ?? existing?.isShared ?? false,
    scheduleFreq,
    scheduleEmails,
    scheduleStartedAt: scheduleFreq ? (running ? existing!.scheduleStartedAt : input.now ?? new Date()) : null,
    scheduleProblem: null,
    // The letters are written with the rights of whoever saved the report last: a colleague's change to it must not
    // bring them, by mail, what only its first author sees.
    createdBy: userId,
  }
  const row: SavedReportRow = existing
    ? await prisma.savedReport.update({ where: { id: existing.id }, data: values })
    : await prisma.savedReport.create({ data: { organizationId: orgId, ...values } })
  return { ok: true, report: savedReportView(row) }
}
