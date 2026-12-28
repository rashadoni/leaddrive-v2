/**
 * The balances beside the previous program in the database (ERP card 042a; rules A-03, A-76, O-03, I-09): the figures of that program, the decisions about the
 * VAT, the signature that holds while nothing changes, the trial erased and the work begun.
 */
import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { readChart } from "@/lib/erp/chart-store"
import { afterInvoiceEffects, syncInvoicePayment, type InvoiceEffect } from "@/lib/erp/crm-invoice-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { inTransaction } from "@/lib/erp/document-writes"
import { MONTH_OPERATION_KIND } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { dayAfter } from "@/lib/erp/opening-balances"
import {
  checkRows, countRows, moreAccounts, OPENING_KINDS, signingStops, TRIAL_GROUPS, trialGroup, vatQuestions,
  type CheckCounts, type CheckRow, type Decided, type OldBalance, type TrialGroup, type VatDecision, type VatQuestion, type VatRowSaid,
} from "@/lib/erp/opening-check"
import { organizationClock } from "@/lib/erp/organization-clock"
import { holdOpening, readOpeningHome } from "@/lib/erp/opening-balances-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null
const asDay = (value: string) => new Date(`${value}T00:00:00.000Z`)

interface Person { id: string; name: string }
export async function personOf(orgId: string, userId: string): Promise<Person> {
  const row: { name: string | null; email: string } | null = await prisma.user.findFirst({ where: { organizationId: orgId, id: userId }, select: { name: true, email: true } })
  return { id: userId, name: row?.name || row?.email || "" }
}

// Reading

export interface Signature { signedBy: string; signedAt: string; reason: string; compared: number; differences: number; /** Nothing it was put under has changed since. */ holds: boolean }
export interface TrialCount { total: number; groups: { group: TrialGroup; count: number }[]; /** Of them on the day of the balances or before it. */ earlier: number }
export interface OpeningCheck {
  legalEntityId: string; legalEntityName: string; openingOn: string; startsOn: string; state: "setup" | "live"; startedBy: string; startedAt: string | null
  rows: CheckRow[]; others: OldBalance[]; /** Accounts nothing stands on yet. */ more: CheckRow[]; counts: CheckCounts; questions: VatQuestion[]; signature: Signature | null; fingerprint: string
  /** Sections written and not posted: nothing of them is in the books yet. */ drafts: number
  hasBalances: boolean; total: string; trial: TrialCount; kept: { items: number; companies: number; contracts: number }
}

/** The rows the VAT of the balances is made of, and the debts that will still bring some of it. */
async function vatOfOpening(orgId: string, legalEntityId: string): Promise<{ vat: VatRowSaid[]; debts: { settlementDocumentId: string; amount: string }[] }> {
  const rows = (await prisma.$queryRaw`
    SELECT d."operation" AS "section", l."settlementDocumentId", COALESCE(l."vatAccount", '') AS "account", l."amount"::text AS "amount", l."vat"::text AS "vat", COALESCE(c."name", '') AS "counterpartyName", l."paperNumber", l."paperDate"
      FROM "erp_documents" d JOIN "erp_opening_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
      LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = l."counterpartyId"
     WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."kind" = 'opening_balance' AND d."state" = 'posted' AND l."settlementDocumentId" IS NOT NULL
       AND (d."operation" = 'vat' OR d."operation" = 'suppliers' AND l."debtKind" = 'debt') ORDER BY l."paperDate" NULLS LAST, l."lineNo"`) as { section: string; settlementDocumentId: string; account: string; amount: string; vat: string; counterpartyName: string; paperNumber: string; paperDate: Date | null }[]
  return {
    vat: rows.filter((row) => row.section === "vat").map(({ settlementDocumentId, account, vat, counterpartyName, paperNumber, paperDate }) => ({ settlementDocumentId, account, vat: money(vat), counterpartyName, paperNumber, paperDate: dayOf(paperDate) })),
    debts: rows.filter((row) => row.section === "suppliers").map(({ settlementDocumentId, amount }) => ({ settlementDocumentId, amount: money(amount) })),
  }
}

