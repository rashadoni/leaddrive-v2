import { prisma } from "@/lib/prisma"
import { canRead, checkPermission } from "@/lib/permissions"
import { mayManageProduction, maySellFromDeal, mayWorkOnStage } from "@/lib/manufacturing/access"
import { PROBLEMS, productionNumber } from "@/lib/manufacturing/order-state"
import { workshopPeople } from "@/lib/manufacturing/people"
import { MAX_ORDER_QUANTITY } from "@/lib/manufacturing/recipe"
import { workshopContext } from "@/lib/manufacturing/settings"
import { z } from "zod"
import type { McpPerson } from "./person"
import { moduleOpen } from "./sections"
import { Refused, changesOf, day, dayText, defineTool, idOrNumber, line, lines, pickNamed, recordOf, sendAsPerson, text } from "./write-kit"
import { nameOf } from "./write-records"

/** The workshop's orders and their stages. Handing an order to the customer and cancelling it stay buttons of the CRM. */

const open = (person: McpPerson) => moduleOpen(person, "manufacturing") && canRead(person.role, "manufacturing")
const mayManage = (person: McpPerson) => open(person) && mayManageProduction(person.role)
const mayOrder = (person: McpPerson) => mayManage(person) || (open(person) && maySellFromDeal(person.role) && checkPermission(person.role, "deals", "read"))
const need = (allowed: boolean) => { if (!allowed) throw new Refused("This person may not do this in the production.") }

const WORDS: Record<string, string> = {
  CLOSED: "This order is handed over or cancelled: it is not changed any more.", DUE_IN_PAST: "The day is already past.", SPEC_EMPTY: "This product has no stages of work yet: they are described in the CRM first.",
  NOT_YOUR_STAGE: "This stage is given to somebody else.", ALREADY_STARTED: "This stage is already started.", PREVIOUS_NOT_DONE: "The stage before it is not finished yet.",
  ALREADY_DONE: "This stage is already finished.", NOT_STARTED: "This stage is not started yet.", MINUTES_REQUIRED: "Ask the person how many minutes the work took and pass it as minutes.",
  NEXT_STARTED: "The next stage is already started: this one is not opened again.", NO_PROBLEM: "This order has no problem reported.", PERSON_NOT_HERE: "This colleague does not work with the production.",
  DEAL_NOT_FOUND: "RECORD_NOT_FOUND", SPEC_NOT_FOUND: "RECORD_NOT_FOUND", NOT_FOUND: "RECORD_NOT_FOUND",
}
const made = (id: string) => ({ type: "production_order", id, href: `/manufacturing/orders/${id}` })

type Stage = { id: string; name: string; status: string; assigneeId: string | null }
type Order = { id: string; seq: number; name: string; status: string; dueDate: Date; masterId: string | null; note: string | null; problem: string | null; updatedAt: Date; stages: Stage[] }
async function orderOf(orgId: string, wanted: string): Promise<Order> {
  const row: Order | null = await prisma.productionOrder.findFirst({
    where: { organizationId: orgId, ...idOrNumber(wanted, "[İIiı]S") },
    select: { id: true, seq: true, name: true, status: true, dueDate: true, masterId: true, note: true, problem: true, updatedAt: true, stages: { select: { id: true, name: true, status: true, assigneeId: true }, orderBy: { sortOrder: "asc" } } },
  })
  if (!row) throw new Refused("RECORD_NOT_FOUND")
  if (row.status === "delivered" || row.status === "cancelled") throw new Refused(WORDS.CLOSED)
  return row
}
const called = (row: Order) => `${productionNumber(row.seq)} ${row.name}`
const colleague = async (orgId: string, wanted: string) => pickNamed(await workshopPeople(orgId), wanted, (one) => [one.name, one.id], "who works with the production", (one) => one.name)

