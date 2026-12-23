import { createHash, randomUUID } from "node:crypto"
import { logAudit, prisma } from "@/lib/prisma"
import { checkPermission, type Module } from "@/lib/permissions"
import { hasModule, type ModuleId } from "@/lib/modules"
import { idsOpeningModule } from "@/lib/module-people"
import { historyEntityModule, openableRecord } from "@/lib/ai/record-history"
import { loadChatAnalyticsTimezone } from "@/lib/ai/chat-analytics-executor"
import { createRestActorContext, type CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { activityWriteModules } from "@/lib/crm-commands/activity/activity-permissions"
import { createActivityCommand } from "@/lib/crm-commands/activity/create-activity"
import { createLeadCommand, findDuplicateCandidates } from "@/lib/crm-commands/lead/create-lead"
import { createTaskCommand } from "@/lib/crm-commands/task/create-task"
import { createLeadCommandSchema } from "@/lib/crm-commands/schemas/lead"
import { z } from "zod"
import { CONFIRM_LIFETIME_MS, WRITES_PER_DAY } from "./config"
import type { McpPerson } from "./person"
import type { McpCaller } from "./tools"
import { openSigned, signed } from "./tokens"

/**
 * What a connected assistant may create: a task, a note, a lead (owner, 2026-12-23: «давай, начинай вторую версию»).
 * Nothing here edits, deletes or sends to a customer; a new kind needs its own decision by the owner.
 *
 * Two steps, held by the server and not by the model's manners: the first call writes nothing and answers with what
 * would be written and a confirmation; the second must carry the same arguments and that confirmation, and creates
 * exactly what was shown. One confirmation creates once, however many times it is sent. The records are made by the
 * CRM's own commands, so their rules, notices and history are those of a record made by hand.
 */
const ENTITIES = ["contact", "company", "deal", "lead"] as const
type Entity = (typeof ENTITIES)[number]
const line = (max: number) => z.string().trim().min(1).max(max)
const confirmation = z.string().max(2000).optional()

const INPUTS = {
  create_task: z.strictObject({
    title: line(200), description: line(5000).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(day)), "Invalid date").optional(),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    assignee: line(200).optional(), entity: z.enum(ENTITIES).optional(), id: line(64).optional(), confirmation,
  }).refine((input) => Boolean(input.entity) === Boolean(input.id), "entity and id go together"),
  add_note: z.strictObject({ entity: z.enum(ENTITIES), id: line(64), kind: z.enum(["note", "call"]).optional(), subject: line(300), text: line(5000).optional(), confirmation }),
  create_lead: createLeadCommandSchema.pick({ contactName: true, companyName: true, phone: true, email: true, interest: true, notes: true }).extend({ confirmation }),
} as const
type WriteTool = keyof typeof INPUTS

const CONFIRM = { type: "string", description: "Leave out on the first call. On the second, the confirmation the first one answered with — only after the person said yes to what it showed." }
const RECORD = {
  entity: { type: "string", enum: [...ENTITIES] },
  id: { type: "string", description: "The record's id, from a list" },
}
const text = (description: string) => ({ type: "string", description })

const DEFINITIONS: Record<WriteTool, { title: string; needs: { permission?: Module; section: ModuleId }; description: string; properties: Record<string, unknown>; required: string[] }> = {
  create_task: {
    title: "Create a task", needs: { permission: "tasks", section: "crm" },
    description: "Create a task in the CRM, for the person themselves or a named colleague, on a record or on its own. Two steps: without `confirmation` it only answers what would be created.",
    properties: {
      title: text("What to do"), description: text("Details"), dueDate: text("Day, YYYY-MM-DD"),
      priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
      assignee: text("A colleague's name or e-mail; left out — the person themselves"), ...RECORD, confirmation: CONFIRM,
    },
    required: ["title"],
  },
  add_note: {
    title: "Add a note or a call", needs: { section: "crm" },
    description: "Write a note, or that a call took place, into the history of a contact, company, deal or lead. It is internal: nothing is sent to the customer. Two steps: without `confirmation` it only answers what would be written.",
    properties: { ...RECORD, kind: { type: "string", enum: ["note", "call"], description: "note unless a call took place" }, subject: text("One line"), text: text("The note itself"), confirmation: CONFIRM },
    required: ["entity", "id", "subject"],
  },
  create_lead: {
    title: "Create a lead", needs: { permission: "leads", section: "sales" },
    description: "Create a lead: a new person or company who may buy. Look first whether they are already in the CRM. Two steps: without `confirmation` it only answers what would be created.",
    properties: {
      contactName: text("The person's name"), companyName: text("Company"), phone: text("With the country code"), email: text("E-mail"),
      interest: text("What they are interested in"), notes: text("Notes"), confirmation: CONFIRM,
    },
    required: ["contactName"],
  },
}