/** Everything a signature is put under: the rows of the posted balances, the figures of the previous program and the decisions about the VAT. */
async function fingerprintOf(orgId: string, legalEntityId: string, openingOn: string, db: Tx = prisma): Promise<string> {
  const [balances, goods, old, decided] = [
    await db.$queryRaw`
      SELECT d."operation" AS "section", l."settlementDocumentId", l."debtKind", l."counterpartyId", l."contractId", l."paperNumber", l."paperDate"::text AS "paperDate", l."includesVat", l."wholeVat", l."vatAccount", l."vatRate", l."amount"::text AS "amount", l."vat"::text AS "vat", l."place", l."bankAccountId", l."budgetKind"
        FROM "erp_documents" d JOIN "erp_opening_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."kind" = 'opening_balance' AND d."state" = 'posted' ORDER BY d."operation", l."lineNo"`,
    await db.$queryRaw`
      SELECT l."itemId", l."warehouseId", l."quantity"::text AS "quantity", l."total"::text AS "total" FROM "erp_documents" d JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."kind" = 'opening' AND d."state" = 'posted' ORDER BY l."itemId", l."warehouseId", l."quantity", l."total"`,
    await db.$queryRaw`SELECT "account", "balance"::text AS "balance" FROM "erp_opening_checks" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} ORDER BY "account"`,
    await db.$queryRaw`SELECT "settlementDocumentId", "account", "amount"::text AS "amount", "decision", "month"::text AS "month" FROM "erp_vat_decisions" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} ORDER BY "settlementDocumentId", "account"`,
  ]
  return createHash("sha256").update(JSON.stringify([openingOn, balances, goods, old, decided])).digest("hex")
}

interface StepRow { step: string; openingOn: Date | null; fingerprint: string; compared: number; differences: number; reason: string; authorName: string; createdAt: Date }
const lastStep = (orgId: string, legalEntityId: string, step: "checked" | "erased" | "started"): Promise<StepRow | null> =>
  prisma.erpTrialStep.findFirst({ where: { organizationId: orgId, legalEntityId, step }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })

/** «Регламентная операция» is not among them: the person wrote none of it, and it goes with the trial. */
async function countTrial(orgId: string, legalEntityId: string, openingOn: string, db: Tx = prisma): Promise<TrialCount> {
  const rows = (await db.$queryRaw`
    SELECT "kind", COUNT(*)::int AS "count", COUNT(*) FILTER (WHERE "state" = 'posted' AND "date" < ${dayAfter(openingOn)}::date)::int AS "earlier" FROM "erp_documents"
     WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} AND "kind" NOT IN (${Prisma.join([...OPENING_KINDS, MONTH_OPERATION_KIND])}) GROUP BY 1`) as { kind: string; count: number; earlier: number }[]
  const sum = (some: readonly { count: number }[]) => some.reduce((all, one) => all + one.count, 0)
  return {
    total: sum(rows), earlier: rows.reduce((all, one) => all + one.earlier, 0),
    groups: TRIAL_GROUPS.map((group) => ({ group, count: sum(rows.filter((one) => trialGroup(one.kind) === group)) })).filter((one) => one.count > 0),
  }
}

