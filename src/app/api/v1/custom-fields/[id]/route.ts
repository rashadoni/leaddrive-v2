import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { OWN_FIELD_DESCRIPTION_MAX, ownTypeChangeRefusal } from "@/lib/custom-fields/own-fields"
import { recordsHoldingSeveral } from "@/lib/custom-fields/own-fields-store"

const updateCustomFieldSchema = z.object({
  entityType: z.string().min(1).optional(),
  fieldName: z.string().min(1).max(200).optional(),
  fieldLabel: z.string().min(1).max(200).optional(),
  fieldType: z.string().min(1).optional(),
  options: z.array(z.string()).optional(),
  isRequired: z.boolean().optional(),
  isRecommended: z.boolean().optional(),
  adminOnly: z.boolean().optional(),
  defaultValue: z.string().optional(),
  description: z.string().trim().max(OWN_FIELD_DESCRIPTION_MAX).nullable().optional().transform((value) => value === undefined ? undefined : value || null),
  isActive: z.boolean().optional(),
})

export const GET = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const field = await prisma.customField.findFirst({
      where: { id, organizationId: orgId },
    })
    if (!field) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: field })
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }
})

export const PUT = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const body = await req.json()
  const parsed = updateCustomFieldSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  try {
    // «Several values»: a one-choice list may become it, and go back only while no record holds two
    // (src/lib/custom-fields/own-fields.ts). Stored values are not rewritten — each reads in the new type.
    if (parsed.data.fieldType !== undefined || parsed.data.entityType !== undefined) {
      const current = await prisma.customField.findFirst({
        where: { id, organizationId: orgId },
        select: { entityType: true, fieldType: true, fieldName: true },
      })
      if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
      const entityType = parsed.data.entityType ?? current.entityType
      const to = parsed.data.fieldType ?? current.fieldType
      const heldMoreThanOne = current.fieldType === "multiselect" && to === "select"
        ? await recordsHoldingSeveral(prisma, current.entityType, orgId, current.fieldName)
        : 0
      const refusal = ownTypeChangeRefusal({ entityType, from: current.fieldType, to, heldMoreThanOne })
      if (refusal) {
        return NextResponse.json({
          error: refusal === "SEVERAL_VALUES_HELD"
            ? `${heldMoreThanOne} records hold more than one value of this field`
            : "This change of the field's type would lose its values",
          code: refusal,
          ...(refusal === "SEVERAL_VALUES_HELD" ? { count: heldMoreThanOne } : {}),
        }, { status: refusal === "MULTI_NOT_FOR_ENTITY" ? 400 : 409 })
      }
    }
    // One level at a time (CHECK custom_fields_requirement_check): turning one
    // on turns the other off, whichever of the two the caller sent.
    const level = parsed.data.isRequired === true
      ? { isRequired: true, isRecommended: false }
      : parsed.data.isRecommended === true
        ? { isRequired: false, isRecommended: true }
        : {}
    const result = await prisma.customField.updateMany({
      where: { id, organizationId: orgId },
      data: { ...parsed.data, ...level },
    })
    if (result.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const updated = await prisma.customField.findFirst({ where: { id, organizationId: orgId } })
    return NextResponse.json({ success: true, data: updated })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const result = await prisma.customField.deleteMany({ where: { id, organizationId: orgId } })
    if (result.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: { deleted: id } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
