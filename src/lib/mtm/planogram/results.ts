import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { fieldScopeAgentIdWhere } from "@/lib/mtm/field-access"
import { activeFieldAssignmentWindow } from "@/lib/mtm/field-scope"
import { weekStartKey } from "@/lib/mtm/panel-attention"
import { notifyAgentOfAssignedTask } from "@/lib/mtm/task-assigned-notify"
import { quickTaskDueDate } from "@/lib/mtm/task-quick-due"
import { AGENT_LANGUAGE_SELECT, agentLanguage } from "@/lib/mtm/agent-language"
import { dateInputValueInTimezone, localDateTimeToUtc } from "@/lib/timezone"
import { writeMtmAudit } from "@/lib/mtm-audit"
import type { PlanogramContext } from "@/lib/mtm/planogram/access"
import { ownShare, percentOf, readVersionShelves, type Marks, type VersionShelf } from "@/lib/mtm/planogram/shelf"
import { targetStoresWhere, type Target } from "@/lib/mtm/planogram/stores"
import { planogramLocale, planogramWords } from "@/lib/mtm/planogram/words"

/**
 * How the stores kept their shelves this week. A store's planogram is judged
 * by the last look at it within the week; a photo that could not be judged
 * counts for nothing. The week's figure is the plain average of the stores in
 * the table below it, so anybody can add it up.
 */

type CheckRow = {
  id: string
  planogramId: string
  versionId: string
  customerId: string
  agentId: string
  marks: unknown
  expectedFacings: number
  presentFacings: number
  rivalFacings: number | null
  extraOwnFacings: number | null
  checkedAt: Date
  customer: { id: string; name: string }
  agent: { id: string; name: string }
}
export type CheckedShelf = CheckRow & { planogramName: string; shelves: VersionShelf[] }

export type MissingProduct = { productId: string; name: string; imageId: string | null; missing: number; few: number; stores: { checkId: string; customerId: string; agentId: string; planogramName: string }[] }
export type StoreResult = { customerId: string; name: string; agentName: string; percent: number; share: number | null; lacks: { productId: string; name: string; imageId: string | null }[] }

/** Pure: the week's last look at each shelf → stores, weakest first, and what is missing most. */
export function summarizeWeek(checks: readonly CheckedShelf[]) {
  const last = new Map<string, CheckedShelf>()
  for (const check of [...checks].sort((a, b) => a.checkedAt.getTime() - b.checkedAt.getTime())) last.set(`${check.planogramId}:${check.customerId}`, check)
  const stores = new Map<string, StoreResult & { expected: number; present: number; at: number; own: number; rival: number; extraOwn: number; counted: boolean }>()
  const products = new Map<string, MissingProduct>()
  for (const check of last.values()) {
    const store = stores.get(check.customerId) ?? { customerId: check.customerId, name: check.customer.name, agentName: check.agent.name, percent: 0, share: null, lacks: [], expected: 0, present: 0, at: 0, own: 0, rival: 0, extraOwn: 0, counted: false }
    store.expected += check.expectedFacings
    store.present += check.presentFacings
    if (check.rivalFacings !== null) {
      store.counted = true
      store.own += check.presentFacings
      store.rival += check.rivalFacings
      store.extraOwn += check.extraOwnFacings ?? 0
    }
    if (check.checkedAt.getTime() > store.at) Object.assign(store, { at: check.checkedAt.getTime(), agentName: check.agent.name })
    // One product may stand on two shelves: it is missing only where none of it stands.
    const perProduct = new Map<string, { name: string; imageId: string | null; planned: number; present: number }>()
    check.shelves.forEach((shelf, s) => shelf.items.forEach((item, i) => {
      const mark = (check.marks as Marks)[`${s}:${i}`]
      const row = perProduct.get(item.productId) ?? { name: item.name, imageId: item.imageId, planned: 0, present: 0 }
      row.planned += item.facings
      row.present += mark ? mark.present : item.facings
      perProduct.set(item.productId, row)
    }))
    for (const [productId, row] of perProduct) {
      if (row.present >= row.planned) continue
      const product = products.get(productId) ?? { productId, name: row.name, imageId: row.imageId, missing: 0, few: 0, stores: [] }
      if (row.present === 0) {
        product.missing += 1
        product.stores.push({ checkId: check.id, customerId: check.customerId, agentId: check.agentId, planogramName: check.planogramName })
        if (!store.lacks.some((lack) => lack.productId === productId)) store.lacks.push({ productId, name: row.name, imageId: row.imageId })
      } else product.few += 1
      products.set(productId, product)
    }
    stores.set(check.customerId, store)
  }
  const rows: StoreResult[] = [...stores.values()]
    .map(({ expected, present, at: _at, own, rival, extraOwn, counted, ...store }) => ({ ...store, percent: percentOf(present, expected), share: ownShare(own, counted ? { rival, extraOwn } : null) }))
    .sort((a, b) => a.percent - b.percent || a.name.localeCompare(b.name))
  const shares = rows.flatMap((store) => (store.share === null ? [] : [store.share]))
  return {
    share: shares.length ? Math.round(shares.reduce((sum, value) => sum + value, 0) / shares.length) : null,
    percent: rows.length ? Math.round(rows.reduce((sum, store) => sum + store.percent, 0) / rows.length) : null,
    stores: rows,
    products: [...products.values()].sort((a, b) => b.missing - a.missing || b.few - a.few || a.name.localeCompare(b.name)),
  }
}

