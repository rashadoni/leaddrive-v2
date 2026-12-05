/**
 * What an organization did to the ready-made contract templates, read from the database: which it hid
 * (`settings.contracts.hiddenStarters`) and which it has its own wording of (`ContractTemplate.starterKey`).
 * The rules — src/lib/clm/template-library.ts.
 *
 * Called inside a route's tenant scope: the template rows are read under the tenant policy, the organization's
 * row by its id.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { hiddenStartersOf, withStarterHidden } from "@/lib/clm/template-library"

export interface StarterState {
  /** Ready-made templates hidden by the organization's settings. */
  hidden: Set<string>
  /** Ready-made template → the organization's own wording of it. */
  wordings: Map<string, { id: string; isActive: boolean }>
}

export async function readStarterState(orgId: string): Promise<StarterState> {
  const [org, rows] = await Promise.all([
    // `organizations` is not a tenant table: the row is read by its id, which the session already vouches for.
    runWithRlsBypass(() => prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })),
    prisma.contractTemplate.findMany({
      where: { organizationId: orgId, starterKey: { not: null } },
      select: { id: true, starterKey: true, isActive: true },
    }) as Promise<Array<{ id: string; starterKey: string | null; isActive: boolean }>>,
  ])
  const wordings = new Map<string, { id: string; isActive: boolean }>()
  for (const row of rows) if (row.starterKey) wordings.set(row.starterKey, { id: row.id, isActive: row.isActive })
  return { hidden: new Set(hiddenStartersOf(org?.settings ?? null)), wordings }
}

/** Hides a ready-made template from «Новый договор» or shows it again; returns whether it was hidden before. */
export async function setStarterHidden(orgId: string, key: string, hidden: boolean): Promise<boolean> {
  return runWithRlsBypass(() =>
    prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // The settings are one JSON value: the row is locked so two changes of it do not lose one another.
      await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR UPDATE`
      const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
      const was = hiddenStartersOf(org?.settings ?? null).includes(key)
      if (was !== hidden) {
        await tx.organization.update({
          where: { id: orgId },
          data: { settings: withStarterHidden(org?.settings ?? null, key, hidden) as Prisma.InputJsonObject },
        })
      }
      return was
    }),
  ) as Promise<boolean>
}
