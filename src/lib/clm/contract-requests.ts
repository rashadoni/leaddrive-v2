/**
 * Contracts that other modules ask for (owner 2026-12-30: «автоматические договорые они должны быть взаимосвязаны с модулем договоры
 * куда будут поступать запросы из других модулей»). One door for all of them: a module names what was agreed, and the draft is made
 * by the wizard's own code at once — or, when a requisite is missing, the request waits in «Müqavilə sorğuları» and says which.
 * A new module calls `askForContract`, adds its source here and its words to `contractInbox.source`.
 */
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { organizationHasModule } from "@/lib/org-module-check"
import { idsOpeningModule } from "@/lib/module-people"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { moduleContractNotice } from "@/lib/notifications/crm-notice-text"
import { contractWizardAnswer, loadOurSide } from "@/lib/clm/contract-wizard-server"
import { openContractRequest, type ContractRequestDraft, type ContractSide } from "@/lib/clm/contract-request-row"
import { BANK_FIELDS } from "@/lib/companies/bank-requisites"

export type { ContractRequestDraft, ContractSide } from "@/lib/clm/contract-request-row"
export const CONTRACT_REQUEST_SOURCES = ["tender", "auction", "order", "quote"] as const
export type ContractRequestSource = (typeof CONTRACT_REQUEST_SOURCES)[number]
const PAGE: Record<ContractRequestSource, string> = { tender: "/procurement/tenders", auction: "/procurement/auctions", order: "/procurement/orders", quote: "/quotes" }
export const contractRequestHref = (source: string, id: string): string | null => (source in PAGE ? `${PAGE[source as ContractRequestSource]}/${id}` : null)

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma
export async function isPurchaseContract(orgId: string, contractId: string): Promise<boolean> {
  return (await prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { side: true } }))?.side === "buy"
}

export interface ContractAsk {
  source: ContractRequestSource; sourceId: string; sourceKey: string; sourceNumber: string
  side: ContractSide; title: string; companyId: string; amount: number | null; currency: string
  draft: ContractRequestDraft; requestedById: string | null
}
/** `null` — the company has no «Müqavilələr». Asked again, it answers with what stands already. Never throws at the asking module. */
export async function askForContract(orgId: string, ask: ContractAsk): Promise<{ id: string; contractId: string | null } | null> {
  try {
    if (!(await organizationHasModule(orgId, "contracts"))) return null
    const party = await prisma.company.findFirst({ where: { id: ask.companyId, organizationId: orgId }, select: { name: true } })
    const { count } = await prisma.contractRequest.createMany({
      data: [{ organizationId: orgId, ...ask, partyName: party?.name ?? null, draft: ask.draft as unknown as Prisma.InputJsonValue }], skipDuplicates: true,
    })
    const row = await prisma.contractRequest.findFirstOrThrow({ where: { organizationId: orgId, sourceKey: ask.sourceKey }, select: { id: true, contractId: true, droppedAt: true } })
    if (!count) return { id: row.id, contractId: row.contractId }
    logAudit(orgId, "create", "contract_request", row.id, ask.title, { newValue: { source: ask.source, number: ask.sourceNumber, party: party?.name }, ...(ask.requestedById ? { userId: ask.requestedById } : {}) })
    const made = await makeRequestedContract(orgId, row.id, ask.requestedById)
    await tell(orgId, row.id, ask, party?.name ?? "—", made)
    return { id: row.id, contractId: made.contractId }
  } catch (error) {
    console.error("[contract-requests] not asked", ask.source, error instanceof Error ? error.name : typeof error)
    return null
  }
}

async function tell(orgId: string, id: string, ask: ContractAsk, party: string, made: { contractId: string | null; number: string | null }): Promise<void> {
  const open = new Set(await idsOpeningModule(prisma, orgId, "contracts"))
  const people: { id: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false, OR: [{ role: { in: ["admin", "manager"] } }, ...(ask.requestedById ? [{ id: ask.requestedById }] : [])] }, select: { id: true } })
  await notifyPeopleInLanguage({
    organizationId: orgId, userIds: people.map((one) => one.id).filter((one) => open.has(one)), type: made.contractId ? "success" : "warning",
    entityType: made.contractId ? "contract" : "contract_request", entityId: made.contractId ?? id, kind: "contract.requested", push: true,
    text: moduleContractNotice({ source: ask.sourceNumber, party, contract: made.number }),
  })
}