/** Monday of the week that holds `key`, and the instants it starts and ends at. */
export function weekRange(key: string, timezone: string) {
  const monday = weekStartKey(key)
  const at = (day: string) => localDateTimeToUtc(`${day}T00:00`, timezone)
  return { monday, sunday: addDateKeyDays(monday, 6), from: at(monday), to: at(addDateKeyDays(monday, 7)), previousFrom: at(addDateKeyDays(monday, -7)) }
}

async function checkedShelves(ctx: Pick<PlanogramContext, "orgId" | "scope">, from: Date, to: Date): Promise<CheckedShelf[]> {
  const rows: CheckRow[] = await prisma.mtmPlanogramCheck.findMany({
    where: { organizationId: ctx.orgId, scored: true, checkedAt: { gte: from, lt: to }, ...fieldScopeAgentIdWhere(ctx.scope) },
    orderBy: { checkedAt: "asc" },
    select: {
      id: true, planogramId: true, versionId: true, customerId: true, agentId: true, marks: true, expectedFacings: true, presentFacings: true, rivalFacings: true, extraOwnFacings: true, checkedAt: true,
      customer: { select: { id: true, name: true } }, agent: { select: { id: true, name: true } },
    },
  })
  const versions: { id: string; name: string; shelves: unknown }[] = rows.length
    ? await prisma.mtmPlanogramVersion.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(rows.map((row) => row.versionId))] } }, select: { id: true, name: true, shelves: true } })
    : []
  const byId = new Map(versions.map((version) => [version.id, { name: version.name, shelves: readVersionShelves(version.shelves) }]))
  return rows.map((row) => ({ ...row, planogramName: byId.get(row.versionId)?.name ?? "", shelves: byId.get(row.versionId)?.shelves ?? [] }))
}

const taskKey = (checkId: string, productId: string) => `planogram-missing:${checkId}:${productId}`

async function tasksGiven(orgId: string, products: readonly MissingProduct[]): Promise<Set<string>> {
  const keys = products.flatMap((product) => product.stores.map((store) => taskKey(store.checkId, product.productId)))
  if (!keys.length) return new Set()
  const rows: { sourceKey: string | null }[] = await prisma.mtmTask.findMany({
    where: { organizationId: orgId, sourceKey: { in: keys }, deletedAt: null },
    select: { sourceKey: true },
  })
  return new Set(rows.map((row) => row.sourceKey!))
}

export async function weekResults(ctx: PlanogramContext, week: string | null, now = new Date()) {
  const today = dateInputValueInTimezone(now, ctx.timezone)
  const range = weekRange(week ?? today, ctx.timezone)
  const [checks, before, targets] = await Promise.all([
    checkedShelves(ctx, range.from, range.to),
    checkedShelves(ctx, range.previousFrom, range.from),
    prisma.mtmPlanogramTarget.findMany({
      where: { organizationId: ctx.orgId, planogram: { archivedAt: null, publishedNumber: { gt: 0 } } },
      select: { customerId: true, objectType: true, category: true },
    }) as Promise<Target[]>,
  ])
  const summary = summarizeWeek(checks)
  const given = await tasksGiven(ctx.orgId, summary.products)
  const inReach: Prisma.MtmCustomerWhereInput = ctx.scope.kind === "agents"
    ? { agentAssignments: { some: { agentId: { in: ctx.scope.agentIds }, ...activeFieldAssignmentWindow(now) } } }
    : {}
  const planned = targets.length ? await prisma.mtmCustomer.count({ where: { AND: [targetStoresWhere(ctx.orgId, targets), inReach] } }) : 0
  return {
    week: { monday: range.monday, sunday: range.sunday, current: range.monday === weekStartKey(today) },
    percent: summary.percent,
    share: summary.share,
    previousPercent: summarizeWeek(before).percent,
    checkedStores: summary.stores.length,
    plannedStores: Math.max(planned, summary.stores.length),
    stores: summary.stores,
    products: summary.products.map(({ stores, ...product }) => ({
      ...product,
      tasked: stores.length > 0 && stores.every((store) => given.has(taskKey(store.checkId, product.productId))),
    })),
  }
}