export async function readOpeningCheck(orgId: string, legalEntityId: string): Promise<OpeningCheck> {
  const home = await readOpeningHome(orgId, legalEntityId)
  const openingOn = home.openingOn
  if (!openingOn) throw new ErpRefusal("OPENING_DAY_REQUIRED", 409)
  const [clock, entity, chart, said, decisions, opening, signed, started, trial, fingerprint, items, companies, contracts] = await Promise.all([
    organizationClock(orgId),
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { state: true } }) as Promise<{ state: string } | null>,
    readChart(orgId),
    prisma.erpOpeningCheck.findMany({ where: { organizationId: orgId, legalEntityId }, orderBy: { account: "asc" } }) as Promise<{ account: string; name: string; balance: unknown }[]>,
    prisma.erpVatDecision.findMany({ where: { organizationId: orgId, legalEntityId } }) as Promise<{ settlementDocumentId: string | null; account: string | null; amount: unknown; decision: string; month: Date | null; authorName: string; createdAt: Date }[]>,
    vatOfOpening(orgId, legalEntityId), lastStep(orgId, legalEntityId, "checked"), lastStep(orgId, legalEntityId, "started"), countTrial(orgId, legalEntityId, openingOn), fingerprintOf(orgId, legalEntityId, openingOn),
    prisma.product.count({ where: { organizationId: orgId } }) as Promise<number>, prisma.company.count({ where: { organizationId: orgId } }) as Promise<number>, prisma.erpContract.count({ where: { organizationId: orgId, legalEntityId } }) as Promise<number>,
  ])
  const { rows, others } = checkRows(chart, home.entered, said.map((one) => ({ account: one.account, name: one.name, balance: money(one.balance) })))
  const decided = decisions.map((one): Decided => ({ settlementDocumentId: one.settlementDocumentId, account: one.account, amount: money(one.amount), decision: one.decision as VatDecision, month: dayOf(one.month)?.slice(0, 7) ?? null, authorName: one.authorName, decidedAt: clock(one.createdAt) }))
  const goods = home.goods.documents
  return {
    legalEntityId, legalEntityName: home.legalEntityName, openingOn, startsOn: dayAfter(openingOn), state: entity?.state === "live" ? "live" : "setup", startedBy: started?.authorName ?? "", startedAt: started ? clock(started.createdAt) : null,
    rows, others, more: moreAccounts(chart, rows), counts: countRows(rows), questions: vatQuestions(opening.vat, opening.debts, rows, decided), fingerprint,
    signature: signed && { signedBy: signed.authorName, signedAt: clock(signed.createdAt), reason: signed.reason, compared: signed.compared, differences: signed.differences, holds: signed.fingerprint === fingerprint && dayOf(signed.openingOn) === openingOn },
    drafts: home.sections.filter((one) => one.lines > 0 && one.state !== "posted").length + goods.filter((one) => one.state !== "posted").length,
    hasBalances: home.sections.some((one) => one.lines > 0) || goods.length > 0, total: home.totals.debit, trial, kept: { items, companies, contracts },
  }
}

/** For the head of every screen of the balances: is it the trial still, and do the balances stand signed. */
export async function readTrialState(orgId: string, legalEntityId: string, openingOn: string): Promise<{ state: "setup" | "live"; signed: boolean }> {
  const [entity, signed] = await Promise.all([prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { state: true } }) as Promise<{ state: string } | null>, lastStep(orgId, legalEntityId, "checked")])
  return { state: entity?.state === "live" ? "live" : "setup", signed: signed !== null && dayOf(signed.openingOn) === openingOn && signed.fingerprint === (await fingerprintOf(orgId, legalEntityId, openingOn)) }
}

// Writing

/** The figures of the previous program, all at once: what is not named is no longer said. */
export async function writeOldBalances(orgId: string, userId: string, legalEntityId: string, balances: readonly OldBalance[]): Promise<OpeningCheck> {
  const before = await readOpeningCheck(orgId, legalEntityId)
  await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    await tx.erpOpeningCheck.deleteMany({ where: { organizationId: orgId, legalEntityId } })
    if (balances.length) await tx.erpOpeningCheck.createMany({ data: balances.map((one) => ({ organizationId: orgId, legalEntityId, ...one })) })
  })
  const after = await readOpeningCheck(orgId, legalEntityId)
  await logAudit(orgId, "update", "erp_opening_check", legalEntityId, before.legalEntityName, { newValue: { accounts: balances.length, differences: after.counts.differences }, userId })
  return after
}

