import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { checkPermission } from "@/lib/permissions"
import { hasModule } from "@/lib/modules"
import { getAccessibleDivisionIds } from "@/lib/tasks/board-access"
import { filterEntityFields } from "@/lib/field-filter"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { dealHasLines } from "@/lib/deals/line-items"
import { dealStageRule } from "@/lib/crm-metrics"
import { shownStage, stagesNamed } from "@/lib/ai/stage-labels"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import type { CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import { requireFieldPermissions } from "@/lib/field-filter"
import { requireWritableFields } from "@/lib/crm-commands/field-permissions"
import { activityWriteModules } from "@/lib/crm-commands/activity/activity-permissions"
import { createActivityCommand } from "@/lib/crm-commands/activity/create-activity"
import { createLeadCommand, findDuplicateCandidates } from "@/lib/crm-commands/lead/create-lead"
import { updateLeadCommand } from "@/lib/crm-commands/lead/update-lead"
import { createTaskCommand } from "@/lib/crm-commands/task/create-task"
import { updateTaskCommand } from "@/lib/crm-commands/task/update-task"
import { createDealCommand } from "@/lib/crm-commands/deal/create-deal"
import { DealStageValidationError, updateDealCommand } from "@/lib/crm-commands/deal/update-deal"
import { createContactCommand, updateContactCommand } from "@/lib/crm-commands/contact/contact"
import { companyDuplicateNeedle, createCompanyCommand } from "@/lib/crm-commands/company/create-company"
import { createCompanyCommandSchema } from "@/lib/crm-commands/schemas/company"
import { createLeadCommandSchema } from "@/lib/crm-commands/schemas/lead"
import { updateCompanyAnswer } from "@/lib/companies/update-company"
import { voenInput } from "@/lib/companies/az-taxpayer-registry"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, answered, assigneeOf, day, defineTool, fold, line, lines, mayWriteRecord, money, number, pickNamed, recordOf, text, type Prepared, type RecordEntity } from "./write-kit"

/** The records of the CRM an assistant may create and change: tasks, notes, leads, deals, contacts, companies. */

const NOTED = ["contact", "company", "deal", "lead"] as const
const HREF: Record<RecordEntity, (id: string) => string> = {
  task: (id) => `/tasks/${id}`, lead: (id) => `/leads/${id}`, deal: (id) => `/deals/${id}`, contact: (id) => `/contacts/${id}`, company: (id) => `/companies/${id}`,
  ticket: (id) => `/tickets/${id}`,
}
const made = (entity: RecordEntity, id: string) => ({ type: entity, id, href: HREF[entity](id) })
const RECORD_ID = { type: "string", description: "The record's id, from a list" }
const RECORD = { entity: { type: "string", enum: [...NOTED] }, id: RECORD_ID }
const PRIORITY = ["low", "medium", "high", "urgent"] as const
const amount = z.number().finite().min(0).max(999_999_999)
const currency = z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase())
const id = line(64)

/** Some of the CRM's own forms drop a field the role may not write. Here that is said before anything is shown. */
export async function requireRights(person: McpPerson, entity: RecordEntity, fields: Record<string, unknown>): Promise<Record<string, string>> {
  const permissions = await requireFieldPermissions(person.orgId, person.role, entity)
  requireWritableFields(fields, permissions, person.role)
  return permissions
}

// ── Creating ─────────────────────────────────────────────────────────────