const createOrder = defineTool({
  title: "Create a production order", needs: { permission: "manufacturing", section: "manufacturing" }, offered: mayOrder,
  description: "Give the workshop an order: a product from its specifications, how many and by what day. A seller creates it only for a deal.",
  input: z.strictObject({
    product: line(300), quantity: z.number().finite().min(0.01).max(MAX_ORDER_QUANTITY), dueDate: day, master: line(200).optional(), note: line(2000).optional(), customer: line(200).optional(), dealId: line(64).optional(),
  }).refine((input) => !(input.customer && input.dealId), "With a deal the customer is the deal's own"),
  properties: {
    product: text("The product's name or id, from manufacturing/specs"), quantity: { type: "number" }, dueDate: text("Ready by, YYYY-MM-DD"), master: text("Who answers for it: a colleague's name"),
    note: text("Note for the workshop"), customer: text("For whom, when there is no deal"), dealId: text("The deal's id, from a list"),
  },
  required: ["product", "quantity", "dueDate"],
  prepare: async (person, input) => {
    need(mayOrder(person))
    if (!mayManage(person) && !input.dealId) throw new Refused("This person orders only for a deal. Ask which one and pass dealId.")
    const { orgId } = person
    const [specs, master, deal, { today }] = await Promise.all([
      prisma.productionSpec.findMany({ where: { organizationId: orgId, archivedAt: null }, select: { id: true, name: true, unit: true }, orderBy: { name: "asc" } }) as Promise<Array<{ id: string; name: string; unit: string | null }>>,
      input.master ? colleague(orgId, input.master) : null, input.dealId ? recordOf(person, "deal", input.dealId) : undefined, workshopContext(orgId),
    ])
    const spec = pickNamed(specs, input.product, (one) => [one.name, one.id], "product", (one) => one.name)
    if (input.dueDate < today) throw new Refused(WORDS.DUE_IN_PAST)
    const body = {
      specId: spec.id, quantity: input.quantity, dueDate: input.dueDate, ...(master ? { masterId: master.id } : {}), ...(input.note ? { note: input.note } : {}),
      ...(input.customer ? { customerName: input.customer } : {}), ...(input.dealId ? { dealId: input.dealId } : {}),
    }
    return {
      shown: lines({ product: `${spec.name} × ${input.quantity}${spec.unit ? ` ${spec.unit}` : ""}`, "ready by": input.dueDate, "answers for it": master?.name, deal, customer: input.customer, note: input.note }),
      warning: master ? `${master.name} will be notified.` : "Whoever runs the workshop will be notified.",
      payload: body,
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/manufacturing/orders", async () => (await import("@/app/api/v1/manufacturing/orders/route")).POST, { body, words: WORDS }) as { data: { id: string } }
        return made(data.id)
      },
    }
  },
})

