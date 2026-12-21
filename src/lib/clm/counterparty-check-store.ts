/**
 * The last counterparty check of a VÖEN, kept per organization (`counterparty_tax_checks`, one row per VÖEN): the
 * wizard writes it on «Заполнить и проверить», the counterparty card on «Проверить снова», and the card and the list
 * read its date. Only the registry's public facts are kept — nothing of the contract or the person's typing.
 */
import { prisma } from "@/lib/prisma"
import type { TaxpayerFacts } from "@/lib/companies/az-taxpayer-check"
import { companyQuestions } from "@/lib/clm/counterparty-check"

export interface StoredTaxCheck {
  voen: string
  facts: TaxpayerFacts
  questions: number
  checkedAt: string
  checkedBy: { id: string; name: string } | null
}

type Row = { voen: string; facts: unknown; questions: number; checkedAt: Date; checkedBy: string | null }

async function withNames(orgId: string, rows: Row[]): Promise<StoredTaxCheck[]> {
  const ids = [...new Set(rows.map((row) => row.checkedBy).filter((id): id is string => Boolean(id)))]
  const users = ids.length === 0 ? [] : await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } })
  const byId = new Map<string, string>((users as Array<{ id: string; name: string | null }>).map((user) => [user.id, user.name ?? ""]))
  return rows.map((row) => ({
    voen: row.voen,
    facts: row.facts as TaxpayerFacts,
    questions: row.questions,
    checkedAt: row.checkedAt.toISOString(),
    checkedBy: row.checkedBy && byId.has(row.checkedBy) ? { id: row.checkedBy, name: byId.get(row.checkedBy) || "" } : null,
  }))
}

/** Keep a fresh check; it replaces the VÖEN's previous one. */
export async function saveTaxCheck(orgId: string, userId: string | null, facts: TaxpayerFacts, at: Date = new Date()): Promise<StoredTaxCheck> {
  const questions = companyQuestions(facts)
  const data = { facts: facts as object, questions, checkedAt: at, checkedBy: userId }
  const row = await prisma.counterpartyTaxCheck.upsert({
    where: { organizationId_voen: { organizationId: orgId, voen: facts.voen } },
    create: { organizationId: orgId, voen: facts.voen, ...data },
    update: data,
    select: { voen: true, facts: true, questions: true, checkedAt: true, checkedBy: true },
  })
  return (await withNames(orgId, [row as Row]))[0]
}

/** The last checks of these VÖENs, by VÖEN. */
export async function readTaxChecks(orgId: string, voens: readonly string[]): Promise<Map<string, StoredTaxCheck>> {
  const wanted = [...new Set(voens.filter((voen) => /^\d{10}$/.test(voen)))]
  if (wanted.length === 0) return new Map()
  const rows = await prisma.counterpartyTaxCheck.findMany({
    where: { organizationId: orgId, voen: { in: wanted } },
    select: { voen: true, facts: true, questions: true, checkedAt: true, checkedBy: true },
  })
  return new Map((await withNames(orgId, rows as Row[])).map((check) => [check.voen, check]))
}