const createTask = defineTool({
  title: "Create a task", needs: { permission: "tasks", section: "crm" },
  description: "Create a task in the CRM, for the person themselves or a named colleague: on a board, on a record or on its own. On a board it goes into the first column.",
  input: z.strictObject({
    title: line(200), description: line(5000).optional(), dueDate: day.optional(), priority: z.enum(PRIORITY).optional(),
    assignee: line(200).optional(), board: line(200).optional(), entity: z.enum(NOTED).optional(), id: id.optional(),
  }).refine((input) => Boolean(input.entity) === Boolean(input.id), "entity and id go together"),
  properties: {
    title: text("What to do"), description: text("Details"), dueDate: text("Day, YYYY-MM-DD"), priority: { type: "string", enum: [...PRIORITY] },
    assignee: text("A colleague's name or e-mail; left out — the person themselves"), board: text("The board's name or id, from the section divisions"), ...RECORD,
  },
  required: ["title"],
  prepare: async (person, input, now) => {
    const assignee = await assigneeOf(person, input.assignee)
    const about = input.entity && input.id ? await recordOf(person, input.entity, input.id) : undefined
    const board = input.board ? await boardOf(person, input.board) : undefined
    const payload = {
      ...(board ? { divisionId: board.id } : {}),
      title: input.title, description: input.description, dueDate: input.dueDate, priority: input.priority, assignedTo: assignee.id,
      ...(input.entity ? { relatedType: input.entity, relatedId: input.id } : {}),
    }
    return {
      shown: lines({ task: input.title, board: board?.name, details: input.description, due: input.dueDate ?? "no date", for: assignee.name, about: about && `${input.entity}: ${about}`, priority: input.priority }),
      warning: input.dueDate && input.dueDate < now.toISOString().slice(0, 10) ? "The day is already past." : undefined,
      payload,
      make: async (actor) => made("task", (await createTaskCommand(actor, payload)).entity.id),
    }
  },
})

const addNote = defineTool({
  title: "Add a note or a call", needs: { permission: "contacts", section: "crm" },
  offered: (person) => NOTED.some((entity) => mayWriteRecord(person, entity)),
  description: "Write a note, or that a call took place, into the history of a contact, company, deal or lead. It is internal: nothing is sent to the customer.",
  input: z.strictObject({ entity: z.enum(NOTED), id, kind: z.enum(["note", "call"]).optional(), subject: line(300), text: line(5000).optional() }),
  properties: { ...RECORD, kind: { type: "string", enum: ["note", "call"], description: "note unless a call took place" }, subject: text("One line"), text: text("The note itself") },
  required: ["entity", "id", "subject"],
  prepare: async (person, input) => {
    const { entity } = input
    // On a contact and a company the CRM files it on the card itself, on a deal and a lead as related to it.
    const target = entity === "contact" ? { contactId: input.id } : entity === "company" ? { companyId: input.id } : { relatedType: entity, relatedId: input.id }
    if (activityWriteModules(target).some((module) => !checkPermission(person.role, module, "write"))) {
      throw new Refused(`This person may not change records of this kind: ${entity}.`)
    }
    const about = await recordOf(person, entity, input.id)
    const payload = { type: input.kind ?? "note", subject: input.subject, description: input.text, ...target }
    return {
      shown: lines({ [payload.type]: input.subject, text: input.text, on: `${entity}: ${about}` }),
      payload,
      make: async (actor) => ({ type: "activity", id: (await createActivityCommand(actor, payload)).entity.id, href: HREF[entity](input.id) }),
    }
  },
})

const createLead = defineTool({
  title: "Create a lead", needs: { permission: "leads", section: "sales" },
  description: "Create a lead: a new person or company who may buy. Look first whether they are already in the CRM.",
  input: createLeadCommandSchema.pick({ contactName: true, companyName: true, phone: true, email: true, interest: true, notes: true }),
  properties: {
    contactName: text("The person's name"), companyName: text("Company"), phone: text("With the country code"), email: text("E-mail"),
    interest: text("What they are interested in"), notes: text("Notes"),
  },
  required: ["contactName"],
  prepare: async (person, input) => {
    const payload = { ...input }
    // Whoever may not see customers' phones must not learn from a warning whose number this is.
    const same = person.phonesHidden ? [] : await findDuplicateCandidates(prisma, person.orgId, input)
    return {
      shown: lines({ lead: input.contactName, company: input.companyName, phone: input.phone, email: input.email, interest: input.interest, notes: input.notes }),
      warning: same.length ? "A lead with this phone or e-mail is already in the CRM. Ask whether a second one is really wanted." : undefined,
      payload,
      make: async (actor) => made("lead", (await createLeadCommand(actor, payload)).entity.id),
    }
  },
})

const CONTACT_FIELDS = { phone: text("With the country code"), email: text("E-mail"), position: text("Job title"), companyId: text("The company's id, from a list") }
const contactInput = { phone: line(50).optional(), email: z.string().trim().email().max(200).optional(), position: line(200).optional(), companyId: id.optional() }

