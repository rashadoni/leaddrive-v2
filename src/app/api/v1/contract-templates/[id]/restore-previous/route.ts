/**
 * «Əvvəlki mətni qaytar» of a contract template (owner 2026-12-08; the rules — src/lib/clm/template-previous.ts).
 *
 * POST /api/v1/contract-templates/:id/restore-previous — the text the template had before a Word file replaced it
 * takes the present text's place, and the present text is kept in its stead: the same button undoes the way back.
 * Name, description, clauses, questions, type and term move together — they were saved together. The address
 * (`slug`), «hidden from the list» and the ready-made template the row is a wording of stay as they are.
 *
 * Guarded by the version read: a save or another restore that got in first answers 409, nothing is swapped twice.
 * Contracts made from the template keep their own text.
 *
 * Auth: contracts:write, as saving the template.
 */
import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { previousTextOf, readPreviousText, withPreviousSummary } from "@/lib/clm/template-previous"

type Params = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("contracts", "write", async (_req, { orgId, userId, name }, { params }: Params) => {
  const { id } = await params
  try {
    const existing = await prisma.contractTemplate.findFirst({
      where: { id, organizationId: orgId },
      select: {
        id: true,
        version: true,
        name: true,
        description: true,
        clauses: true,
        variables: true,
        defaultContractType: true,
        defaultDurationMonths: true,
        previousText: true,
      },
    })
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const previous = readPreviousText(existing.previousText)
    if (!previous) return NextResponse.json({ error: "No earlier text is kept for this template", code: "NO_PREVIOUS" }, { status: 409 })

    const kept = previousTextOf(existing, "restored", { id: userId, name }, new Date())
    const result = await prisma.contractTemplate.updateMany({
      where: { id, organizationId: orgId, version: existing.version },
      data: {
        name: previous.name,
        description: previous.description,
        clauses: previous.clauses as Prisma.InputJsonValue,
        variables: previous.variables as Prisma.InputJsonValue,
        defaultContractType: previous.defaultContractType,
        defaultDurationMonths: previous.defaultDurationMonths,
        previousText: kept as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    })
    if (result.count === 0) {
      return NextResponse.json({ error: "Version conflict — reload and retry", code: "VERSION_CONFLICT" }, { status: 409 })
    }

    const updated = await prisma.contractTemplate.findFirst({ where: { id, organizationId: orgId } })
    logAudit(orgId, "update", "contract_template", id, previous.name, {
      oldValue: { version: existing.version, clauses: kept.clauses.length },
      newValue: { version: updated?.version ?? existing.version + 1, clauses: previous.clauses.length, previousTextRestored: true, textOfVersion: previous.version },
      ...(userId ? { userId } : {}),
    })
    return NextResponse.json({ success: true, data: updated ? withPreviousSummary(updated) : updated })
  } catch (e) {
    console.error("[contract-templates/:id/restore-previous POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