/** What a person said of one sum of the VAT, or took back (rule I-09). */
export async function decideVat(orgId: string, userId: string, legalEntityId: string, asked: { key: string; decision: VatDecision | null; amount: string }): Promise<OpeningCheck> {
  const check = await readOpeningCheck(orgId, legalEntityId)
  const one = check.questions.find((it) => it.key === asked.key)
  // Another sum stands there now: the answer was about the one the person saw.
  if (!one || units(one.amount) !== units(asked.amount)) throw new ErpRefusal("VAT_QUESTION_CHANGED", 409)
  if (one.kind === "gap" && asked.decision === "take") throw new ErpRefusal("VAT_TAKE_NEEDS_INVOICE", 409)
  if (one.settlementDocumentId && one.decision === "take" && asked.decision !== "take" && (await takenAlready(orgId, one.settlementDocumentId))) throw new ErpRefusal("VAT_TAKEN_ALREADY", 409)
  const person = await personOf(orgId, userId)
  await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    await tx.erpVatDecision.deleteMany({ where: { organizationId: orgId, legalEntityId, ...(one.settlementDocumentId ? { settlementDocumentId: one.settlementDocumentId } : { account: one.account }) } })
    if (asked.decision) await tx.erpVatDecision.create({ data: {
      organizationId: orgId, legalEntityId, settlementDocumentId: one.settlementDocumentId, account: one.settlementDocumentId ? null : one.account, amount: one.amount, decision: asked.decision, month: asked.decision === "take" ? asDay(check.startsOn) : null, authorId: person.id, authorName: person.name,
    } })
  })
  await logAudit(orgId, "update", "erp_vat_decision", one.key, one.paperNumber || one.account, { oldValue: { decision: one.decision }, newValue: { decision: asked.decision, amount: one.amount }, userId })
  return readOpeningCheck(orgId, legalEntityId)
}
/** A month has taken the VAT of this card: the decision it was taken by stands. */
const takenAlready = async (orgId: string, settlementDocumentId: string): Promise<boolean> => {
  const [row] = (await prisma.$queryRaw`SELECT COALESCE(SUM("vat"), 0) > 0 AS "taken" FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "settlementDocumentId" = ${settlementDocumentId} AND "side" = 'purchase' AND "event" = 'recognized'`) as { taken: boolean }[]
  return row?.taken === true
}

/** «Остатки сверены» (rule A-76): who and when, under exactly what the person saw. */
export async function signBalances(orgId: string, userId: string, legalEntityId: string, asked: { fingerprint: string; reason: string }): Promise<OpeningCheck> {
  const check = await readOpeningCheck(orgId, legalEntityId)
  if (check.fingerprint !== asked.fingerprint) throw new ErpRefusal("BALANCES_CHANGED", 409)
  if (check.drafts > 0) throw new ErpRefusal("OPENING_DRAFTS", 409, { count: check.drafts })
  const stop = signingStops(check.rows, check.questions, asked.reason)
  if (stop) throw new ErpRefusal(stop, 409)
  const person = await personOf(orgId, userId)
  await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    if ((await fingerprintOf(orgId, legalEntityId, check.openingOn, tx)) !== asked.fingerprint) throw new ErpRefusal("BALANCES_CHANGED", 409)
    await tx.erpTrialStep.create({ data: { organizationId: orgId, legalEntityId, step: "checked", openingOn: asDay(check.openingOn), fingerprint: asked.fingerprint, compared: check.counts.compared, differences: check.counts.differences, reason: asked.reason.trim(), authorId: person.id, authorName: person.name } })
  })
  await logAudit(orgId, "approve", "erp_opening_check", legalEntityId, check.legalEntityName, { newValue: { ...check.counts, reason: asked.reason.trim() }, userId })
  return readOpeningCheck(orgId, legalEntityId)
}