/** The draft by the wizard's own code. What is lacking is written on the request, in the wizard's names of fields. */
export async function makeRequestedContract(orgId: string, id: string, userId: string | null): Promise<{ contractId: string | null; number: string | null; lacks: string[] }> {
  const asked = await openContractRequest(prisma, orgId, id)
  if (!asked) return { contractId: null, number: null, lacks: [] }
  const waits = async (lacks: string[]) => {
    await prisma.contractRequest.updateMany({ where: { id, organizationId: orgId, contractId: null }, data: { lacks } })
    return { contractId: null, number: null, lacks }
  }
  const [company, our, user] = await Promise.all([
    asked.companyId ? prisma.company.findFirst({ where: { id: asked.companyId, organizationId: orgId } }) : null, loadOurSide(orgId),
    userId ? prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { role: true } }) : null,
  ])
  if (!company) return waits(["counterparty_name"])
  // A contract that names a party without its VÖEN is no contract yet, though its text could be built.
  const blank = [...(our.party.name?.trim() ? [] : ["our_name"]), ...(our.party.voen ? [] : ["our_voen"]), ...(company.voen ? [] : ["counterparty_voen"])]
  const { draft } = asked, day = new Date().toISOString().slice(0, 10)
  const end = draft.months ? new Date(`${day}T00:00:00Z`) : null
  if (end) { end.setUTCMonth(end.getUTCMonth() + draft.months!); end.setUTCDate(end.getUTCDate() - 1) }
  // Nothing of the company's card changes here: it is sent as it stands.
  const body = {
    preview: false, starter: draft.starter, companyId: company.id, requestId: id, title: asked.title.slice(0, 255), lang: draft.lang, typed: draft.typed, notes: draft.notes, ourBank: our.banks[0]?.id ?? null,
    terms: { date: day, endDate: end?.toISOString().slice(0, 10) ?? null, amount: draft.parts ? null : asked.amount, currency: asked.currency, ...(draft.parts ? { parts: draft.parts } : {}) },
    counterparty: { kind: "company", voen: company.voen, name: company.name, address: company.address, director: company.director, email: company.email, bank: Object.fromEntries(BANK_FIELDS.map((field) => [field, company[field] ?? null])), saveBank: false },
  }
  const caller = { orgId, userId: userId ?? undefined, role: user?.role ?? "manager" } as Parameters<typeof contractWizardAnswer>[1]
  const answer = async (send: object) => { const res = await contractWizardAnswer(send, caller, null); return { ok: res.ok, out: (await res.json()) as { code?: string; missing?: string[]; data?: { contract?: { id: string; contractNumber: string }; missing?: string[] } } } }
  if (blank.length) {
    const seen = await answer({ ...body, preview: true })
    return waits([...new Set([...blank, ...(seen.out.data?.missing ?? [])])])
  }
  // The number is picked by the server: a neighbour may have taken it a moment ago.
  for (let round = 0; ; round += 1) {
    const { ok, out } = await answer(body)
    if (ok && out.data?.contract) return { contractId: out.data.contract.id, number: out.data.contract.contractNumber, lacks: [] }
    if (out.code === "CONTRACT_NUMBER_TAKEN" && round < 3) continue
    return waits(out.missing?.length ? out.missing : [])
  }
}

/**
 * The thing itself was taken back (a tender's decision): its requests go, and a draft that nobody has moved is cancelled with the
 * reason. A contract already sent for approval or signed is not undone from another module — `false`, nothing changed.
 */
export async function takeBackContracts(tx: Tx, orgId: string, source: ContractRequestSource, sourceId: string, why: { userId: string; reason: string; now: Date }): Promise<boolean> {
  const rows: { id: string; contractId: string | null }[] = await tx.$queryRaw`SELECT "id", "contractId" FROM "contract_requests" WHERE "organizationId" = ${orgId} AND "source" = ${source} AND "sourceId" = ${sourceId} FOR UPDATE`
  const ids = rows.flatMap((one) => one.contractId ?? [])
  if (ids.length) {
    const contracts: { id: string; status: string }[] = await tx.$queryRaw`SELECT "id", "status" FROM "contracts" WHERE "organizationId" = ${orgId} AND "id" = ANY(${ids}) FOR UPDATE`
    if (contracts.some((one) => !["draft", "rejected", "cancelled"].includes(one.status))) return false
    await tx.contract.updateMany({ where: { organizationId: orgId, id: { in: contracts.filter((one) => one.status !== "cancelled").map((one) => one.id) } }, data: { status: "cancelled", closeNote: why.reason, closedBy: why.userId, closedAt: why.now } })
  }
  await tx.contractRequest.deleteMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.id) } } })
  return true
}