export const isWriteTool = (name: string): name is WriteTool => Object.hasOwn(DEFINITIONS, name)

const NOTE_MODULES: Record<Entity, Module> = { contact: "contacts", company: "companies", deal: "deals", lead: "leads" }
const writableEntities = (person: McpPerson) => ENTITIES.filter((entity) =>
  checkPermission(person.role, NOTE_MODULES[entity], "write") && hasModule(person.org, historyEntityModule(entity)))

/** Inside `runWithTenant`. Offered only where the person could do the same in the CRM. */
export function writeToolsFor(person: McpPerson) {
  return (Object.keys(DEFINITIONS) as WriteTool[]).filter((name) => {
    const { permission, section } = DEFINITIONS[name].needs
    return name === "add_note" ? writableEntities(person).length > 0
      : hasModule(person.org, section) && checkPermission(person.role, permission!, "write")
  }).map((name) => {
    const { title, description, properties, required } = DEFINITIONS[name]
    return {
      name, title, description,
      inputSchema: { type: "object" as const, properties, required, additionalProperties: false },
      annotations: { title, readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }
  })
}

type Answer = { success: boolean; data?: unknown; error?: string }
type Prepared = {
  /** What the person is asked about, line by line. */
  shown: Record<string, string>
  warning?: string
  payload: Record<string, unknown>
  make: (actor: CrmCommandActorContext) => Promise<{ type: string; id: string; href: string | null }>
}
class Refused extends Error {}

/** Inside `runWithTenant`. */
export async function runWriteTool(caller: McpCaller, name: WriteTool, args: Record<string, unknown>, now: Date): Promise<Answer> {
  const { person } = caller
  try {
    const { confirmation: given, ...input } = readInput(name, args)
    const prepared = await prepare(person, name, input, now)
    // The hash is of what would be written, names resolved: a colleague renamed or a record gone since is a new preview.
    const digest = createHash("sha256").update(JSON.stringify([caller.connectionId, name, prepared.payload])).digest("base64url")
    if (!given) return preview(prepared, digest, now)
    const opened = openSigned("confirm", given)?.split(".") ?? []
    const [id, until, of] = opened
    if (opened.length !== 3 || of !== digest) {
      return { success: false, error: "This confirmation is not for these details. Call again without it, show the person the new preview and ask them." }
    }
    const made = await madeAlready(person, id)
    if (made) return repeated(made)
    if (Number(until) <= now.getTime()) return { success: false, error: "The preview is out of date. Call again without `confirmation` and ask the person again." }
    const today = await prisma.mcpWrite.count({ where: { organizationId: person.orgId, userId: person.userId, createdAt: { gt: new Date(now.getTime() - 86_400_000) } } })
    if (today >= WRITES_PER_DAY) return { success: false, error: "Enough has been created through assistants today. The rest is created in the CRM itself." }
    return await write(caller, name, id, prepared)
  } catch (error) {
    if (error instanceof Refused) return { success: false, error: error.message }
    if (error instanceof CrmCommandError) return { success: false, error: error.message }
    throw error
  }
}

function readInput(name: WriteTool, args: Record<string, unknown>): Record<string, unknown> & { confirmation?: string } {
  const read = INPUTS[name].safeParse(args)
  if (!read.success) throw new Refused(`Invalid details: ${read.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`.trim()).join("; ")}`)
  return read.data
}

function preview(prepared: Prepared, digest: string, now: Date): Answer {
  return {
    success: true,
    data: {
      created: false, wouldCreate: prepared.shown, ...(prepared.warning ? { warning: prepared.warning } : {}),
      confirmation: signed("confirm", `${randomUUID()}.${now.getTime() + CONFIRM_LIFETIME_MS}.${digest}`),
      next: "Nothing is created yet. Show the person every line of wouldCreate and the warning, and ask. Only after their own «yes» repeat the call with the same details and this confirmation.",
    },
  }
}

const HREF: Record<string, (id: string) => string> = { task: (id) => `/tasks/${id}`, lead: (id) => `/leads/${id}` }
type Made = { type: string; id: string; href: string | null }
const done = (made: Made, repeated: boolean): Answer => ({ success: true, data: { created: true, ...(repeated ? { alreadyCreated: true } : {}), ...made } })

/** What this confirmation has already made; `unfinished` — its first press is still at work, or was cut off. */
async function madeAlready(person: McpPerson, id: string): Promise<Made | "unfinished" | null> {
  const row: { entityType: string | null; entityId: string | null } | null = await prisma.mcpWrite.findUnique({
    where: { organizationId_id: { organizationId: person.orgId, id } }, select: { entityType: true, entityId: true },
  })
  if (!row) return null
  return row.entityType && row.entityId ? { type: row.entityType, id: row.entityId, href: HREF[row.entityType]?.(row.entityId) ?? null } : "unfinished"
}

const repeated = (made: Made | "unfinished"): Answer => made === "unfinished"
  ? { success: false, error: "This is being created, or was cut off half way. Look in the CRM whether it is there before asking for it again." }
  : done(made, true)

/**
 * The confirmation's number is taken first and committed, so two presses meet there and not in two tasks. The command
 * then runs exactly as from the CRM's screen, NOT inside a transaction of ours: its helpers read a role's field rights
 * and required fields with the ordinary client, which inside somebody's transaction sees no rows — and no prohibitions.
 */
async function write({ person, connectionId }: McpCaller, name: WriteTool, id: string, prepared: Prepared): Promise<Answer> {
  const key = { organizationId_id: { organizationId: person.orgId, id } }
  try {
    await prisma.mcpWrite.create({ data: { organizationId: person.orgId, id, connectionId, userId: person.userId, tool: name } })
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error
    return repeated(await madeAlready(person, id) ?? "unfinished")
  }
  let made: Made
  try {
    made = await prepared.make(createRestActorContext({ organizationId: person.orgId, userId: person.userId, role: person.role }))
  } catch (error) {
    // Refused by the CRM's own rules: nothing was made, and the person may correct it. Anything else stays taken.
    if (error instanceof CrmCommandError) await prisma.mcpWrite.delete({ where: key })
    throw error
  }
  await prisma.mcpWrite.update({ where: key, data: { entityType: made.type, entityId: made.id } })
  await logAudit(person.orgId, "mcp_write", made.type, made.id, name, { userId: person.userId, newValue: { through: "MCP Connect", connectionId } })
  return done(made, false)
}

async function prepare(person: McpPerson, name: WriteTool, input: Record<string, unknown>, now: Date): Promise<Prepared> {
  if (name === "create_task") return prepareTask(person, input as z.infer<typeof INPUTS.create_task>, now)
  if (name === "add_note") return prepareNote(person, input as z.infer<typeof INPUTS.add_note>)
  return prepareLead(person, input as z.infer<typeof INPUTS.create_lead>)
}

const lines = (rows: Record<string, string | undefined>) => Object.fromEntries(Object.entries(rows).filter((row): row is [string, string] => Boolean(row[1])))

/** The record as this person's own list shows it — somebody else's is «not found», never «not yours». */
async function recordOf(person: McpPerson, entity: Entity, id: string): Promise<string> {
  const timezone = await loadChatAnalyticsTimezone(person.orgId, person.userId)
  const found = hasModule(person.org, historyEntityModule(entity))
    ? await openableRecord(entity, id, { orgId: person.orgId, userId: person.userId, role: person.role, timezone, now: new Date(), locale: "en" }) : "denied"
  if (found === "denied") throw new Refused("This section of the CRM is not open to this person.")
  if (!found) throw new Refused("RECORD_NOT_FOUND")
  const row = found as Record<string, unknown>
  return String(row.fullName ?? row.contactName ?? row.name ?? entity)
}

async function prepareTask(person: McpPerson, input: z.infer<typeof INPUTS.create_task>, now: Date): Promise<Prepared> {
  const assignee = await assigneeOf(person, input.assignee)
  const about = input.entity && input.id ? await recordOf(person, input.entity, input.id) : undefined
  const payload = {
    title: input.title, description: input.description, dueDate: input.dueDate, priority: input.priority, assignedTo: assignee.id,
    ...(input.entity ? { relatedType: input.entity, relatedId: input.id } : {}),
  }
  return {
    shown: lines({ task: input.title, details: input.description, due: input.dueDate ?? "no date", for: assignee.name, about: about && `${input.entity}: ${about}`, priority: input.priority }),
    warning: input.dueDate && input.dueDate < now.toISOString().slice(0, 10) ? "The day is already past." : undefined,
    payload,
    make: async (actor) => {
      const { entity } = await createTaskCommand(actor, payload)
      return { type: "task", id: entity.id, href: HREF.task(entity.id) }
    },
  }
}

/** One colleague by name, or a question: a task never goes to somebody guessed. */
async function assigneeOf(person: McpPerson, wanted: string | undefined): Promise<{ id: string; name: string }> {
  if (!wanted) return { id: person.userId, name: person.name }
  const open = await idsOpeningModule(prisma, person.orgId, "crm")
  const people: Array<{ id: string; name: string | null; email: string }> = await prisma.user.findMany({
    where: { organizationId: person.orgId, isActive: true, role: { not: "reviewer" }, id: { in: open } }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" },
  })
  const fold = (value: string) => value.trim().toLocaleLowerCase("az")
  const exact = people.filter((one) => fold(one.name ?? "") === fold(wanted) || fold(one.email) === fold(wanted))
  const matches = exact.length ? exact : people.filter((one) => fold(one.name ?? "").includes(fold(wanted)))
  if (matches.length === 1) return { id: matches[0].id, name: matches[0].name || matches[0].email }
  throw new Refused(matches.length
    ? `Several colleagues match «${wanted}»: ${matches.slice(0, 8).map((one) => `${one.name || "—"} (${one.email})`).join(", ")}. Ask the person which one, then pass the e-mail.`
    : `No colleague called «${wanted}» can be given a task. Ask the person for the exact name.`)
}

async function prepareNote(person: McpPerson, input: z.infer<typeof INPUTS.add_note>): Promise<Prepared> {
  const { entity, id } = input
  // On a contact and a company the CRM files it on the card itself, on a deal and a lead as related to it.
  const target = entity === "contact" ? { contactId: id } : entity === "company" ? { companyId: id } : { relatedType: entity, relatedId: id }
  if (activityWriteModules(target).some((module) => !checkPermission(person.role, module, "write"))) {
    throw new Refused(`This person may not change records of this kind: ${entity}.`)
  }
  const about = await recordOf(person, entity, id)
  const payload = { type: input.kind ?? "note", subject: input.subject, description: input.text, ...target }
  return {
    shown: lines({ [payload.type]: input.subject, text: input.text, on: `${entity}: ${about}` }),
    payload,
    make: async (actor) => {
      const { entity: activity } = await createActivityCommand(actor, payload)
      return { type: "activity", id: activity.id, href: { contact: "/contacts", company: "/companies", deal: "/deals", lead: "/leads" }[entity] + `/${id}` }
    },
  }
}

async function prepareLead(person: McpPerson, input: z.infer<typeof INPUTS.create_lead>): Promise<Prepared> {
  const payload = { ...input }
  // Whoever may not see customers' phones must not learn from a warning whose number this is.
  const same = person.phonesHidden ? [] : await findDuplicateCandidates(prisma, person.orgId, input)
  return {
    shown: lines({ lead: input.contactName, company: input.companyName, phone: input.phone, email: input.email, interest: input.interest, notes: input.notes }),
    warning: same.length ? "A lead with this phone or e-mail is already in the CRM. Ask whether a second one is really wanted." : undefined,
    payload,
    make: async (actor) => {
      const { entity } = await createLeadCommand(actor, payload)
      return { type: "lead", id: entity.id, href: HREF.lead(entity.id) }
    },
  }
}
