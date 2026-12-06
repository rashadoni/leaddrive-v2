import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { OWN_FIELD_DESCRIPTION_MAX } from "@/lib/custom-fields/own-fields"

const createCustomFieldSchema = z.object({
  entityType: z.string().min(1),
  fieldName: z.string().min(1).max(200),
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

  try {
    const field = await prisma.customField.create({
      data: {
        organizationId: orgId,
        ...parsed.data,
        // One level at a time: required wins over recommended.
        isRecommended: parsed.data.isRecommended && !parsed.data.isRequired,
      },
    })
    return NextResponse.json({ success: true, data: field }, { status: 201 })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
