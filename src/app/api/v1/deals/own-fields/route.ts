import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { holdsSettingsSectionForPath } from "@/lib/settings-sections"
import { changesLockedOwnFields } from "@/lib/custom-fields/own-fields"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"

/**
 * The organisation's own fields of a deal, for everyone who reads deals.
 *
 * The definitions themselves live under Settings (`/api/v1/custom-fields`),
 * which a manager or a salesperson cannot read — and they are the people who
 * fill the fields in. This route is under `/api/v1/deals`, so the role check is
 * the deals one; it hands out what a card or a list column needs and nothing
 * about how to change a definition.
 *
 * `mayChangeLocked` — the reader is an administrator, so a field marked
 * «меняет только администратор» is theirs to change. `mayDefine` — they may
 * add or change fields in Settings. Both are for drawing; the server decides
 * again on every write.
 */
export const GET = withRls(async (_req, { orgId, session }) => {
  const role = session?.role || "admin"
  try {
    // A role the whole block is hidden from (Field permissions → «Свои поля»)
    // does not learn the fields' names either.
    const permissions = await getFieldPermissions(orgId, role, "deal")
    const fields = isFieldVisible(permissions, role, "customFields") ? await loadOwnFields(prisma, orgId, "deal") : []
    const access = permissions.customFields
    return NextResponse.json({
      success: true,
      data: {
        fields,
        editable: changesLockedOwnFields(role) || !access || access === "editable",
        mayChangeLocked: changesLockedOwnFields(role),
        mayDefine: session ? holdsSettingsSectionForPath(session, "/api/v1/custom-fields") : true,
      },
    })
  } catch (error) {
    console.error("[deals own-fields GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
