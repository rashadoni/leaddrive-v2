/**
 * Ready-made contract templates (src/lib/clm/starter-templates.ts) on the
 * templates page.
 *
 * GET  ?lang=az|ru|en — the ready-made templates as cards.
 * POST { key }        — a copy of one in the organization's own library: an
 *                       ordinary template from then on, the copy a person edits.
 *
 * The wizard needs neither: it reads the ready-made templates from the code
 * (GET /api/v1/contracts/wizard) and makes a contract from one without a row
 * in `contract_templates`.
 *
 * Auth: contracts:read to look, contracts:write to copy.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import type { FieldLang } from "@/lib/clm/standard-fields"
import { STARTER_TEMPLATES, starterAsLibraryTemplate, starterByKey, starterCard } from "@/lib/clm/starter-templates"

const langOf = (value: string | null): FieldLang => (value === "ru" || value === "en" ? value : "az")

export const GET = withRlsAuth("contracts", "read", async (req) => {
  const lang = langOf(new URL(req.url).searchParams.get("lang"))
  return NextResponse.json({ success: true, data: { starters: STARTER_TEMPLATES.map((starter) => starterCard(starter, lang)) } })
})

const copySchema = z.object({ key: z.string().min(1).max(40) })

/** The first of `base`, `base-2`, `base-3`… no template of the organization has. */
function freeSlug(base: string, taken: ReadonlySet<string>): { slug: string; copy: number } {
  if (!taken.has(base)) return { slug: base, copy: 1 }
  for (let n = 2; ; n++) {
    const slug = `${base}-${n}`
    if (!taken.has(slug)) return { slug, copy: n }
  }
}

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }) => {
  const parsed = copySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const starter = starterByKey(parsed.data.key)
  if (!starter) return NextResponse.json({ error: "Template not found" }, { status: 404 })

  try {
    const existing: Array<{ slug: string }> = await prisma.contractTemplate.findMany({
      where: { organizationId: orgId, slug: { startsWith: starter.key } },
      select: { slug: true },
    })
    const { slug, copy } = freeSlug(starter.key, new Set(existing.map((row) => row.slug)))
    const row = starterAsLibraryTemplate(starter)
    const template = await prisma.contractTemplate.create({
      data: {
        organizationId: orgId,
        slug,
        // A second copy says so in its name: two rows called the same cannot be told apart in the wizard.
        name: copy > 1 ? `${row.name} (${copy})` : row.name,
        description: row.description,
        clauses: row.clauses as unknown as Prisma.InputJsonValue,
        variables: row.variables as unknown as Prisma.InputJsonValue,
        defaultContractType: row.defaultContractType,
        defaultDurationMonths: row.defaultDurationMonths,
        version: 1,
        ...(userId ? { createdBy: userId } : {}),
      },
    })
    logAudit(orgId, "create", "contract_template", template.id, template.name, {
      newValue: { via: "starter", starter: starter.key },
      ...(userId ? { userId } : {}),
    })
    return NextResponse.json({ success: true, data: template }, { status: 201 })
  } catch (e) {
    // Two people copying the same template in the same second: the unique (organizationId, slug) index refuses one.
    if ((e as { code?: string } | null)?.code === "P2002") {
      return NextResponse.json({ error: "Try again", code: "SLUG_TAKEN" }, { status: 409 })
    }
    console.error("[contract-templates/starters POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