const updateOrder = defineTool({
  title: "Change a production order", needs: { permission: "manufacturing", section: "manufacturing" }, offered: mayManage,
  description: "Change a production order: its day, who answers for it, its note; or say that its reported problem is solved. Handing over to the customer and cancelling are done in the CRM.",
  input: z.strictObject({ id: line(64), dueDate: day.optional(), master: line(200).optional(), note: line(2000).optional(), problemSolved: z.literal(true).optional() })
    .refine((input) => input.problemSolved ? Object.keys(input).length === 2 : Object.keys(input).length > 1, "Name what to change; problemSolved goes alone"),
  properties: {
    id: text("Its id or number, İS-0001"), dueDate: text("Ready by, YYYY-MM-DD"), master: text("Who answers for it: a colleague's name"), note: text("Replaces the old note"), problemSolved: { type: "boolean", enum: [true], description: "true — the problem is solved" },
  },
  required: ["id"],
  prepare: async (person, input) => {
    need(mayManage(person))
    const row = await orderOf(person.orgId, input.id)
    const version = row.updatedAt.toISOString()
    if (input.problemSolved) {
      if (!row.problem) throw new Refused(WORDS.NO_PROBLEM)
      const body = { action: "resolve" }
      return {
        shown: lines({ order: called(row), problem: `${row.problem} → solved` }), version, payload: { order: row.id, ...body },
        make: async () => {
          await sendAsPerson(person, "POST", `/api/v1/manufacturing/orders/${row.id}/actions`, async () => (await import("@/app/api/v1/manufacturing/orders/[id]/actions/route")).POST, { params: { id: row.id }, body, words: WORDS })
          return made(row.id)
        },
      }
    }
    const [master, was, { today }] = await Promise.all([input.master ? colleague(person.orgId, input.master) : null, nameOf(person.orgId, row.masterId), workshopContext(person.orgId)])
    if (input.dueDate && input.dueDate !== dayText(row.dueDate) && input.dueDate < today) throw new Refused(WORDS.DUE_IN_PAST)
    const body = { ...(input.dueDate ? { dueDate: input.dueDate } : {}), ...(master ? { masterId: master.id } : {}), ...(input.note ? { note: input.note } : {}) }
    return {
      shown: { order: called(row), ...changesOf({ "ready by": [dayText(row.dueDate), input.dueDate], "answers for it": master?.id === row.masterId ? [null, undefined] : [was, master?.name], note: [row.note, input.note] }) },
      version, payload: { order: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/manufacturing/orders/${row.id}`, async () => (await import("@/app/api/v1/manufacturing/orders/[id]/route")).PATCH, { params: { id: row.id }, body, words: WORDS })
        return made(row.id)
      },
    }
  },
})

const ACTIONS = ["start", "finish", "problem", "reopen", "assign"] as const
const updateStage = defineTool({
  title: "Move a stage of production", needs: { permission: "manufacturing", section: "manufacturing" }, offered: open,
  description: "Start or finish a stage of a production order, report a problem on it, give it to a colleague, or open a finished one again. A worker does it with their own stages, the head of the workshop with any.",
  input: z.strictObject({
    id: line(64), stage: line(200), action: z.enum(ACTIONS), minutes: z.number().int().min(1).max(100_000).optional(), problem: z.enum(PROBLEMS).optional(), note: line(500).optional(), worker: line(200).optional(),
  }).superRefine((input, context) => {
    const wrong = (message: string) => context.addIssue({ code: "custom", message })
    if ((input.action === "problem") !== Boolean(input.problem)) wrong("problem is named with the action problem, and only with it")
    if ((input.action === "assign") !== Boolean(input.worker)) wrong("worker is named with the action assign, and only with it")
    if (input.minutes !== undefined && input.action !== "finish") wrong("minutes are only for finish")
    if (input.note !== undefined && input.action !== "problem") wrong("note is only for a problem")
  }),
  properties: {
    id: text("The order's id or number, İS-0001"), stage: text("The stage's name or id, from manufacturing/orders/[id]"), action: { type: "string", enum: [...ACTIONS] },
    minutes: { type: "integer", description: "For finish: how long the work took; left out — by the clock" }, problem: { type: "string", enum: [...PROBLEMS] }, note: text("What is wrong"), worker: text("For assign: the colleague's name"),
  },
  required: ["id", "stage", "action"],
  prepare: async (person, input) => {
    need(open(person))
    const row = await orderOf(person.orgId, input.id)
    const stage = pickNamed(row.stages, input.stage, (one) => [one.name, one.id], "stage", (one) => one.name)
    if (!mayWorkOnStage(person.role, person.userId, stage)) throw new Refused(WORDS.NOT_YOUR_STAGE)
    const { action } = input
    if (action === "assign" || action === "reopen") need(mayManage(person))
    const at = row.stages.indexOf(stage)
    if (action === "start" && stage.status !== "waiting") throw new Refused(stage.status === "done" ? WORDS.ALREADY_DONE : WORDS.ALREADY_STARTED)
    if (action === "start" && at > 0 && row.stages[at - 1].status !== "done") throw new Refused(WORDS.PREVIOUS_NOT_DONE)
    if (action === "finish" && stage.status !== "running") throw new Refused(stage.status === "done" ? WORDS.ALREADY_DONE : WORDS.NOT_STARTED)
    if ((action === "problem" || action === "assign") && stage.status === "done") throw new Refused(WORDS.ALREADY_DONE)
    if (action === "reopen" && stage.status !== "done") throw new Refused("This stage is not finished: there is nothing to open again.")
    if (action === "reopen" && row.stages[at + 1] && row.stages[at + 1].status !== "waiting") throw new Refused(WORDS.NEXT_STARTED)
    const [worker, was] = await Promise.all([input.worker ? colleague(person.orgId, input.worker) : null, nameOf(person.orgId, stage.assigneeId)])
    const body = {
      action, ...(input.minutes === undefined ? {} : { minutes: input.minutes }), ...(input.problem ? { problem: input.problem, ...(input.note ? { note: input.note } : {}) } : {}), ...(worker ? { assigneeId: worker.id } : {}),
    }
    const becomes = { start: "running", finish: "done", reopen: "running" } as const
    return {
      shown: lines({
        order: called(row), stage: stage.name, state: action in becomes ? `${stage.status} → ${becomes[action as keyof typeof becomes]}` : undefined,
        "time spent": action === "finish" ? (input.minutes ? `${input.minutes} min` : "by the clock") : undefined, problem: input.problem, note: input.note,
        ...(worker ? changesOf({ "done by": [was, worker.name] }) : {}),
      }),
      warning: action === "finish" && at === row.stages.length - 1 ? "This is the last stage: the order becomes ready, and whoever answers for it is notified." : action === "problem" ? "Whoever runs the order will be notified." : undefined,
      version: JSON.stringify([row.updatedAt, row.stages.map((one) => [one.id, one.status, one.assigneeId])]),
      payload: { order: row.id, stage: stage.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/manufacturing/orders/${row.id}/stages/${stage.id}`, async () => (await import("@/app/api/v1/manufacturing/orders/[id]/stages/[stageId]/route")).PATCH, { params: { id: row.id, stageId: stage.id }, body, words: WORDS })
        return made(row.id)
      },
    }
  },
})

export const PRODUCTION_TOOLS = { create_production_order: createOrder, update_production_order: updateOrder, update_production_stage: updateStage }
