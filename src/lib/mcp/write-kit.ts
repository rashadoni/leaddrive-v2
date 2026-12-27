import { NextRequest, type NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { checkPermission, type Module } from "@/lib/permissions"
import { hasModule, type ModuleId } from "@/lib/modules"
import { writeAsPerson } from "@/lib/acting-person"
import { idsOpeningModule } from "@/lib/module-people"
import { historyEntityModule, openableRecord } from "@/lib/ai/record-history"
import { loadChatAnalyticsTimezone } from "@/lib/ai/chat-analytics-executor"
import type { CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import { z } from "zod"
import { mcpBaseUrl } from "./config"
import type { McpPerson } from "./person"
import { addressOpen } from "./sections"

/** What every writing tool of a connected assistant is made of (src/lib/mcp/write-tools.ts runs them). */

/** Refused in words the assistant may repeat to the person. Nothing was written. */
export class Refused extends Error {}

export type Made = { type: string; id: string; href: string | null }
export type Prepared = {
  /** What the person is asked about, line by line. */
  shown: Record<string, string>
  warning?: string
  /** What would be written, names resolved: the confirmation holds for exactly this. */
  payload: Record<string, unknown>
  /** An edit: the record as it stood when it was shown. Changed since — a new preview. */
  version?: string
  /** `press` is the confirmation's own number: the key by which a command knows a repeat. */
  make: (actor: CrmCommandActorContext, press: string) => Promise<Made>
}

export type WriteToolDefinition<Input extends z.ZodType = z.ZodType> = {
  title: string
  description: string
  /** The role's right and the company's section this tool stands behind; `offered` adds what they cannot say. */
  needs: { permission: Module; section: ModuleId }
  offered?: (person: McpPerson) => boolean
  input: Input
  properties: Record<string, unknown>
  required: string[]
  prepare: (person: McpPerson, input: z.infer<Input>, now: Date) => Promise<Prepared>
}
export const defineTool = <Input extends z.ZodType>(tool: WriteToolDefinition<Input>) => tool as unknown as WriteToolDefinition

export const line = (max: number) => z.string().trim().min(1).max(max)
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const read = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(read.getTime()) && read.toISOString().slice(0, 10) === value
}, "Invalid date")
export const text = (description: string) => ({ type: "string", description })
export const number = (description: string) => ({ type: "number", description })
export const lines = (rows: Record<string, string | undefined | null>) => Object.fromEntries(Object.entries(rows).filter((row): row is [string, string] => Boolean(row[1])))
export const money = (amount: number, currency: string) => `${amount.toFixed(2)} ${currency}`
/** İ, I, ı and i are one letter here: «vip» finds «VIP», which by the Azerbaijani rules alone would become «vıp». */
export const fold = (value: string) => value.trim().toLocaleLowerCase("az").replaceAll("ı", "i")

export const RECORDS = ["contact", "company", "deal", "lead", "task", "ticket"] as const
export type RecordEntity = (typeof RECORDS)[number]
const RECORD_PERMISSION: Record<RecordEntity, Module> = { contact: "contacts", company: "companies", deal: "deals", lead: "leads", task: "tasks", ticket: "tickets" }
export const mayWriteRecord = (person: McpPerson, entity: RecordEntity) =>
  checkPermission(person.role, RECORD_PERMISSION[entity], "write") && hasModule(person.org, historyEntityModule(entity))

/** The record as this person's own list shows it — somebody else's is «not found», never «not yours». */
export async function recordOf(person: McpPerson, entity: RecordEntity, id: string): Promise<string> {
  const timezone = await loadChatAnalyticsTimezone(person.orgId, person.userId)
  const found = hasModule(person.org, historyEntityModule(entity))
    ? await openableRecord(entity, id, { orgId: person.orgId, userId: person.userId, role: person.role, timezone, now: new Date(), locale: "en" }) : "denied"
  if (found === "denied") throw new Refused("This section of the CRM is not open to this person.")
  if (!found) throw new Refused("RECORD_NOT_FOUND")
  const row = found as Record<string, unknown>
  return String(row.fullName ?? row.contactName ?? row.name ?? row.title ?? row.subject ?? entity)
}