const createContact = defineTool({
  title: "Create a contact", needs: { permission: "contacts", section: "crm" },
  description: "Create a contact: a customer's person. Look first whether they are already in the CRM.",
  input: z.strictObject({ fullName: line(200), ...contactInput }),
  properties: { fullName: text("First name and surname"), ...CONTACT_FIELDS },
  required: ["fullName"],
  prepare: async (person, input) => {
    const company = input.companyId ? await recordOf(person, "company", input.companyId) : undefined
    await requireRights(person, "contact", input)
    const same: { id: string } | null = input.email
      ? await prisma.contact.findFirst({ where: { organizationId: person.orgId, email: { equals: input.email, mode: "insensitive" } }, select: { id: true } }) : null
    return {
      shown: lines({ contact: input.fullName, phone: input.phone, email: input.email, position: input.position, company }),
      warning: same ? "A contact with this e-mail is already in the CRM. Ask whether a second one is really wanted." : undefined,
      payload: { ...input },
      make: async (actor) => made("contact", (await createContactCommand(actor, input)).entity.id),
    }
  },
})

const COMPANY_TEXTS = {
  phone: text("With the country code"), email: text("E-mail"), website: text("Address of the site, https://…"), address: text("Address"),
  city: text("City"), country: text("Country"), industry: text("Industry"), description: text("About the company"),
}

const createCompany = defineTool({
  title: "Create a company", needs: { permission: "companies", section: "crm" },
  description: "Create a company card. Look first whether it is already in the CRM.",
  input: createCompanyCommandSchema,
  properties: { name: text("The company's name"), ...COMPANY_TEXTS },
  required: ["name"],
  prepare: async (person, input) => {
    await requireRights(person, "company", input)
    const needle = companyDuplicateNeedle(input.name)
    const same: Array<{ name: string }> = needle
      ? await prisma.company.findMany({ where: { organizationId: person.orgId, name: { contains: needle.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } }, select: { name: true }, take: 3 }) : []
    return {
      shown: lines({ company: input.name, phone: input.phone, email: input.email, website: input.website, address: input.address, city: input.city, country: input.country, industry: input.industry, description: input.description }),
      warning: same.length ? `Similar companies are already in the CRM: ${same.map((one) => one.name).join("; ")}. Ask whether another one is really wanted.` : undefined,
      payload: { ...input },
      make: async (actor) => made("company", (await createCompanyCommand(actor, input)).entity.id),
    }
  },
})

const createDeal = defineTool({
  title: "Create a deal", needs: { permission: "deals", section: "sales" },
  description: "Create a deal in the first stage of the company's usual pipeline.",
  input: z.strictObject({
    name: line(200), amount: amount.optional(), currency: currency.optional(), companyId: id.optional(), contactId: id.optional(),
    expectedClose: day.optional(), assignee: line(200).optional(), notes: line(5000).optional(),
  }),
  properties: {
    name: text("What is being sold and to whom"), amount: number("Amount"), currency: text("Three letters; left out — the company's own"),
    companyId: text("The company's id, from a list"), contactId: text("The contact's id, from a list"), expectedClose: text("Day, YYYY-MM-DD"),
    assignee: text("A colleague's name or e-mail; left out — the person themselves"), notes: text("Notes"),
  },
  required: ["name"],
  prepare: async (person, input) => {
    const [assignee, own, stage] = await Promise.all([assigneeOf(person, input.assignee, "sales"), resolveOrgDefaultCurrency(person.orgId), firstStage(person.orgId)])
    const company = input.companyId ? await recordOf(person, "company", input.companyId) : undefined
    const contact = input.contactId ? await recordOf(person, "contact", input.contactId) : undefined
    const inMoney = input.currency ?? own
    const payload = {
      name: input.name, ...(input.amount === undefined ? {} : { valueAmount: input.amount }), currency: inMoney, companyId: input.companyId, contactId: input.contactId,
      expectedClose: input.expectedClose, assignedTo: assignee.id, notes: input.notes, ...(stage ? { stage: stage.name, pipelineId: stage.pipelineId } : {}),
    }
    return {
      shown: lines({
        deal: input.name, amount: input.amount === undefined ? undefined : money(input.amount, inMoney), company, contact, stage: stage && shownStage(stage.name, stage.displayName, "en"),
        closes: input.expectedClose, for: assignee.name, notes: input.notes,
      }),
      payload,
      make: async (actor) => made("deal", (await createDealCommand(actor, payload)).entity.id),
    }
  },
})