/** The documents of the trial and all they wrote leave the books in the transaction it is asked in; an invoice of the CRM they paid or shipped is free again. */
async function eraseIn(tx: Tx, orgId: string, userId: string, legalEntityId: string, keepOpening: boolean): Promise<{ erased: number; effects: InvoiceEffect[] }> {
  // The organization first, as every document that is being written holds it: nobody adds one meanwhile.
  const [entity] = (await tx.$queryRaw`SELECT "state" FROM "erp_legal_entities" WHERE "organizationId" = ${orgId} AND "id" = ${legalEntityId} FOR UPDATE`) as { state: string }[]
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  if (entity.state !== "setup") throw new ErpRefusal("WORKS_ALREADY", 409)
  const paid: { id: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, legalEntityId, kind: { in: ["bank_in", "cash_in"] }, invoiceId: { not: null }, state: "posted" }, select: { id: true } })
  const effects: InvoiceEffect[] = []
  for (const { id } of paid) {
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "marked" } })
    effects.push(...(await syncInvoicePayment(tx, orgId, userId, id)))
  }
  // Goods of the trial were promised to customers (card 047f): the promises go with them.
  await tx.erpReservation.deleteMany({ where: { organizationId: orgId, legalEntityId } })
  const [row] = (await tx.$queryRaw`SELECT erp_erase_trial(${legalEntityId}, ${keepOpening}) AS "erased"`) as { erased: number }[]
  return { erased: Number(row.erased), effects }
}
/** The number the person saw is the number that goes: one document more, and it is asked again. */
async function sameTrial(tx: Tx, orgId: string, legalEntityId: string, openingOn: string, seen: number) {
  const { total } = await countTrial(orgId, legalEntityId, openingOn, tx)
  if (total !== seen) throw new ErpRefusal("TRIAL_CHANGED", 409, { count: total })
}

/** «Сбросить пробные данные» (rule A-03): with the balances of the beginning, or without them. */
export async function eraseTrial(orgId: string, userId: string, legalEntityId: string, asked: { keepOpening: boolean; seen: number }): Promise<{ erased: number }> {
  const entity: { name: string; openingOn: Date | null } | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true, openingOn: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  const person = await personOf(orgId, userId)
  const { erased, effects } = await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    await sameTrial(tx, orgId, legalEntityId, dayOf(entity.openingOn) ?? "1900-01-31", asked.seen)
    const done = await eraseIn(tx, orgId, userId, legalEntityId, asked.keepOpening)
    await tx.erpTrialStep.create({ data: { organizationId: orgId, legalEntityId, step: "erased", openingOn: entity.openingOn, documents: done.erased, authorId: person.id, authorName: person.name } })
    return done
  })
  afterInvoiceEffects(orgId, userId, effects)
  await logAudit(orgId, "delete", "erp_trial", legalEntityId, entity.name, { newValue: { documents: erased, keepOpening: asked.keepOpening }, userId })
  return { erased }
}

/** «Начать работу»: the trial erased or kept, and the organization works; there is no way back (rules A-03, A-76). */
export async function startWork(orgId: string, userId: string, legalEntityId: string, asked: { erase: boolean; seen: number }): Promise<OpeningCheck> {
  const check = await readOpeningCheck(orgId, legalEntityId)
  if (check.state === "live") throw new ErpRefusal("WORKS_ALREADY", 409)
  if (!check.signature?.holds) throw new ErpRefusal("BALANCES_NOT_SIGNED", 409)
  const person = await personOf(orgId, userId)
  const { erased, effects } = await inTransaction(async (tx: Tx) => {
    await holdOpening(tx, orgId, legalEntityId)
    await sameTrial(tx, orgId, legalEntityId, check.openingOn, asked.seen)
    if ((await fingerprintOf(orgId, legalEntityId, check.openingOn, tx)) !== check.fingerprint) throw new ErpRefusal("BALANCES_CHANGED", 409)
    const done = asked.erase && asked.seen > 0 ? await eraseIn(tx, orgId, userId, legalEntityId, true) : { erased: 0, effects: [] }
    const changed: { count: number } = await tx.erpLegalEntity.updateMany({ where: { organizationId: orgId, id: legalEntityId, state: "setup" }, data: { state: "live", updatedAt: new Date() } })
    if (changed.count !== 1) throw new ErpRefusal("WORKS_ALREADY", 409)
    await tx.erpTrialStep.create({ data: { organizationId: orgId, legalEntityId, step: "started", openingOn: asDay(check.openingOn), documents: done.erased, authorId: person.id, authorName: person.name } })
    return done
  })
  afterInvoiceEffects(orgId, userId, effects)
  await logAudit(orgId, "update", "erp_legal_entity", legalEntityId, check.legalEntityName, { oldValue: { state: "setup" }, newValue: { state: "live", erased }, userId })
  return readOpeningCheck(orgId, legalEntityId)
}
