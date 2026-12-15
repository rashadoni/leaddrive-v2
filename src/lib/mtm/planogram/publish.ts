import { mkdir, unlink, writeFile } from "node:fs/promises"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { formatInTimezone } from "@/lib/timezone"
import { AGENT_LANGUAGE_SELECT, agentLanguage } from "@/lib/mtm/agent-language"
import { customerScopeForActor } from "@/lib/mtm/field-scope"
import {
  createMobileDocumentStorageKey,
  mobileDocumentSha256,
  mobileDocumentStorageRoot,
  normalizeMobileDocumentName,
  resolveMobileDocumentStoragePath,
} from "@/lib/mtm/mobile-document"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents } from "@/lib/mtm/push-notify"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import type { PlanogramContext } from "@/lib/mtm/planogram/access"
import { loadShelfProducts, publishKey } from "@/lib/mtm/planogram/catalogue"
import { planogramPdf } from "@/lib/mtm/planogram/pdf"
import { layoutProblem, productIds, readShelves, sizesFrom, totalFacings, type LayoutProblem, type VersionShelf } from "@/lib/mtm/planogram/shelf"
import { PLANOGRAM_GROUP_KEY, servingAgentIds, targetMatches, targetStoresWhere, type Store, type Target } from "@/lib/mtm/planogram/stores"
import { planogramLocale, planogramWords } from "@/lib/mtm/planogram/words"

/** Types of customers a shelf can stand at; a doctor has none. */
export const STORE_TYPES = ["STORE", "PHARMACY", "CLINIC", "OTHER"] as const
export const PLANOGRAM_DOCUMENT_SOURCE = "PLANOGRAM"

export type StoreGroup = { objectType: string; category: string }
export type StoreChoice = { groups: StoreGroup[]; storeIds: string[] }

type Scoped = Pick<PlanogramContext, "orgId" | "actor">

const storesInReach = ({ orgId, actor }: Scoped, now: Date): Prisma.MtmCustomerWhereInput => ({
  AND: [{ organizationId: orgId, deletedAt: null, status: "ACTIVE", objectType: { in: [...STORE_TYPES] } }, customerScopeForActor(actor, now)],
})

/** The stores the dialog offers, by type and category, and what is chosen now. */
export async function storeChoiceView(ctx: Scoped, planogramId: string, now = new Date()) {
  const [stores, targets] = await Promise.all([
    prisma.mtmCustomer.findMany({
      where: storesInReach(ctx, now),
      select: { id: true, name: true, address: true, objectType: true, category: true },
    }) as Promise<(Store & { name: string; address: string | null })[]>,
    prisma.mtmPlanogramTarget.findMany({
      where: { organizationId: ctx.orgId, planogramId },
      select: { customerId: true, objectType: true, category: true },
    }) as Promise<Target[]>,
  ])
  const groups = new Map<string, StoreGroup & { count: number; chosen: number }>()
  for (const store of stores) {
    const key = `${store.objectType}:${store.category}`
    const group = groups.get(key) ?? { objectType: store.objectType, category: store.category, count: 0, chosen: 0 }
    group.count += 1
    if (targetMatches(targets, store)) group.chosen += 1
    groups.set(key, group)
  }
  const whole = (store: StoreGroup) => {
    if (targets.some((target) => !target.customerId && target.objectType === store.objectType && target.category === store.category)) return true
    // A manager of one team has his groups spelled out store by store.
    const group = groups.get(`${store.objectType}:${store.category}`)
    return ctx.actor.scopedAgentIds !== null && !!group && group.chosen === group.count
  }
  return {
    groups: [...groups.values()]
      .sort((a, b) => STORE_TYPES.indexOf(a.objectType as "STORE") - STORE_TYPES.indexOf(b.objectType as "STORE") || a.category.localeCompare(b.category))
      .map((group) => ({ objectType: group.objectType, category: group.category, count: group.count, selected: whole(group) })),
    stores: stores.filter((store) => targetMatches(targets, store) && !whole(store)).map(({ id, name, address, objectType, category }) => ({ id, name, address, objectType, category })),
  }
}