type Stage = { name: string; displayName: string | null; isWon: boolean; isLost: boolean; pipelineId: string | null }
const STAGE = { name: true, displayName: true, isWon: true, isLost: true, pipelineId: true } as const

/** The first open stage of the usual pipeline; an organization without pipelines takes the command's own default. */
async function firstStage(orgId: string): Promise<(Stage & { pipelineId: string }) | null> {
  const pipeline: { id: string } | null = await prisma.pipeline.findFirst({ where: { organizationId: orgId, isDefault: true, isActive: true }, select: { id: true } })
  if (!pipeline) return null
  const stage: Stage | null = await prisma.pipelineStage.findFirst({ where: { organizationId: orgId, pipelineId: pipeline.id, isActive: true, isWon: false, isLost: false }, orderBy: { sortOrder: "asc" }, select: STAGE })
  return stage && { ...stage, pipelineId: pipeline.id }
}

// ── Changing ─────────────────────────────────────────────────────────────

const plain = (value: unknown): string => {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === "object") return String(decimalToNumber(value as never))
  return String(value).trim()
}

type Edit = {
  /** Columns as the record's own command takes them. */
  changes: Record<string, unknown>
  /** What a column's new value is called when the value itself says nothing: a colleague, a company. */
  names?: Record<string, string | undefined>
  was?: Record<string, string | undefined>
  warning?: string
}

/**
 * An edit of one record this person sees: every changed line as «was → becomes», only the fields that differ, and the
 * version it was read at. What the role may not see of the old value is not told; what it may not write is refused.
 */
export async function prepareEdit(
  person: McpPerson, entity: RecordEntity, recordId: string,
  edit: (row: Record<string, unknown>) => Promise<Edit>,
  save: (actor: CrmCommandActorContext, changes: Record<string, unknown>) => Promise<unknown>,
): Promise<Prepared> {
  if (!mayWriteRecord(person, entity)) throw new Refused(`This person may not change records of this kind: ${entity}.`)
  const name = await recordOf(person, entity, recordId)
  const row = await (prisma as unknown as Record<string, { findFirst(args: unknown): Promise<Record<string, unknown> | null> }>)[entity]
    .findFirst({ where: { id: recordId, organizationId: person.orgId } })
  if (!row) throw new Refused("RECORD_NOT_FOUND")
  const { changes: asked, names = {}, was = {}, warning } = await edit(row)
  const changes = Object.fromEntries(Object.entries(asked).filter(([field, value]) => value !== undefined && plain(value) !== plain(row[field])))
  if (Object.keys(changes).length === 0) throw new Refused("Nothing would change: the record already says this.")
  const permissions = await requireRights(person, entity, changes)
  const visible = filterEntityFields(row, permissions, person.role)
  const shown: Record<string, string> = { [entity]: name }
  for (const [field, value] of Object.entries(changes)) {
    // An old phone is not told where customers' phones are hidden; an id is not a name.
    const before = field in was ? was[field] ?? "" : field in names || (person.phonesHidden && /phone/i.test(field)) ? "" : plain((visible as Record<string, unknown>)[field])
    shown[field] = `${before ? `${before} → ` : ""}${names[field] ?? (plain(value) || "(empty)")}`
  }
  const version = (row.updatedAt as Date).toISOString()
  return {
    shown, warning, version, payload: { entity, id: recordId, ...changes },
    make: async (actor) => {
      try {
        await save(actor, { ...changes, expectedUpdatedAt: version })
      } catch (error) {
        if (error instanceof DealStageValidationError) throw new Refused(`The deal cannot go to this stage yet: ${error.validationErrors.map((one) => one.message || one.field).join("; ")}`)
        throw error
      }
      return made(entity, recordId)
    },
  }
}
const some = (input: Record<string, unknown>) => Object.keys(input).length > 1
const NOTHING = "Name at least one thing to change"
export const nameOf = async (orgId: string, userId: unknown): Promise<string> =>
  typeof userId === "string" ? ((await prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { name: true } })) as { name: string | null } | null)?.name ?? "" : ""