/**
 * «Give a task»: one task per store where the product is missing, to the agent
 * who serves it. An agent of several such stores hears once, not once a store.
 * Pressed twice, the second press finds the tasks and gives none.
 */
export async function giveMissingTasks(ctx: PlanogramContext, input: { productId: string; week: string }, now = new Date()) {
  const range = weekRange(input.week, ctx.timezone)
  const summary = summarizeWeek(await checkedShelves(ctx, range.from, range.to))
  const product = summary.products.find((row) => row.productId === input.productId)
  if (!product?.stores.length) return null
  const agentsById = new Map(((await prisma.mtmAgent.findMany({
    where: { organizationId: ctx.orgId, id: { in: [...new Set(product.stores.map((store) => store.agentId))] }, status: "ACTIVE", fieldDeletedAt: null },
    select: { id: true, ...AGENT_LANGUAGE_SELECT },
  })) as ({ id: string } & NonNullable<Parameters<typeof agentLanguage>[0]>)[]).map((agent) => [agent.id, agent]))
  const dueDate = quickTaskDueDate("tomorrow", now, ctx.timezone)
  const created: { id: string; agentId: string; title: string }[] = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`planogram-missing:${ctx.orgId}:${product.productId}`}, 0))`
    const keys = product.stores.map((store) => taskKey(store.checkId, product.productId))
    const has = new Set((await tx.mtmTask.findMany({ where: { organizationId: ctx.orgId, sourceKey: { in: keys }, deletedAt: null }, select: { sourceKey: true } })).map((row) => row.sourceKey))
    const tasks: { id: string; agentId: string; title: string }[] = []
    for (const store of product.stores) {
      const sourceKey = taskKey(store.checkId, product.productId)
      const agent = agentsById.get(store.agentId)
      if (has.has(sourceKey) || !agent) continue
      const words = planogramWords(planogramLocale(agentLanguage(agent)))
      const task = await tx.mtmTask.create({
        data: {
          organizationId: ctx.orgId, agentId: agent.id, customerId: store.customerId, priority: "MEDIUM", dueDate, sourceKey,
          title: words.missingTask(product.name).slice(0, 200), description: words.missingTaskNote(store.planogramName),
        },
        select: { id: true, agentId: true, title: true },
      })
      await tx.mtmTaskEvent.create({
        data: {
          organizationId: ctx.orgId, taskId: task.id, agentId: agent.id, type: "CREATED", occurredAt: now, toStatus: "PENDING",
          evidence: { kind: "MTM_TASK_CREATED", actorUserId: ctx.auth.userId, actorName: ctx.auth.name, channel: "planogram" },
        },
      })
      tasks.push(task)
    }
    return tasks
  })
  for (const agentId of new Set(created.map((task) => task.agentId))) {
    const own = created.filter((task) => task.agentId === agentId)
    const words = planogramWords(planogramLocale(agentLanguage(agentsById.get(agentId))))
    await notifyAgentOfAssignedTask({
      organizationId: ctx.orgId, taskId: own[0].id, agentId, taskTitle: own.length > 1 ? words.missingTaskMany(product.name, own.length) : own[0].title,
      dueDate, timezone: ctx.timezone, giverAgentId: ctx.actor.agentId, giverName: ctx.auth.name || null, now,
    }).catch((error) => console.warn("[MTM/planograms] agent notice failed", error))
  }
  if (created.length) {
    await writeMtmAudit({
      organizationId: ctx.orgId, agentId: null, action: "PLANOGRAM_MISSING_TASKS", entity: "planogram", entityId: product.productId,
      metadataKind: "planogram_missing_tasks", newData: { product: product.name, tasks: created.length },
    }).catch((error) => console.warn("[MTM/planograms] audit failed", error))
  }
  return { tasks: created.length, withoutAgent: product.stores.filter((store) => !agentsById.has(store.agentId)).length }
}
