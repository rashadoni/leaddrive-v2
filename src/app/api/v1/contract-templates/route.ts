/**
 * CLM Slice 1b — Contract Templates list + create.
 *
 * GET  /api/v1/contract-templates  — org-scoped list with optional name search
 * POST /api/v1/contract-templates  — create a new template (version starts at 1)
 *
 * With `starterKey` the new template is the organization's own wording of a ready-made one («Ваш текст», owner
 * 2026-12-05): it takes that template's place in the library and in «Новый договор». One per organization and
 * ready-made template — a second is refused with the first one's id (409 `STARTER_VARIANT_EXISTS`).
 *
 * One name, one template (src/lib/clm/template-name.ts, owner 2026-12-08): a name another template of the organization
 * bears, or a ready-made one is offered under, is refused with that template (409 `TEMPLATE_NAME_TAKEN`).
 *
 * Auth: org-scoped via getOrgId. Gated by the "contracts" module.
 * Mirrors the guard pattern in src/app/api/v1/quotes/route.ts.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { withRls } from "@/lib/with-rls"
import { templateProblems } from "@/lib/contract-lifecycle/template-check"
import { STARTER_NAMES, starterByKey } from "@/lib/clm/starter-templates"
import { templateNameClash } from "@/lib/clm/template-name"
import { freeTemplateSlug } from "@/lib/clm/template-library"
import { setStarterHidden } from "@/lib/clm/template-library-store"
import { withPreviousSummary } from "@/lib/clm/template-previous"

// ─── Zod schemas ────────────────────────────────────────────────────────────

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

const createTemplateSchema = z.object({
  name: z.string().min(1).max(255),
  slug: z.string().min(1).max(100).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().optional(),
  clauses: z.array(clauseBlockSchema).default([]),
  variables: z.array(variableSchema).default([]),
  defaultContractType: z.string().optional(),
  defaultDurationMonths: z.number().int().positive().optional(),
  /** The ready-made template this is the organization's own wording of (src/lib/clm/starter-templates.ts). */
  starterKey: z.string().min(1).max(40).optional(),
})

// ─── GET /api/v1/contract-templates ─────────────────────────────────────────

export const GET = withRls(async (req, { orgId, session }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const { searchParams } = new URL(req.url)
  const search = searchParams.get("search") || ""
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"))
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "50")))

  try {
    const where = {
      organizationId: orgId,
      ...(search ? { name: { contains: search, mode: "insensitive" as const } } : {}),
    }

    const [templates, total] = await Promise.all([
      prisma.contractTemplate.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          version: true,
          clauses: true,
          variables: true,
          defaultContractType: true,
          defaultDurationMonths: true,
          isActive: true,
          starterKey: true,
          previousText: true,
          createdBy: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.contractTemplate.count({ where }),
    ])

    // the kept text stays on the server: a row says only that there is one
    return NextResponse.json({ success: true, data: { templates: templates.map(withPreviousSummary), total, page, limit, search } })
  } catch (e) {
    console.error("[contract-templates GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// ─── POST /api/v1/contract-templates ────────────────────────────────────────

export const POST = withRls(async (req, { orgId, session }) => {
  if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "contracts")))
    return moduleDisabledResponse("contracts")

  const body = await req.json()
  const parsed = createTemplateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const { name, slug, description, clauses, variables, defaultContractType, defaultDurationMonths, starterKey } = parsed.data
  const starter = starterKey ? starterByKey(starterKey) : null
  if (starterKey && !starter) return NextResponse.json({ error: "Template not found", code: "STARTER_NOT_FOUND" }, { status: 404 })

  // A template no contract could be made from is refused here, in words the page shows.
  const problems = templateProblems(clauses, variables)
  if (problems.length > 0) {
    return NextResponse.json({ error: "The template has problems", code: "TEMPLATE_CHECK", problems }, { status: 400 })
  }

  // Auto-generate slug from name if not provided
  const resolvedSlug =
    slug ??
    (name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 100) ||
      // A name with no Latin letters («Договор поставки») leaves nothing: the second such template
      // would collide on the empty slug.
      `template-${Date.now().toString(36)}`)

  const variantExists = (variantId?: string) =>
    NextResponse.json(
      { error: "The organization already has its own wording of this template", code: "STARTER_VARIANT_EXISTS", ...(variantId ? { variantId } : {}) },
      { status: 409 },
    )

  try {
    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // One save of a template at a time in an organization: its name and its address are read and taken in one
      // step, so two people saving one name in the same second get one template and one refusal.
      await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR UPDATE`
      const named: Array<{ id: string; name: string; isActive: boolean; starterKey: string | null; slug: string }> = await tx.contractTemplate.findMany({
        where: { organizationId: orgId },
        select: { id: true, name: true, isActive: true, starterKey: true, slug: true },
      })
      if (starter) {
        const mine = named.find((row) => row.starterKey === starter.key)
        if (mine) return { variantOf: mine.id } as const
      }
      // One name, one template (template-name.ts, owner 2026-12-08: «завтра представь 50 дублей»): a second
      // «Xidmət müqaviləsi» is refused with the template that bears the name, and the page offers to put the text
      // in that template's place.
      const clash = templateNameClash(name, named, STARTER_NAMES, { starterKey: starter?.key ?? null })
      if (clash) return { clash } as const
      // The address nobody sees: the ready-made template's key reads best; one the page did not name is taken free
      // («-2», «-3»…) — a copy taken before 2026-12-05 may hold the key already.
      const base = starter && !slug ? starter.key : resolvedSlug
      const template = await tx.contractTemplate.create({
        data: {
          organizationId: orgId,
          name,
          slug: slug ?? freeTemplateSlug(base, new Set(named.map((row) => row.slug))),
          ...(starter ? { starterKey: starter.key } : {}),
          description,
          clauses,
          variables,
          defaultContractType: defaultContractType ?? "service_agreement",
          defaultDurationMonths,
          version: 1,
          createdBy: session?.userId ?? undefined,
        },
      })
      return { template } as const
    })
    if ("variantOf" in outcome) return variantExists(outcome.variantOf)
    if ("clash" in outcome) {
      return NextResponse.json({ error: "A template with this name already exists", code: "TEMPLATE_NAME_TAKEN", clash: outcome.clash }, { status: 409 })
    }
    const template = outcome.template

    if (starter) {
      // The organization's own wording answers for itself from now on: a ready-made template hidden earlier
      // would otherwise come back hidden when the wording is deleted.
      await setStarterHidden(orgId, starter.key, false).catch((e: unknown) => console.error("[contract-templates POST] hidden mark not cleared:", e))
    }

    return NextResponse.json({ success: true, data: template }, { status: 201 })
  } catch (e: any) {
    // The saves wait for one another on the organization's row, so a unique index refuses only what the request named
    // itself: the slug it chose. (organizationId, starterKey) stays the database's own word on the wording.
    if (e?.code === "P2002") {
      const target = String(Array.isArray(e?.meta?.target) ? e.meta.target.join(",") : e?.meta?.target ?? "")
      if (starter && target.includes("starterKey")) return variantExists()
      return NextResponse.json({ error: "A template with this slug already exists", code: "SLUG_TAKEN" }, { status: 409 })
    }
    console.error("[contract-templates POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
