import { createHash, randomUUID } from "node:crypto"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithAuditActor } from "@/lib/audit-actor-context"
import { checkPermission } from "@/lib/permissions"
import { hasModule } from "@/lib/modules"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { CONFIRM_LIFETIME_MS, WRITES_PER_DAY } from "./config"
import type { McpPerson } from "./person"
import type { McpCaller } from "./tools"
import { openSigned, signed } from "./tokens"
import { Refused, type Made, type Prepared, type WriteToolDefinition } from "./write-kit"
import { LOYALTY_TOOLS } from "./write-loyalty"
import { MARKETING_TOOLS } from "./write-marketing"
import { MEETING_TOOLS } from "./write-meetings"
import { PROCUREMENT_TOOLS } from "./write-procurement"
import { PRODUCTION_TOOLS } from "./write-production"
import { RECORD_TOOLS } from "./write-records"
import { ROUTE_TOOLS } from "./write-routes"
import { SALES_TOOLS } from "./write-sales"
import { SOCIAL_TOOLS } from "./write-social"
import { STOCK_DRAFTS, STOCK_TOOLS } from "./write-stock"
import { TASK_WORK_TOOLS } from "./write-task-work"
import { TICKET_TOOLS } from "./write-tickets"

/**
 * What a connected assistant may write (owner, 2026-12-23: «давай, начинай вторую версию», then «делай всё»): records,
 * meetings, and quotes, invoices and contracts as drafts; since 2026-12-25 («начинай») tickets, stock documents and field
 * routes, the last two as drafts too: goods move and an employee is told only from the CRM; since 2026-12-26 («давай») a
 * task's comments and checklist, purchases (an order to a supplier as a draft), services and results of meetings, and
 * the workshop; since 2026-12-27 («маркетинг, лояльность, соцсети») segments, letter templates, campaigns as drafts,
 * rewards switched off, and what is decided about a finding. Money and staff are never written from here (owner, 2026-12-26: «деньги и кадры… не включай, думаю рискованно»):
 * no payments, accounting, cash desk, deposits or personnel; nor loyalty points: they pay at the till, and the customer is
 * told of every movement in WhatsApp. Nothing here deletes, sends to a customer or signs: the
 * server cannot tell the person's «yes» from the assistant's own, so what cannot be taken back keeps its button in the
 * CRM. A new kind needs its own decision by the owner.
 *
 * Two steps, held by the server and not by the model's manners: the first call writes nothing and answers with what
 * would be written and a confirmation; the second must carry the same arguments and that confirmation, and writes
 * exactly what was shown. One confirmation writes once, however many times it is sent. The records are made by the
 * CRM's own commands, so their rules, notices and history are those of a record made by hand.
 *
 * None of it spends the company's AI budget: the thinking is done by the person's own Claude or ChatGPT.
 */
const TOOLS: Record<string, WriteToolDefinition> = {
  ...RECORD_TOOLS, ...MEETING_TOOLS, ...SALES_TOOLS, ...TICKET_TOOLS, ...STOCK_TOOLS, ...ROUTE_TOOLS,
  ...TASK_WORK_TOOLS, ...PROCUREMENT_TOOLS, ...PRODUCTION_TOOLS,
  ...MARKETING_TOOLS, ...LOYALTY_TOOLS, ...SOCIAL_TOOLS,
}
export const WRITE_TOOL_NAMES = Object.keys(TOOLS)
export const isWriteTool = (name: string) => Object.hasOwn(TOOLS, name)
const isEdit = (name: string) => /^(update|move|cancel)_/.test(name)

const CONFIRM = { type: "string", description: "Leave out on the first call. On the second, the confirmation the first one answered with — only after the person said yes to what it showed." }
const TWO_STEPS = " Two steps: without `confirmation` it only answers what would be written."

/** Inside `runWithTenant`. Offered only where the person could do the same in the CRM. */
export function writeToolsFor(person: McpPerson) {
  return Object.entries(TOOLS).filter(([, { needs, offered }]) =>
    offered ? offered(person) : hasModule(person.org, needs.section) && checkPermission(person.role, needs.permission, "write"),
  ).map(([name, { title, description, properties, required }]) => ({
    name, title, description: description + TWO_STEPS,
    inputSchema: { type: "object" as const, properties: { ...properties, confirmation: CONFIRM }, required, additionalProperties: false },
    // An edit replaces what was there: the assistant's own app should ask before it too.
    annotations: { title, readOnlyHint: false, destructiveHint: isEdit(name), idempotentHint: true, openWorldHint: false },
  }))
}

type Answer = { success: boolean; data?: unknown; error?: string }
const digestOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url")
const NOT_THESE = "This confirmation is not for these details. Call again without it, show the person the new preview and ask them."