export async function searchStores(ctx: Scoped, query: string, now = new Date()) {
  return prisma.mtmCustomer.findMany({
    where: {
      AND: [
        storesInReach(ctx, now),
        query ? { OR: [{ name: { contains: query, mode: "insensitive" } }, { address: { contains: query, mode: "insensitive" } }, { code: { contains: query, mode: "insensitive" } }] } : {},
      ],
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 12,
    select: { id: true, name: true, address: true, objectType: true, category: true },
  })
}

/**
 * The choice as rows. Whoever runs the whole field chooses groups as rules; a
 * manager of one team chooses his own stores of the group, never another team's.
 */
async function resolveTargets(ctx: Scoped, choice: StoreChoice, now: Date): Promise<Target[] | null> {
  const ids = [...new Set(choice.storeIds)]
  const wholeField = ctx.actor.scopedAgentIds === null
  const groups = choice.groups.filter((group) => (STORE_TYPES as readonly string[]).includes(group.objectType))
  const wanted: Prisma.MtmCustomerWhereInput[] = [
    { id: { in: ids } },
    ...(wholeField ? [] : groups.map((group) => ({ objectType: group.objectType, category: group.category }) as Prisma.MtmCustomerWhereInput)),
  ]
  const stores: { id: string }[] = await prisma.mtmCustomer.findMany({ where: { AND: [storesInReach(ctx, now), { OR: wanted }] }, select: { id: true } })
  const found = new Set(stores.map((store) => store.id))
  if (ids.some((id) => !found.has(id))) return null
  return [
    ...(wholeField ? groups.map((group) => ({ customerId: null, objectType: group.objectType, category: group.category })) : []),
    ...stores.map((store) => ({ customerId: store.id, objectType: null, category: null })),
  ]
}

export type Audience = { stores: number; agents: number }

export async function audience(ctx: Scoped, choice: StoreChoice, now = new Date()): Promise<Audience | null> {
  const targets = await resolveTargets(ctx, choice, now)
  if (!targets) return null
  if (!targets.length) return { stores: 0, agents: 0 }
  const where = targetStoresWhere(ctx.orgId, targets)
  const [stores, agents] = await Promise.all([prisma.mtmCustomer.count({ where }), servingAgentIds(ctx.orgId, where, now)])
  return { stores, agents: agents.length }
}

export async function shelfImages(orgId: string, ids: string[]): Promise<Map<string, Buffer>> {
  const rows: { id: string; data: Uint8Array }[] = ids.length
    ? await prisma.mtmShelfImage.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, data: true } })
    : []
  return new Map(rows.map((row) => [row.id, Buffer.from(row.data)]))
}

export type PublishResult =
  | { ok: true; number: number; audience: Audience; newVersion: boolean }
  | { ok: false; code: "STALE" | "NO_STORES" | "STORE_OUT_OF_REACH" | "LAYOUT"; problem?: LayoutProblem }

/**
 * Publishes the draft to its stores: a frozen version, its PDF in the group the
 * phone shows, and the agents who serve those stores. The same shelf published
 * again with other stores changes the stores only — no new version.
 */
