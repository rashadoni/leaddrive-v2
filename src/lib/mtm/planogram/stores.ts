import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { coerceMtmBooleanSetting } from "@/lib/mtm/setting-values"
import { activeFieldAssignmentWindow, customerScopeForActor, customerVisibleRouteWhere } from "@/lib/mtm/field-scope"

/**
 * Which stores a planogram is for and which agents serve them. A target is one
 * store or every store of a type and category, so a store opened tomorrow gets
 * the planogram by itself; the agents follow the same tie that puts a customer
 * into an agent's app (an assignment, or a route of the last thirty days).
 */

export const PLANOGRAM_GROUP_KEY = "planograms"

export type Target = { customerId: string | null; objectType: string | null; category: string | null }
export type Store = { id: string; objectType: string; category: string }

const TARGET_SELECT = { customerId: true, objectType: true, category: true } as const

/** Stores in this agent's app now, with what a target is matched by. */
export async function agentStores(orgId: string, agentId: string, now: Date): Promise<Store[]> {
  return prisma.mtmCustomer.findMany({
    where: { AND: [{ organizationId: orgId, ...LIVE_STORE }, customerScopeForActor({ agentId, role: "AGENT", scopedAgentIds: [agentId] }, now)] },
    select: { id: true, objectType: true, category: true },
  })
}

export async function planogramsOn(orgId: string): Promise<boolean> {
  const setting = await prisma.mtmSetting.findFirst({ where: { organizationId: orgId, key: "planogramsEnabled" }, select: { value: true } })
  return coerceMtmBooleanSetting(setting?.value, false)
}

/** The section is on and this agent's card has «Planoqram»: chosen agent by agent (owner, 2026-12-14). */
export async function agentSeesPlanograms(orgId: string, agentId: string): Promise<boolean> {
  if (!(await planogramsOn(orgId))) return false
  return Boolean(await prisma.mtmAgent.findFirst({ where: { id: agentId, organizationId: orgId, canUsePlanograms: true }, select: { id: true } }))
}

const LIVE_STORE = { deletedAt: null, status: "ACTIVE" } as const

export const targetMatches = (targets: readonly Target[], store: Store) =>
  targets.some((target) => (target.customerId ? target.customerId === store.id : target.objectType === store.objectType && target.category === store.category))

export function targetStoresWhere(orgId: string, targets: readonly Target[]): Prisma.MtmCustomerWhereInput {
  const ids = targets.flatMap((target) => (target.customerId ? [target.customerId] : []))
  const groups = targets.filter((target) => !target.customerId)
  return {
    organizationId: orgId,
    ...LIVE_STORE,
    OR: [
      { id: { in: ids } },
      ...groups.map((group) => ({ objectType: group.objectType, category: group.category }) as Prisma.MtmCustomerWhereInput),
    ],
  }
}

/** Field agents whose app these stores are in. */
export async function servingAgentIds(orgId: string, stores: Prisma.MtmCustomerWhereInput, now: Date): Promise<string[]> {
  const [assigned, routes] = await Promise.all([
    prisma.mtmCustomerAgentAssignment.findMany({
      where: { organizationId: orgId, ...activeFieldAssignmentWindow(now), customer: stores },
      distinct: ["agentId"],
      select: { agentId: true },
    }) as Promise<{ agentId: string }[]>,
    prisma.mtmRoute.findMany({
      where: { organizationId: orgId, ...customerVisibleRouteWhere(now), points: { some: { deletedAt: null, customer: stores } } },
      select: { agentId: true, assignments: { where: { removedAt: null }, select: { agentId: true } } },
    }) as Promise<{ agentId: string; assignments: { agentId: string }[] }[]>,
  ])
  const ids = new Set([...assigned.map((row) => row.agentId), ...routes.flatMap((route) => [route.agentId, ...route.assignments.map((row) => row.agentId)])])
  if (!ids.size) return []
  const agents: { id: string }[] = await prisma.mtmAgent.findMany({
    where: { id: { in: [...ids] }, organizationId: orgId, role: "AGENT", status: "ACTIVE", fieldDeletedAt: null },
    select: { id: true },
  })
  return agents.map((agent) => agent.id)
}

/**
 * Today's app shows a planogram as a presentation, and a presentation is seen
 * by the agents listed on it. An agent who was given a store this morning is
 * listed when his phone asks for the catalogue, so nobody has to publish again;
 * with the section switched off his list empties the same way.
 */
export async function syncAgentPlanograms(orgId: string, agentId: string, now = new Date()): Promise<void> {
  const planograms: { productId: string | null; targets: Target[] }[] = await prisma.mtmPlanogram.findMany({
    where: { organizationId: orgId, archivedAt: null, publishedNumber: { gt: 0 }, productId: { not: null } },
    select: { productId: true, targets: { select: TARGET_SELECT } },
  })
  if (!planograms.length) return
  const [on, current, stores] = await Promise.all([
    agentSeesPlanograms(orgId, agentId),
    prisma.mtmProductViewer.findMany({
      where: { organizationId: orgId, agentId, product: { planogram: { isNot: null } } },
      select: { productId: true },
    }) as Promise<{ productId: string }[]>,
    agentStores(orgId, agentId, now),
  ])
  const wanted = new Set(on ? planograms.filter((planogram) => stores.some((store) => targetMatches(planogram.targets, store))).map((planogram) => planogram.productId!) : [])
  const has = new Set(current.map((row) => row.productId))
  const add = [...wanted].filter((id) => !has.has(id))
  const drop = [...has].filter((id) => !wanted.has(id))
  if (drop.length) await prisma.mtmProductViewer.deleteMany({ where: { organizationId: orgId, agentId, productId: { in: drop } } })
  if (add.length) await prisma.mtmProductViewer.createMany({ data: add.map((productId) => ({ organizationId: orgId, productId, agentId })), skipDuplicates: true })
}