/** A board this person sees and can put tasks on, by its name or id: boards are open to their own people only. */
async function boardOf(person: McpPerson, wanted: string): Promise<{ id: string; name: string }> {
  if (!hasModule(person.org, "boards")) throw new Refused("Boards are not open to this person.")
  const open = await getAccessibleDivisionIds(prisma, person.orgId, person.userId, person.role)
  const rows: Array<{ id: string; name: string; parent: { name: string } | null }> = await prisma.division.findMany({
    where: { organizationId: person.orgId, isActive: true, isDepartment: false, ...(open === "all" ? {} : { id: { in: open } }) },
    select: { id: true, name: true, parent: { select: { name: true } } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  })
  const full = (row: (typeof rows)[number]) => row.parent ? `${row.parent.name} / ${row.name}` : row.name
  const found = pickNamed(rows, wanted, (row) => [row.name, full(row), row.id], "board", full)
  return { id: found.id, name: full(found) }
}

const updateTask = defineTool({
  title: "Change a task", needs: { permission: "tasks", section: "crm" },
  description: "Change a task: its text, day, priority, who does it, its state (done, in progress), the column of its board, or the board itself.",
  input: z.strictObject({
    id, title: line(200).optional(), description: line(5000).optional(), dueDate: day.nullable().optional(), priority: z.enum(PRIORITY).optional(),
    assignee: line(200).optional(), status: z.enum(["todo", "in_progress", "done", "cancelled"]).optional(),
    column: line(120).optional(), board: line(200).optional(),
  }).refine(some, NOTHING).refine((input) => [input.status, input.column, input.board].filter(Boolean).length < 2, "One at a time: status, column or board"),
  properties: {
    id: RECORD_ID, title: text("What to do"), description: text("Details; replaces the old ones"), dueDate: { type: ["string", "null"], description: "Day, YYYY-MM-DD; null takes it off" },
    priority: { type: "string", enum: [...PRIORITY] }, assignee: text("A colleague's name or e-mail"), status: { type: "string", enum: ["todo", "in_progress", "done", "cancelled"] },
    column: text("For a task on a board: the column it goes to, by its name"), board: text("Another board for the task, by its name or id"),
  },
  required: ["id"],
  prepare: (person, { id: taskId, assignee, status, column, board, ...input }) => prepareEdit(person, "task", taskId, async (row) => {
    const to = assignee ? await assigneeOf(person, assignee) : null
    if (status === "cancelled" && row.divisionId) throw new Refused("A task on a board is not cancelled: it is moved or deleted in the CRM.")
    // A task on a board and a task of the list name their states differently.
    const state = status && (row.divisionId ? status : { todo: "pending", in_progress: "in_progress", done: "completed", cancelled: "cancelled" }[status])
    if (column && !row.divisionId) throw new Refused("This task is not on a board, so it has no columns.")
    type Column = { key: string; label: string; mapsToStatus: string }
    const columns: Column[] = column ? await prisma.boardColumn.findMany({ where: { organizationId: person.orgId, divisionId: String(row.divisionId) }, select: { key: true, label: true, mapsToStatus: true }, orderBy: { sortOrder: "asc" } }) : []
    const lane = column ? pickNamed(columns, column, (one) => [one.label, one.key], "column", (one) => one.label) : null
    const now = columns.find((one) => one.key === row.boardColumnKey) ?? columns.find((one) => one.mapsToStatus === row.status)
    if (lane && lane.key === now?.key) throw new Refused("Nothing would change: the task is in this column already.")
    const target = board ? await boardOf(person, board) : null
    const from: { name: string } | null = target && row.divisionId ? await prisma.division.findFirst({ where: { id: String(row.divisionId), organizationId: person.orgId }, select: { name: true } }) : null
    return {
      changes: { ...input, ...(to ? { assignedTo: to.id } : {}), ...(state ? { status: state } : {}), ...(lane ? { boardColumnKey: lane.key } : {}), ...(target ? { divisionId: target.id } : {}) },
      names: { ...(to ? { assignedTo: to.name } : {}), ...(lane ? { boardColumnKey: lane.label } : {}), ...(target ? { divisionId: target.name } : {}) },
      was: { ...(to ? { assignedTo: await nameOf(person.orgId, row.assignedTo) } : {}), ...(lane ? { boardColumnKey: now?.label ?? "" } : {}), ...(target ? { divisionId: from?.name ?? "" } : {}) },
    }
  }, (actor, changes) => updateTaskCommand(actor, taskId, changes)),
})

const updateLead = defineTool({
  title: "Change a lead", needs: { permission: "leads", section: "sales" },
  description: "Change a lead: name, phone, e-mail, interest, notes, status, priority, value or who works on it. Turning a lead into a deal is done in the CRM.",
  input: z.strictObject({
    id, contactName: line(200).optional(), companyName: line(200).optional(), phone: line(50).optional(), email: z.string().trim().email().max(200).optional(),
    interest: line(2000).optional(), notes: line(5000).optional(), status: z.enum(["new", "contacted", "qualified", "lost"]).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(), estimatedValue: amount.optional(), assignee: line(200).optional(),
  }).refine(some, NOTHING),
  properties: {
    id: RECORD_ID, contactName: text("The person's name"), companyName: text("Company"), phone: text("With the country code"), email: text("E-mail"),
    interest: text("What they are interested in"), notes: text("Notes; replaces the old ones"), status: { type: "string", enum: ["new", "contacted", "qualified", "lost"] },
    priority: { type: "string", enum: ["low", "medium", "high"] }, estimatedValue: number("Expected value"), assignee: text("A colleague's name or e-mail"),
  },
  required: ["id"],
  prepare: (person, { id: leadId, assignee, ...input }) => prepareEdit(person, "lead", leadId, async (row) => {
    if (row.status === "converted" && input.status) throw new Refused("This lead has become a deal: its status is not changed any more.")
    const to = assignee ? await assigneeOf(person, assignee, "sales") : null
    return {
      changes: { ...input, ...(to ? { assignedTo: to.id } : {}) },
      names: to ? { assignedTo: to.name } : {}, was: to ? { assignedTo: await nameOf(person.orgId, row.assignedTo) } : {},
    }
  }, (actor, changes) => updateLeadCommand(actor, leadId, changes)),
})

const updateContact = defineTool({
  title: "Change a contact", needs: { permission: "contacts", section: "crm" },
  description: "Change a contact: name, phone, e-mail, job title or company.",
  input: z.strictObject({ id, fullName: line(200).optional(), ...contactInput }).refine(some, NOTHING),
  properties: { id: RECORD_ID, fullName: text("First name and surname"), ...CONTACT_FIELDS },
  required: ["id"],
  prepare: (person, { id: contactId, ...input }) => prepareEdit(person, "contact", contactId, async () => ({
    changes: input, names: input.companyId ? { companyId: await recordOf(person, "company", input.companyId) } : {},
  }), (actor, changes) => updateContactCommand(actor, contactId, changes)),
})

const updateCompany = defineTool({
  title: "Change a company", needs: { permission: "companies", section: "crm" },
  description: "Change a company card: name, phone, e-mail, site, address, director, VÖEN and the like.",
  input: z.strictObject({
    id, name: line(200).optional(), phone: line(50).optional(), email: z.string().trim().email().max(200).optional(), website: line(500).optional(), address: line(500).optional(),
    city: line(100).optional(), country: line(100).optional(), industry: line(100).optional(), description: line(5000).optional(), director: line(200).optional(), voen: line(40).optional(),
  }).refine(some, NOTHING),
  properties: { id: RECORD_ID, name: text("The company's name"), ...COMPANY_TEXTS, director: text("Director"), voen: text("VÖEN, ten digits") },
  required: ["id"],
  prepare: (person, { id: companyId, ...input }) => {
    const voen = voenInput(input.voen)
    if (!voen.ok) throw new Refused("VÖEN is ten digits.")
    return prepareEdit(person, "company", companyId, async () => ({ changes: { ...input, ...(input.voen ? { voen: voen.value } : {}) } }),
      async (actor, { expectedUpdatedAt: _seen, ...changes }) => answered(await updateCompanyAnswer(companyId, changes, { orgId: person.orgId, role: actor.role }), {
        SOURCE_MANAGED: "This company's name, address and phone are kept in 1C and are changed there.",
      }))
  },
})

const updateDeal = defineTool({
  title: "Change a deal", needs: { permission: "deals", section: "sales" },
  description: "Change a deal: name, amount, closing day, notes, who works on it, or its stage. A lost deal needs lostReason. Marking a deal won is done in the CRM: it writes to the customer.",
  input: z.strictObject({
    id, name: line(200).optional(), amount: amount.optional(), currency: currency.optional(), expectedClose: day.nullable().optional(), notes: line(5000).optional(),
    assignee: line(200).optional(), stage: line(100).optional(), lostReason: line(500).optional(), companyId: id.optional(), contactId: id.optional(),
  }).refine(some, NOTHING).refine((input) => !input.lostReason || input.stage, "lostReason goes with a stage"),
  properties: {
    id: RECORD_ID, name: text("Name"), amount: number("Amount"), currency: text("Three letters"), expectedClose: { type: ["string", "null"], description: "Day, YYYY-MM-DD; null takes it off" },
    notes: text("Notes; replaces the old ones"), assignee: text("A colleague's name or e-mail"), stage: text("The stage's name as the CRM shows it"), lostReason: text("Why it was lost"),
    companyId: text("The company's id, from a list"), contactId: text("The contact's id, from a list"),
  },
  required: ["id"],
  prepare: (person, { id: dealId, assignee, stage: wanted, amount: value, lostReason, ...input }) => prepareEdit(person, "deal", dealId, async (row) => {
    if ((value !== undefined || input.currency) && await dealHasLines(person.orgId, dealId)) {
      throw new Refused("This deal's amount is counted from its products: change them in the CRM.")
    }
    const to = assignee ? await assigneeOf(person, assignee, "sales") : null
    const stage = wanted ? await stageOf(person.orgId, row, wanted) : null
    if (stage?.lost && !lostReason) throw new Refused("Ask the person why the deal was lost and pass it as lostReason.")
    if (stage && !stage.lost && lostReason) throw new Refused("lostReason is only for a lost deal.")
    const names: Record<string, string | undefined> = {}
    if (to) names.assignedTo = to.name
    if (stage) names.stage = stage.label
    if (input.companyId) names.companyId = await recordOf(person, "company", input.companyId)
    if (input.contactId) names.contactId = await recordOf(person, "contact", input.contactId)
    return {
      changes: { ...input, ...(value === undefined ? {} : { valueAmount: value }), ...(to ? { assignedTo: to.id } : {}), ...(stage ? { stage: stage.name } : {}), ...(stage?.lost ? { lostReason } : {}) },
      names, was: { ...(to ? { assignedTo: await nameOf(person.orgId, row.assignedTo) } : {}), ...(stage ? { stage: stage.was } : {}) },
      warning: stage ? "If the company has set something to happen on this stage, it will happen, as when the deal is moved by hand." : undefined,
    }
  }, (actor, changes) => updateDealCommand(actor, dealId, changes)),
})

/** The stage a person named, in the deal's own pipeline — never the won one: that writes to the customer. */
async function stageOf(orgId: string, deal: Record<string, unknown>, wanted: string) {
  const [stages, rule] = await Promise.all([
    prisma.pipelineStage.findMany({ where: { organizationId: orgId, isActive: true, ...(deal.pipelineId ? { pipelineId: deal.pipelineId } : {}) }, orderBy: { sortOrder: "asc" }, select: STAGE }) as Promise<Stage[]>,
    dealStageRule(orgId),
  ])
  const label = (stage: Stage) => shownStage(stage.name, stage.displayName, "en")
  const spelled = new Set(stagesNamed(wanted))
  const found = stages.find((stage) => fold(stage.name) === fold(wanted) || fold(stage.displayName ?? "") === fold(wanted))
    ?? stages.find((stage) => spelled.has(canonicalDealStage(stage.name)))
  if (!found) throw new Refused(`No stage «${wanted}» in this deal's pipeline. There are: ${[...new Set(stages.map(label))].join("; ")}. Ask the person.`)
  if (found.isWon || rule.isWon(found.name) || canonicalDealStage(found.name) === "WON") {
    throw new Refused("A deal is marked won in the CRM itself: that starts the survey and other messages to the customer.")
  }
  const current = stages.find((stage) => stage.name === deal.stage)
  return { name: found.name, label: label(found), was: current ? label(current) : String(deal.stage ?? ""), lost: found.isLost || rule.isLost(found.name) || canonicalDealStage(found.name) === "LOST" }
}

export const RECORD_TOOLS = {
  create_task: createTask, add_note: addNote, create_lead: createLead, create_contact: createContact, create_company: createCompany, create_deal: createDeal,
  update_task: updateTask, update_lead: updateLead, update_deal: updateDeal, update_contact: updateContact, update_company: updateCompany,
}