export async function publishPlanogram(ctx: PlanogramContext, input: { planogramId: string; revision: number; choice: StoreChoice }, now = new Date()): Promise<PublishResult> {
  const { orgId, auth } = ctx
  const planogram = await prisma.mtmPlanogram.findFirst({
    where: { id: input.planogramId, organizationId: orgId, archivedAt: null },
    select: { id: true, name: true, widthMm: true, depthMm: true, shelves: true, revision: true, publishedKey: true, publishedNumber: true, productId: true },
  })
  if (!planogram || planogram.revision !== input.revision) return { ok: false, code: "STALE" }

  const products = await loadShelfProducts(orgId)
  const byId = new Map(products.map((product) => [product.id, product]))
  const shelves = readShelves(planogram.shelves)
  const problem = layoutProblem(planogram.widthMm, shelves, sizesFrom(products), true, planogram.depthMm)
  if (problem) return { ok: false, code: "LAYOUT", problem }

  const targets = await resolveTargets(ctx, input.choice, now)
  if (!targets) return { ok: false, code: "STORE_OUT_OF_REACH" }
  const where = targetStoresWhere(orgId, targets)
  const storeCount = targets.length ? await prisma.mtmCustomer.count({ where }) : 0
  if (!storeCount) return { ok: false, code: "NO_STORES" }
  const agentIds = await servingAgentIds(orgId, where, now)

  const key = publishKey(planogram.widthMm, shelves, byId, planogram.depthMm)
  const newVersion = planogram.publishedNumber === 0 || planogram.publishedKey !== key
  const number = planogram.publishedNumber + (newVersion ? 1 : 0)
  const locale = planogramLocale(await loadOrganizationLocale(orgId))
  const words = planogramWords(locale)
  const frozen: VersionShelf[] = shelves.map((shelf) => ({
    ...(shelf.heightMm ? { heightMm: shelf.heightMm } : {}),
    items: shelf.items.map((item) => {
      const product = byId.get(item.productId)!
      return { productId: product.id, name: product.name, barcode: product.barcode, widthMm: product.widthMm, heightMm: product.heightMm, depthMm: product.depthMm, imageId: product.imageId, facings: item.facings }
    }),
  }))

  let storagePath: string | null = null
  let file: { storageKey: string; sizeBytes: number; checksumSha256: string } | null = null
  if (newVersion) {
    const images = await shelfImages(orgId, [...new Set(frozen.flatMap((shelf) => shelf.items.flatMap((item) => (item.imageId ? [item.imageId] : []))))])
    const bytes = await planogramPdf({
      name: planogram.name, number, widthMm: planogram.widthMm, depthMm: planogram.depthMm, shelves: frozen, images, locale,
      publishedOn: formatInTimezone(now, ctx.timezone, { day: "2-digit", month: "2-digit", year: "numeric" }, "ru-RU"),
    })
    const storageKey = createMobileDocumentStorageKey()
    storagePath = resolveMobileDocumentStoragePath(storageKey)
    await mkdir(mobileDocumentStorageRoot(), { recursive: true })
    await writeFile(storagePath, sealTenantFile(orgId, bytes), { flag: "wx" })
    file = { storageKey, sizeBytes: bytes.byteLength, checksumSha256: mobileDocumentSha256(bytes) }
  }

  try {
    const published = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Two presses, or an edit saved meanwhile: only the one that still sees this draft goes on.
      const claimed = await tx.mtmPlanogram.updateMany({
        where: { id: planogram.id, organizationId: orgId, revision: planogram.revision, publishedNumber: planogram.publishedNumber, archivedAt: null },
        data: { publishedNumber: number, publishedKey: key, ...(newVersion ? { publishedAt: now } : {}) },
      })
      if (!claimed.count) return false

      let productId = planogram.productId as string | null
      if (file) {
        const document = await tx.mtmDocument.create({
          data: {
            organizationId: orgId, title: planogram.name, fileName: normalizeMobileDocumentName(`${planogram.name}.pdf`), mimeType: "application/pdf",
            ...file, uploadedByAgentId: ctx.actor.agentId, uploadedByUserId: auth.userId || null,
            sourceSystem: PLANOGRAM_DOCUMENT_SOURCE, sourceReference: planogram.id, sourceObservedAt: now,
          },
          select: { id: true },
        })
        await tx.mtmPlanogramVersion.create({
          data: {
            organizationId: orgId, planogramId: planogram.id, number, name: planogram.name, widthMm: planogram.widthMm, depthMm: planogram.depthMm,
            shelves: frozen as unknown as Prisma.InputJsonValue, facings: totalFacings(shelves), productCount: productIds(shelves).length,
            documentId: document.id, publishedByUserId: auth.userId || null, publishedAt: now,
          },
        })
        const shown = { name: planogram.name, description: words.groupHint, presentationVersion: String(number), documentId: document.id, isActive: true, deletedAt: null }
        if (productId) {
          await tx.mtmProduct.updateMany({ where: { id: productId, organizationId: orgId }, data: shown })
        } else {
          const group = await tx.mtmProductGroup.findFirst({ where: { organizationId: orgId, systemKey: PLANOGRAM_GROUP_KEY }, select: { id: true } })
            ?? await tx.mtmProductGroup.create({
              data: { organizationId: orgId, name: words.group, description: words.groupHint, systemKey: PLANOGRAM_GROUP_KEY, sortOrder: 0 },
              select: { id: true },
            })
          const product = await tx.mtmProduct.create({ data: { organizationId: orgId, groupId: group.id, ...shown }, select: { id: true } })
          productId = product.id
          await tx.mtmPlanogram.update({ where: { id: planogram.id }, data: { productId } })
        }
      }

      await tx.mtmPlanogramTarget.deleteMany({ where: { organizationId: orgId, planogramId: planogram.id } })
      await tx.mtmPlanogramTarget.createMany({
        data: targets.map((target) => ({ organizationId: orgId, planogramId: planogram.id, ...target }) as Prisma.MtmPlanogramTargetCreateManyInput),
      })
      if (productId) {
        await tx.mtmProductViewer.deleteMany({ where: { organizationId: orgId, productId, agentId: { notIn: agentIds } } })
        await tx.mtmProductViewer.createMany({
          data: agentIds.map((agentId) => ({ organizationId: orgId, productId: productId!, agentId, assignedByUserId: auth.userId || null })),
          skipDuplicates: true,
        })
      }
      return true
    })
    if (!published) {
      if (storagePath) await unlink(storagePath).catch(() => undefined)
      return { ok: false, code: "STALE" }
    }
  } catch (error) {
    if (storagePath) await unlink(storagePath).catch(() => undefined)
    throw error
  }

  if (newVersion) {
    await notifyAgentsOfPlanogram(orgId, agentIds, { id: planogram.id, name: planogram.name, first: number === 1 })
      .catch((error) => console.warn("[MTM/planograms] agent notice failed", error))
  }
  return { ok: true, number, newVersion, audience: { stores: storeCount, agents: agentIds.length } }
}