/** How the contract of one thing stands, for the card of the module that asked. */
export interface ContractStanding { requestId: string; key: string; contract: { id: string; number: string; status: string } | null; dropped: string | null; lacks: string[] }
type Row = Prisma.ContractRequestGetPayload<object>
async function contractsBehind(db: Db, orgId: string, rows: readonly Row[]) {
  const ids = rows.flatMap((one) => one.contractId ?? [])
  const found: { id: string; contractNumber: string; status: string }[] = ids.length ? await db.contract.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, contractNumber: true, status: true } }) : []
  return new Map(found.map((one) => [one.id, { id: one.id, number: one.contractNumber, status: one.status }]))
}
const standing = (row: Row, contracts: Awaited<ReturnType<typeof contractsBehind>>): ContractStanding => ({ requestId: row.id, key: row.sourceKey, contract: (row.contractId && contracts.get(row.contractId)) || null, dropped: row.dropReason, lacks: row.lacks as string[] })
export async function contractStandings(orgId: string, keys: readonly string[]): Promise<Map<string, ContractStanding>> {
  const rows: Row[] = keys.length ? await prisma.contractRequest.findMany({ where: { organizationId: orgId, sourceKey: { in: [...keys] } } }) : []
  const contracts = await contractsBehind(prisma, orgId, rows)
  return new Map(rows.map((row) => [row.sourceKey, standing(row, contracts)]))
}

export interface ContractRequestRow extends ContractStanding { source: string; number: string; href: string | null; side: string; title: string; party: string | null; companyId: string | null; amount: number | null; currency: string; by: string | null; at: string }
/** «Bölmələrdən gələn sorğular»: everything that waits, and the last answered ones. */
export async function listContractRequests(orgId: string): Promise<ContractRequestRow[]> {
  const [waiting, answered]: Row[][] = await Promise.all([
    prisma.contractRequest.findMany({ where: { organizationId: orgId, contractId: null, droppedAt: null }, orderBy: { createdAt: "desc" }, take: 200 }),
    prisma.contractRequest.findMany({ where: { organizationId: orgId, OR: [{ contractId: { not: null } }, { droppedAt: { not: null } }] }, orderBy: { createdAt: "desc" }, take: 60 }),
  ])
  const rows = [...waiting, ...answered], contracts = await contractsBehind(prisma, orgId, rows)
  const people: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.flatMap((one) => one.requestedById ?? []))] } }, select: { id: true, name: true, email: true } })
  return rows.map((row) => { const by = people.find((one) => one.id === row.requestedById); return { ...standing(row, contracts), source: row.source, number: row.sourceNumber, href: contractRequestHref(row.source, row.sourceId), side: row.side, title: row.title, party: row.partyName, companyId: row.companyId, amount: row.amount === null ? null : Number(row.amount), currency: row.currency, by: by ? by.name || by.email : null, at: row.createdAt.toISOString() } })
}
/** Whom a contract was asked by, for the contract's own card. */
export async function originOfContract(orgId: string, contractId: string): Promise<{ source: string; number: string; href: string | null } | null> {
  const row = await prisma.contractRequest.findFirst({ where: { organizationId: orgId, contractId }, select: { source: true, sourceId: true, sourceNumber: true } })
  return row && { source: row.source, number: row.sourceNumber, href: contractRequestHref(row.source, row.sourceId) }
}
export async function dropContractRequest(orgId: string, userId: string, id: string, reason: string, now = new Date()): Promise<boolean> {
  const done = await prisma.contractRequest.updateMany({ where: { id, organizationId: orgId, contractId: null, droppedAt: null }, data: { droppedAt: now, droppedById: userId, dropReason: reason } })
  if (done.count) logAudit(orgId, "update", "contract_request", id, "dropped", { newValue: { reason }, userId })
  return done.count === 1
}
