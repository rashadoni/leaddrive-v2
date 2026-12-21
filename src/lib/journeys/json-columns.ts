import { Prisma } from "@prisma/client"

/**
 * A journey's Json? columns take no bare null — Prisma refuses the whole write. The journey form
 * sends `goalConditions: null` whenever goals are off, so until 2026-12-06 saving such a journey
 * answered 500. «None» is the database NULL.
 */
export function journeyJsonColumns<T extends { triggerConditions?: unknown; goalConditions?: unknown }>(data: T) {
  const { triggerConditions, goalConditions, ...rest } = data
  return {
    ...rest,
    ...(triggerConditions !== undefined
      ? { triggerConditions: triggerConditions === null ? Prisma.DbNull : (triggerConditions as Prisma.InputJsonValue) }
      : {}),
    ...(goalConditions !== undefined
      ? { goalConditions: goalConditions === null ? Prisma.DbNull : (goalConditions as Prisma.InputJsonValue) }
      : {}),
  }
}