/** A line in the agent's bell and a push, in the language of his app. */
async function notifyAgentsOfPlanogram(orgId: string, agentIds: string[], planogram: { id: string; name: string; first: boolean }) {
  if (!agentIds.length) return
  const agents: ({ id: string } & Parameters<typeof agentLanguage>[0])[] = await prisma.mtmAgent.findMany({
    where: { organizationId: orgId, id: { in: agentIds } },
    select: { id: true, ...AGENT_LANGUAGE_SELECT },
  })
  const notices = agents.map((agent) => {
    const words = planogramWords(planogramLocale(agentLanguage(agent)))
    return { agentId: agent!.id, title: planogram.first ? words.publishedTitle(planogram.name) : words.updatedTitle(planogram.name), body: words.publishedBody as string }
  })
  await prisma.mtmNotification.createMany({
    data: notices.map((notice) => ({ organizationId: orgId, ...notice, type: "info", metadata: { domain: "planogram", event: "planogram_published", planogramId: planogram.id } })),
  })
  const byText = new Map<string, typeof notices>()
  for (const notice of notices) byText.set(notice.title, [...(byText.get(notice.title) ?? []), notice])
  for (const same of byText.values()) {
    void notifyAgents({
      client: prisma, organizationId: orgId, agentIds: same.map((notice) => notice.agentId), title: same[0].title, body: same[0].body,
      data: { channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL }, channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL,
    }).catch((error) => console.warn("[MTM/planograms] push failed", error))
  }
}

/** Off every phone and out of the lists; its versions and checks stay for the results. */
export async function archivePlanogram(ctx: PlanogramContext, planogram: { id: string; productId: string | null; publishedNumber: number }, now = new Date()) {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (planogram.publishedNumber === 0) {
      await tx.mtmPlanogram.deleteMany({ where: { id: planogram.id, organizationId: ctx.orgId, publishedNumber: 0 } })
      return
    }
    await tx.mtmPlanogram.updateMany({ where: { id: planogram.id, organizationId: ctx.orgId }, data: { archivedAt: now } })
    if (planogram.productId) {
      await tx.mtmProduct.updateMany({
        where: { id: planogram.productId, organizationId: ctx.orgId },
        data: { isActive: false, deletedAt: now, deletedByUserId: ctx.auth.userId || null },
      })
      await tx.mtmProductViewer.deleteMany({ where: { organizationId: ctx.orgId, productId: planogram.productId } })
    }
  })
}