/** The one a name means among several, or a question back: nothing is ever written about somebody guessed. */
export function pickNamed<T>(rows: readonly T[], wanted: string, names: (row: T) => Array<string | null | undefined>, what: string, shown: (row: T) => string): T {
  const spelled = (row: T) => names(row).filter((name): name is string => Boolean(name)).map(fold)
  const exact = rows.filter((row) => spelled(row).includes(fold(wanted)))
  const matches = exact.length ? exact : rows.filter((row) => spelled(row).some((name) => name.includes(fold(wanted))))
  if (matches.length === 1) return matches[0]
  const list = (matches.length ? matches : rows).slice(0, 12).map(shown).join("; ")
  throw new Refused(matches.length
    ? `Several match «${wanted}» (${what}): ${list}. Ask the person which one.`
    : `Nothing called «${wanted}» (${what}).${list ? ` There are: ${list}.` : ""} Ask the person.`)
}

/** One colleague by name, or a question: a task never goes to somebody guessed. */
export async function assigneeOf(person: McpPerson, wanted: string | undefined, section: "crm" | "sales" | "support" | "procurement" = "crm"): Promise<{ id: string; name: string }> {
  if (!wanted) return { id: person.userId, name: person.name }
  const open = await idsOpeningModule(prisma, person.orgId, section)
  const people: Array<{ id: string; name: string | null; email: string }> = await prisma.user.findMany({
    where: { organizationId: person.orgId, isActive: true, role: { not: "reviewer" }, id: { in: open } }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" },
  })
  const exact = people.filter((one) => fold(one.name ?? "") === fold(wanted) || fold(one.email) === fold(wanted))
  const matches = exact.length ? exact : people.filter((one) => fold(one.name ?? "").includes(fold(wanted)))
  if (matches.length === 1) return { id: matches[0].id, name: matches[0].name || matches[0].email }
  throw new Refused(matches.length
    ? `Several colleagues match «${wanted}»: ${matches.slice(0, 8).map((one) => `${one.name || "—"} (${one.email})`).join(", ")}. Ask the person which one, then pass the e-mail.`
    : `No colleague called «${wanted}» can be given this. Ask the person for the exact name.`)
}

/** What a shared route function answered, or its refusal in our words. */
export async function answered(response: NextResponse, words: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const body = await response.json() as Record<string, unknown>
  if (response.ok) return body
  if (response.status >= 500) throw new Error("The CRM could not write")
  const code = typeof body.code === "string" ? body.code : ""
  throw new Refused(words[code] ?? (typeof body.error === "string" ? body.error : code || "The CRM refused this."))
}

type RouteWrite = (request: NextRequest, context: never) => Promise<Response>

/**
 * A change made by the screen's own route, called inside the process as the person: its role, module, record and
 * status rules, notices and history are the ones of the same button in the CRM. Only from a tool's `make`, that is
 * after the confirmation. The site's entrance is not passed on the way, so its question about the address is asked here.
 */
export async function sendAsPerson(
  person: McpPerson, method: "POST" | "PUT" | "PATCH", path: string, load: () => Promise<RouteWrite>,
  { params = {}, body, words = {} }: { params?: Record<string, string>; body: unknown; words?: Record<string, string> },
): Promise<Record<string, unknown>> {
  if (!addressOpen(person, path)) throw new Refused("This section of the CRM is not open to this person.")
  const request = new NextRequest(new URL(path, mcpBaseUrl()), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const route = await load()
  const response = await writeAsPerson(person.session, request, () => route(request, { params: Promise.resolve(params) } as never))
  if (response.status === 401 || response.status === 403) {
    const { code } = await response.clone().json().catch(() => ({})) as { code?: string }
    throw new Refused(words[code ?? ""] ?? "This person may not do this in the CRM.")
  }
  return answered(response as NextResponse, words)
}

/** «was → becomes» of the fields that differ; nothing differs — nothing to ask about. */
export function changesOf(rows: Record<string, [was: string | null | undefined, becomes: string | null | undefined]>): Record<string, string> {
  const shown = Object.entries(rows).filter(([, [was, becomes]]) => becomes !== undefined && (was ?? "") !== (becomes ?? ""))
  if (!shown.length) throw new Refused("Nothing would change: the record already says this.")
  return Object.fromEntries(shown.map(([name, [was, becomes]]) => [name, `${was ? `${was} → ` : ""}${becomes || "(empty)"}`]))
}

/** A document by its id or by the number people say aloud: PR-0007. */
export function idOrNumber(wanted: string, prefix: string): { id: string } | { seq: number } {
  const number = new RegExp(`^${prefix}-0*(\\d{1,9})$`, "i").exec(wanted.trim())
  return number ? { seq: Number(number[1]) } : { id: wanted }
}
export const dayText = (at: Date | null | undefined) => at?.toISOString().slice(0, 10) ?? null
export const pastDay = (value: string | undefined, now: Date) => value && value < now.toISOString().slice(0, 10) ? "The day is already past." : undefined
