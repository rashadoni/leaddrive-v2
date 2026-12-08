/**
 * CLM Slice 1b — Contract Template detail (GET / PUT / DELETE).
 *
 * GET    /api/v1/contract-templates/:id — fetch one template (org-scoped)
 * PUT    /api/v1/contract-templates/:id — update + bump version
 * DELETE /api/v1/contract-templates/:id — hard delete
 *
 * `keepPrevious` on PUT (2026-12-08, src/lib/clm/template-previous.ts): the page sends it when the person's own Word
 * file replaces the text — the text being replaced is kept on the row, and POST …/:id/restore-previous swaps it
 * back. The kept text never leaves the server: a row goes out with `previous` — when, who, how many clauses.
 *
 * Auth: org-scoped via getOrgId. Gated by the "contracts" module.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { withRls } from "@/lib/with-rls"
import { templateProblems } from "@/lib/contract-lifecycle/template-check"
import { STARTER_NAMES } from "@/lib/clm/starter-templates"
import { templateNameClash, templateNameKey } from "@/lib/clm/template-name"
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { previousTextOf, withPreviousSummary } from "@/lib/clm/template-previous"

// ─── Zod schemas (mirrors route.ts list schema) ──────────────────────────────

const clauseBlockSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  conditional: z
    .object({
      var: z.string().min(1),
      equals: z.union([z.string(), z.number(), z.boolean()]),
    })
    .optional(),
})

const variableSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["string", "number", "date", "boolean"]),
  required: z.boolean(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  label: z.string().max(120).optional(),
  placeholder: z.string().max(200).optional(),
})

const updateTemplateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  slug: z.string().min(1).max(100).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().optional(),
  clauses: z.array(clauseBlockSchema).optional(),
  variables: z.array(variableSchema).optional(),
  defaultContractType: z.string().optional(),
  defaultDurationMonths: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  /** The text is replaced from a Word file: what it replaces is kept for «Əvvəlki mətni qaytar». */
  keepPrevious: z.boolean().optional(),
})

// ─── GET /api/v1/contract-templates/:id ─────────────────────────────────────

export const GET = withRls(async (_req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const { id } = await params

  try {
    const template = await prisma.contractTemplate.findFirst({
      where: { id, organizationId: orgId },
    })
    if (!template) return NextResponse.json({ error: "Not found" }, { status: 404 })

    return NextResponse.json({ success: true, data: withPreviousSummary(template) })
  } catch (e) {
    console.error("[contract-templates GET/:id]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// ─── PUT /api/v1/contract-templates/:id ─────────────────────────────────────

export const PUT = withRls(async (req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const { id } = await params

  const body = await req.json()
  const parsed = updateTemplateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  try {
    // Verify ownership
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
        starterKey: true,
        isActive: true,
      },
    })
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

    // A new name must be free (template-name.ts), and so must the name of a template shown again: a template keeps
    // its own name while it stays as it is, even one doubled before the rule.
    const renamed = parsed.data.name !== undefined && templateNameKey(parsed.data.name) !== templateNameKey(existing.name)
    const shownAgain = parsed.data.isActive === true && !existing.isActive

    // A template no contract could be made from is refused here, in words the page shows.
    if (parsed.data.clauses || parsed.data.variables) {
      const problems = templateProblems(
        (parsed.data.clauses ?? existing.clauses ?? []) as TemplateClause[],
        (parsed.data.variables ?? existing.variables ?? []) as TemplateVariable[],
      )
      if (problems.length > 0) {
        return NextResponse.json({ error: "The template has problems", code: "TEMPLATE_CHECK", problems }, { status: 400 })
      }
    }

    const { keepPrevious, ...fields } = parsed.data
    const changed = Object.keys(fields).filter((key) => (fields as Record<string, unknown>)[key] !== undefined)
    const onlyVisibility = changed.length === 1 && changed[0] === "isActive"
    // Kept only when a text takes the place of a text: a rename sent with the flag keeps nothing.
    const kept = keepPrevious && fields.clauses
      ? previousTextOf(existing, "replaced", { id: session?.userId, name: session?.name }, new Date())
      : null

    // Guarded conditional update: only succeeds if version hasn't changed since we read it.
    // This prevents two concurrent PUT requests from both reading version=N and both writing N+1
    // (the second write would silently overwrite the first — classic lost-update race).
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (renamed || shownAgain) {
        // The name is read and taken in one step with the other saves of the organization's templates.
        await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR UPDATE`
        const named = await tx.contractTemplate.findMany({
          where: { organizationId: orgId },
          select: { id: true, name: true, isActive: true, starterKey: true },
        })
        const clash = templateNameClash(parsed.data.name ?? existing.name, named, STARTER_NAMES, { self: id, starterKey: existing.starterKey })
        if (clash) return { clash } as const
      }
      return tx.contractTemplate.updateMany({
        where: { id, organizationId: orgId, version: existing.version },
        data: {
          ...fields,
          ...(kept ? { previousText: kept as unknown as Prisma.InputJsonValue } : {}),
          // Bump version on every edit — existing contract instances pin via Contract.templateVersion.
          // «Скрыть из списка» and «Вернуть в список» (2026-12-05) change nothing a contract is made from.
          ...(onlyVisibility ? {} : { version: { increment: 1 } }),
        },
      })
    })
    if ("clash" in result) {
      return NextResponse.json({ error: "A template with this name already exists", code: "TEMPLATE_NAME_TAKEN", clash: result.clash }, { status: 409 })
    }
    if (result.count === 0) {
      return NextResponse.json({ error: "Version conflict — reload and retry" }, { status: 409 })
    }

    // Re-fetch to return the updated row with the new version number.
    const updated = await prisma.contractTemplate.findFirst({
      where: { id, organizationId: orgId },
    })
    if (kept) {
      logAudit(orgId, "update", "contract_template", id, updated?.name ?? existing.name, {
        oldValue: { version: existing.version, clauses: kept.clauses.length },
        newValue: { version: updated?.version ?? existing.version + 1, clauses: fields.clauses?.length ?? 0, textReplacedFromWord: true },
        ...(session?.userId ? { userId: session.userId } : {}),
      })
    }

    return NextResponse.json({ success: true, data: updated ? withPreviousSummary(updated) : updated })
  } catch (e: any) {
    if (e?.code === "P2002") {
      return NextResponse.json({ error: "A template with this slug already exists" }, { status: 409 })
    }
    console.error("[contract-templates PUT/:id]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// ─── DELETE /api/v1/contract-templates/:id ──────────────────────────────────

export const DELETE = withRls(async (_req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const { id } = await params

  try {
    const deleted = await prisma.contractTemplate.deleteMany({
      where: { id, organizationId: orgId },
    })
    if (deleted.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error("[contract-templates DELETE/:id]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
