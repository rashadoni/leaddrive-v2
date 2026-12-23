import type { ErpLegalEntity, ErpLegalEntitySigner } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import {
  signersForPrint, tidyLegalEntity,
  type LegalEntity, type LegalEntityFields, type PrintSigners, type Signer, type SignerInput, type SignerRole,
} from "@/lib/erp/legal-entity"

/** Reads and writes of the books' organizations. Runs under the tenant's RLS scope of the route. */
export class ErpRefusal extends Error {
  /** `more` goes to the screen with the code: which field, which rows. */
  constructor(readonly code: string, readonly status: number, readonly more: Record<string, unknown> = {}) {
    super(code)
    this.name = "ErpRefusal"
  }
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const entityOf = (row: ErpLegalEntity): LegalEntity => ({
  id: row.id, shortName: row.shortName, fullName: row.fullName, name: row.name, prefix: row.prefix, voen: row.voen,
  bankName: row.bankName, bankAccount: row.bankAccount, address: row.address, phone: row.phone,
  state: row.state === "live" ? "live" : "setup", updatedAt: row.updatedAt.toISOString(),
})
const signerOf = (row: ErpLegalEntitySigner): Signer => ({
  id: row.id, role: row.role as SignerRole, validFrom: isoDay(row.validFrom), fullName: row.fullName, position: row.position,
})

export async function listLegalEntities(orgId: string): Promise<Pick<LegalEntity, "id" | "name" | "voen" | "prefix" | "state">[]> {
  return prisma.erpLegalEntity.findMany({
    where: { organizationId: orgId },
    select: { id: true, name: true, voen: true, prefix: true, state: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })
}

async function signerHistory(orgId: string, legalEntityId: string): Promise<Signer[]> {
  const rows: ErpLegalEntitySigner[] = await prisma.erpLegalEntitySigner.findMany({
    where: { organizationId: orgId, legalEntityId },
    orderBy: [{ role: "asc" }, { validFrom: "desc" }],
  })
  return rows.map(signerOf)
}

export async function readLegalEntity(orgId: string, id: string): Promise<{ entity: LegalEntity; signers: Signer[] } | null> {
  const row: ErpLegalEntity | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id } })
  return row && { entity: entityOf(row), signers: await signerHistory(orgId, id) }
}

/** The signatures of a printed form of this organization dated `on` (YYYY-MM-DD). */
export async function readPrintSigners(orgId: string, legalEntityId: string, on: string): Promise<PrintSigners> {
  return signersForPrint(await signerHistory(orgId, legalEntityId), on)
}

export async function createLegalEntity(orgId: string, userId: string, input: LegalEntityFields): Promise<LegalEntity> {
  const row: ErpLegalEntity = await prisma.erpLegalEntity.create({
    data: { organizationId: orgId, createdById: userId, ...tidyLegalEntity(input) },
  })
  await logAudit(orgId, "create", "erp_legal_entity", row.id, row.name, { newValue: tidyLegalEntity(input), userId })
  return entityOf(row)
}

/** Writes over the version the person opened, never over somebody's later one. */
export async function updateLegalEntity(orgId: string, userId: string, id: string, input: LegalEntityFields, openedAt: string): Promise<LegalEntity> {
  const before: ErpLegalEntity | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id } })
  if (!before) throw new ErpRefusal("NOT_FOUND", 404)
  const next = tidyLegalEntity(input)
  const written = await prisma.erpLegalEntity.updateMany({
    where: { organizationId: orgId, id, updatedAt: new Date(openedAt) },
    data: next,
  })
  if (written.count === 0) throw new ErpRefusal("STALE", 409)
  const changed = (Object.keys(next) as (keyof LegalEntityFields)[]).filter((field) => before[field] !== next[field])
  if (changed.length > 0) {
    const pick = (source: LegalEntityFields) => Object.fromEntries(changed.map((field) => [field, source[field]]))
    await logAudit(orgId, "update", "erp_legal_entity", id, next.name, { oldValue: pick(before), newValue: pick(next), userId })
  }
  return entityOf(await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id } }))
}

/** One entry a day in a role: a second one for the same day corrects the first. */
export async function saveSigner(orgId: string, userId: string, legalEntityId: string, input: SignerInput): Promise<Signer[]> {
  const entity = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } })
  if (!entity) throw new ErpRefusal("NOT_FOUND", 404)
  const key = { organizationId: orgId, legalEntityId, role: input.role, validFrom: new Date(`${input.validFrom}T00:00:00Z`) }
  const said = { fullName: input.fullName, position: input.position }
  await prisma.erpLegalEntitySigner.upsert({
    where: { organizationId_legalEntityId_role_validFrom: key },
    create: { ...key, ...said, createdById: userId },
    update: said,
  })
  await logAudit(orgId, "update", "erp_legal_entity", legalEntityId, entity.name, { newValue: { signer: input }, userId })
  return signerHistory(orgId, legalEntityId)
}

export async function removeSigner(orgId: string, userId: string, legalEntityId: string, signerId: string): Promise<Signer[]> {
  const row: (ErpLegalEntitySigner & { legalEntity: { name: string } }) | null = await prisma.erpLegalEntitySigner.findFirst({
    where: { organizationId: orgId, legalEntityId, id: signerId }, include: { legalEntity: { select: { name: true } } },
  })
  if (!row) throw new ErpRefusal("NOT_FOUND", 404)
  await prisma.erpLegalEntitySigner.deleteMany({ where: { organizationId: orgId, legalEntityId, id: signerId } })
  await logAudit(orgId, "update", "erp_legal_entity", legalEntityId, row.legalEntity.name, { oldValue: { signer: signerOf(row) }, userId })
  return signerHistory(orgId, legalEntityId)
}
