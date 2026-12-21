import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { OWN_FIELD_DESCRIPTION_MAX, ownTypeChangeRefusal } from "@/lib/custom-fields/own-fields"
import { fieldNameFromLabel } from "@/lib/list-columns"

const createCustomFieldSchema = z.object({
  entityType: z.string().min(1),
  // The name integrations read. A person never types it (owner 2026-12-07: «пользователю обычному трудно будет
  // понимать»): without it the server spells it from the label, «Çatdırılma tarixi» → chatdirilma_tarixi, and takes
  // the next free one of this object (chatdirilma_tarixi_2). An API client may still name it.
  fieldName: z.string().min(1).max(200).optional(),
  fieldLabel: z.string().min(1).max(200),
  fieldType: z.string().min(1),
  options: z.array(z.string()).optional().default([]),
  isRequired: z.boolean().optional().default(false),
  // «Желательно заполнить» (a blue star) and «меняет только администратор»
  // (a lock) — src/lib/custom-fields/own-fields.ts.
  isRecommended: z.boolean().optional().default(false),
  adminOnly: z.boolean().optional().default(false),
  defaultValue: z.string().optional(),
  // «Зачем это поле»: one sentence; empty is none.
  description: z.string().trim().max(OWN_FIELD_DESCRIPTION_MAX).optional().transform((value) => value || null),
  isActive: z.boolean().optional().default(true),
})

export const GET = withRls(async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const entityType = searchParams.get("entityType") || ""

  try {
    const where = {
      organizationId: orgId,
      ...(entityType ? { entityType } : {}),
    }

    const fields = await prisma.customField.findMany({
      where,
      orderBy: { sortOrder: "asc" },
    })

    return NextResponse.json({ success: true, data: fields })
  } catch (e) {
    console.error("[custom-fields GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRls(async (req, { orgId }) => {
  const body = await req.json()
  const parsed = createCustomFieldSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  // «Several values» lives on deals, companies, contacts and leads; tasks keep their fields elsewhere.
  const typeRefusal = ownTypeChangeRefusal({ entityType: parsed.data.entityType, from: null, to: parsed.data.fieldType })
  if (typeRefusal) return NextResponse.json({ error: "This kind of record has no «several values» field", code: typeRefusal }, { status: 400 })

  try {
    const fieldName = parsed.data.fieldName ?? fieldNameFromLabel(
      parsed.data.fieldLabel,
      (await prisma.customField.findMany({
        where: { organizationId: orgId, entityType: parsed.data.entityType },
        select: { fieldName: true },
      })).map((existing) => existing.fieldName),
    )
    const field = await prisma.customField.create({
      data: {
        organizationId: orgId,
        ...parsed.data,
        fieldName,
        // One level at a time: required wins over recommended.
        isRecommended: parsed.data.isRecommended && !parsed.data.isRequired,
      },
    })
    return NextResponse.json({ success: true, data: field }, { status: 201 })
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return NextResponse.json({ error: "A field with this name already exists", code: "FIELD_NAME_TAKEN" }, { status: 409 })
    }
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
