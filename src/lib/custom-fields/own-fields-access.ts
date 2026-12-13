import { prisma } from "@/lib/prisma"
import type { AuthResult } from "@/lib/api-auth"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { holdsSettingsSectionForPath } from "@/lib/settings-sections"
import { changesLockedOwnFields, type OwnFieldDef, type OwnFieldEntity } from "./own-fields"
import { loadOwnFields } from "./own-fields-store"

/**
 * The organisation's own fields of one kind of record, for everyone who reads that record.
 *
 * The definitions live under Settings (`/api/v1/custom-fields`), which a manager or a
 * salesperson cannot read — and they are the people who fill the fields in. So each entity
 * has its own `…/own-fields` route under its own module; all of them answer this.
 *
 * `mayChangeLocked` — an administrator: a field marked «меняет только администратор» is
 * theirs to change. `mayDefine` — they may add or change fields in Settings. Both are for
 * drawing; the server decides again on every write.
 */
export async function ownFieldsForReader(
  orgId: string,
  person: AuthResult | null,
  entity: OwnFieldEntity,
): Promise<{ fields: OwnFieldDef[]; editable: boolean; mayChangeLocked: boolean; mayDefine: boolean }> {
  const role = person?.role || "admin"
  // A role the whole block is hidden from (Field permissions → «Свои поля») does not learn
  // the fields' names either.
  const permissions = await getFieldPermissions(orgId, role, entity)
  const fields = isFieldVisible(permissions, role, "customFields") ? await loadOwnFields(prisma, orgId, entity) : []
  const access = permissions.customFields
  return {
    fields,
    editable: changesLockedOwnFields(role) || !access || access === "editable",
    mayChangeLocked: changesLockedOwnFields(role),
    mayDefine: person ? holdsSettingsSectionForPath(person, "/api/v1/custom-fields") : true,
  }
}
