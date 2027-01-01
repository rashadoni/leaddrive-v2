/**
 * GET /api/v1/contracts/counterparties — «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах»,
 * «Давай»): every company and private person the organization has a contract with, one line each
 * (src/lib/clm/counterparties.ts).
 *
 * Under the contracts module, not the CRM's: a client with Contracts alone has no `/companies` to open. Companies are
 * listed to a role that reads companies, private persons to one that reads contacts — the same roles that see them
 * in the wizard (/api/v1/contracts/parties). A person's FİN goes out as its last three signs only.
 *
 * `debtShown` — Finance is on for the organization and this reader, and the role reads invoices; otherwise each
 * line's `debt` is null and the screen draws no such column (owner: without Finance there are no invoices).
 *
 * A company's line carries its last check in the tax registry (`taxCheck`: when, how many questions; 2026-12-04).
 *
 * `?q=` — part of a name or a VÖEN; a whole FİN (7 signs) finds the person by the blind index, never by text.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight } from "@/lib/field-sight"
import { checkPermission } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { counterpartySummaries, type CounterpartyContract } from "@/lib/clm/counterparties"
import { loadPersonDocuments, contactIdsWithFin } from "@/lib/contacts/person-document-store"
import { maskedFin, normaliseFin } from "@/lib/contacts/person-document"
import { readTaxChecks } from "@/lib/clm/counterparty-check-store"

const OPEN_MILESTONE = { notIn: ["completed", "cancelled"] }
const OWING_INVOICE = { notIn: ["cancelled", "refunded", "draft", "paid"] }
const MAX_CONTRACTS = 5000

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null)

export const GET = withRlsAuth("contracts", "read", async (req, auth) => {
  const { orgId, role } = auth
  const mayCompanies = checkPermission(role, "companies", "read")
  const mayPeople = checkPermission(role, "contacts", "read")
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim()
  try {
    const voenShown = (await fieldSight(orgId, role)).sees("company", "voen")
    const debtShown = checkPermission(role, "invoices", "read") && (await readerHasModule(auth, "finance"))

    const rows = await prisma.contract.findMany({
      where: { organizationId: orgId, OR: [{ companyId: { not: null } }, { contactId: { not: null } }] },
      select: {
        id: true, contractNumber: true, status: true, valueAmount: true, currency: true,
        startDate: true, endDate: true, autoRenew: true, companyId: true, contactId: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_CONTRACTS,
    })
    const contracts: CounterpartyContract[] = rows.map((row: (typeof rows)[number]) => ({
      id: row.id,
      contractNumber: row.contractNumber,
      status: row.status,
      valueAmount: row.valueAmount === null ? null : Number(row.valueAmount),
      currency: row.currency,
      startDate: iso(row.startDate),
      endDate: iso(row.endDate),
      autoRenew: row.autoRenew,
      companyId: row.companyId,
      contactId: row.contactId,
    }))
    const ids = contracts.map((contract) => contract.id)

    const [milestones, invoices] = await Promise.all([
      ids.length === 0
        ? Promise.resolve([])
        : prisma.contractMilestone.findMany({
            where: { organizationId: orgId, contractId: { in: ids }, status: OPEN_MILESTONE, dueAt: { not: null } },
            select: { contractId: true, label: true, dueAt: true, party: true },
          }),
      !debtShown || ids.length === 0
        ? Promise.resolve(debtShown ? [] : null)
        : prisma.invoice.findMany({
            where: { organizationId: orgId, contractId: { in: ids }, status: OWING_INVOICE },
            select: { contractId: true, status: true, balanceDue: true, currency: true },
          }),
    ])

    const summaries = counterpartySummaries(
      contracts,
      milestones.map((m: { contractId: string; label: string; dueAt: Date | null; party: string | null }) => ({ contractId: m.contractId, label: m.label, dueAt: iso(m.dueAt), party: m.party })),
      invoices === null
        ? null
        : invoices.map((inv: { contractId: string | null; status: string; balanceDue: unknown; currency: string | null }) => ({
            contractId: inv.contractId ?? "", status: inv.status, balanceDue: Number(inv.balanceDue) || 0, currency: inv.currency,
          })),
    ).filter((line) => (line.kind === "company" ? mayCompanies : mayPeople))

    const companyIds = summaries.filter((line) => line.kind === "company").map((line) => line.id)
    const personIds = summaries.filter((line) => line.kind === "person").map((line) => line.id)
    const [companies, people, documents, finMatches] = await Promise.all([
      companyIds.length === 0
        ? Promise.resolve([])
        : prisma.company.findMany({ where: { organizationId: orgId, id: { in: companyIds } }, select: { id: true, name: true, voen: true } }),
      personIds.length === 0
        ? Promise.resolve([])
        : prisma.contact.findMany({ where: { organizationId: orgId, id: { in: personIds } }, select: { id: true, fullName: true } }),
      personIds.length === 0 ? Promise.resolve(new Map()) : loadPersonDocuments(orgId, personIds),
      normaliseFin(q) ? contactIdsWithFin(orgId, normaliseFin(q)!) : Promise.resolve([] as string[]),
    ])
    const companyById = new Map<string, { id: string; name: string; voen: string | null }>(
      (companies as Array<{ id: string; name: string; voen: string | null }>).map((c) => [c.id, c]),
    )
    const personById = new Map<string, { id: string; fullName: string }>((people as Array<{ id: string; fullName: string }>).map((p) => [p.id, p]))

    const needle = q.toLocaleLowerCase()
    const digits = q.replace(/\D/g, "")
    const byFin = new Set(finMatches)
    // The last check in the tax registry: its date and how many questions it raised — the list shows a mark.
    const checks = await readTaxChecks(
      orgId,
      (companies as Array<{ voen: string | null }>).map((c) => c.voen ?? "").filter(Boolean),
    )
    const lines = summaries
      .map((line) => {
        if (line.kind === "company") {
          const company = companyById.get(line.id)
          if (!company) return null
          const check = company.voen ? checks.get(company.voen) : undefined
          return {
            ...line,
            name: company.name,
            voen: voenShown ? company.voen : null,
            finTail: null as string | null,
            taxCheck: check ? { checkedAt: check.checkedAt, questions: check.questions } : null,
          }
        }
        const person = personById.get(line.id)
        if (!person) return null
        const document = documents.get(line.id)
        return { ...line, name: document?.legalName || person.fullName, voen: null as string | null, finTail: maskedFin(document?.fin ?? null), taxCheck: null }
      })
      .filter((line): line is NonNullable<typeof line> => line !== null)
      .filter((line) => {
        if (!q) return true
        if (line.name.toLocaleLowerCase().includes(needle)) return true
        if (line.voen && digits.length >= 3 && line.voen.includes(digits)) return true
        return line.kind === "person" && byFin.has(line.id)
      })
      .sort((a, b) => b.live - a.live || a.name.localeCompare(b.name))

    return NextResponse.json({ success: true, data: { counterparties: lines, debtShown } })
  } catch (e) {
    console.error("[contracts/counterparties GET]", e)
    return NextResponse.json({ error: "Failed to load counterparties" }, { status: 500 })
  }
})