/** Inside `runWithTenant`. */
export async function runWriteTool(caller: McpCaller, name: string, args: Record<string, unknown>, now: Date): Promise<Answer> {
  const { person } = caller
  try {
    const { confirmation: given, ...sent } = args
    if (given !== undefined && (typeof given !== "string" || given.length > 2000)) throw new Refused("Invalid confirmation")
    const read = TOOLS[name].input.safeParse(sent)
    if (!read.success) throw new Refused(`Invalid details: ${read.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`.trim()).join("; ")}`)
    const asked = digestOf([caller.connectionId, name, read.data])
    const opened = given ? openSigned("confirm", given)?.split(".") ?? [] : []
    const [id, until, forArgs, forPayload, forVersion] = opened
    if (given && (opened.length !== 5 || forArgs !== asked)) return { success: false, error: NOT_THESE }
    if (given) {
      // Before the record is read again: an edit already made has changed what a second look would find.
      const made = await madeAlready(person, id)
      if (made) return repeated(name, made)
      if (Number(until) <= now.getTime()) return { success: false, error: "The preview is out of date. Call again without `confirmation` and ask the person again." }
    }
    const prepared = await TOOLS[name].prepare(person, read.data, now)
    // Of what would be written, names resolved: a colleague renamed or a record gone since is a new preview.
    const payload = digestOf(prepared.payload)
    const version = digestOf(prepared.version ?? null)
    if (!given) return preview(name, prepared, [asked, payload, version].join("."), now)
    if (forPayload !== payload) return { success: false, error: NOT_THESE }
    if (forVersion !== version) return { success: false, error: "The record has changed since it was shown. Call again without `confirmation`, show the person the new preview and ask them." }
    const today = await prisma.mcpWrite.count({ where: { organizationId: person.orgId, userId: person.userId, createdAt: { gt: new Date(now.getTime() - 86_400_000) } } })
    if (today >= WRITES_PER_DAY) return { success: false, error: "Enough has been created through assistants today. The rest is created in the CRM itself." }
    return await runWithAuditActor({ userId: person.userId, principalType: "session" }, () => write(caller, name, id, prepared))
  } catch (error) {
    if (error instanceof Refused || error instanceof CrmCommandError) return { success: false, error: error.message }
    throw error
  }
}

const verb = (name: string, is: boolean) => (isEdit(name) ? { changed: is } : { created: is })

function preview(name: string, prepared: Prepared, digests: string, now: Date): Answer {
  const what = isEdit(name) ? "wouldChange" : "wouldCreate"
  return {
    success: true,
    data: {
      ...verb(name, false), [what]: prepared.shown, ...(prepared.warning ? { warning: prepared.warning } : {}),
      confirmation: signed("confirm", `${randomUUID()}.${now.getTime() + CONFIRM_LIFETIME_MS}.${digests}`),
      next: `Nothing is written yet. Show the person every line of ${what} and the warning, and ask. Only after their own «yes» repeat the call with the same details and this confirmation.`,
    },
  }
}

const HREF: Record<string, (id: string) => string> = {
  task: (id) => `/tasks/${id}`, lead: (id) => `/leads/${id}`, deal: (id) => `/deals/${id}`, contact: (id) => `/contacts/${id}`, company: (id) => `/companies/${id}`,
  quote: (id) => `/quotes/${id}`, invoice: (id) => `/invoices/${id}`, contract: (id) => `/contracts/${id}`, booking: (id) => `/meetings?booking=${id}`,
  ticket: (id) => `/tickets/${id}`, ticket_comment: () => "/tickets", mtm_route: () => "/mtm/routes",
  purchase_request: (id) => `/procurement/requests/${id}`, purchase_order: (id) => `/procurement/orders/${id}`, supplier: () => "/procurement/suppliers",
  production_order: (id) => `/manufacturing/orders/${id}`, booking_page: () => "/meetings/services",
  campaign: (id) => `/campaigns/${id}`, segment: () => "/segments", email_template: () => "/email-templates", loyalty_reward: () => "/loyalty/builder", social_mention: () => "/social-monitoring",
  ...Object.fromEntries(STOCK_DRAFTS.map(({ type, page }) => [type, (id: string) => `${page}/${id}`])),
}
const done = (name: string, made: Made, again: boolean): Answer =>
  ({ success: true, data: { ...verb(name, true), ...(again ? (isEdit(name) ? { alreadyChanged: true } : { alreadyCreated: true }) : {}), ...made } })

/** What this confirmation has already made; `unfinished` — its first press is still at work, or was cut off. */
async function madeAlready(person: McpPerson, id: string): Promise<Made | "unfinished" | null> {
  const row: { entityType: string | null; entityId: string | null } | null = await prisma.mcpWrite.findUnique({
    where: { organizationId_id: { organizationId: person.orgId, id } }, select: { entityType: true, entityId: true },
  })
  if (!row) return null
  return row.entityType && row.entityId ? { type: row.entityType, id: row.entityId, href: HREF[row.entityType]?.(row.entityId) ?? null } : "unfinished"
}

const repeated = (name: string, made: Made | "unfinished"): Answer => made === "unfinished"
  ? { success: false, error: "This is being written, or was cut off half way. Look in the CRM whether it is there before asking for it again." }
  : done(name, made, true)

/**
 * The confirmation's number is taken first and committed, so two presses meet there and not in two tasks. The command
 * then runs exactly as from the CRM's screen, NOT inside a transaction of ours: a refusal must leave the number free,
 * and a command's own notices go out only once it has committed.
 */
async function write({ person, connectionId }: McpCaller, name: string, id: string, prepared: Prepared): Promise<Answer> {
  const key = { organizationId_id: { organizationId: person.orgId, id } }
  try {
    await prisma.mcpWrite.create({ data: { organizationId: person.orgId, id, connectionId, userId: person.userId, tool: name } })
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error
    return repeated(name, await madeAlready(person, id) ?? "unfinished")
  }
  let made: Made
  try {
    made = await prepared.make(createRestActorContext({ organizationId: person.orgId, userId: person.userId, role: person.role }), id)
  } catch (error) {
    // Refused by the CRM's own rules: nothing was made, and the person may correct it. Anything else stays taken.
    if (error instanceof Refused || error instanceof CrmCommandError) await prisma.mcpWrite.delete({ where: key })
    throw error
  }
  await prisma.mcpWrite.update({ where: key, data: { entityType: made.type, entityId: made.id } })
  await logAudit(person.orgId, "mcp_write", made.type, made.id, name, { userId: person.userId, newValue: { through: "MCP Connect", connectionId } })
  return done(name, made, false)
}
