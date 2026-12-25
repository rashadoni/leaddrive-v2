/** What this person can build a report of: the sections open to them, without the fields hidden from their role. */
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { isChoiceField } from "@/lib/custom-fields/own-fields"
import { isFieldVisible, requireFieldPermissions } from "@/lib/field-filter"
import { REPORT_ENTITIES, type ReportFieldType } from "./fields"
import { loadOwnReportFields } from "./own-columns"
import type { ReportReader } from "./run-report"

export interface OwnSectionField { name: string; label: string; type: ReportFieldType; values: string[] | null; yesNo: boolean }
export interface ReportSection { entity: string; hidden: string[]; own: OwnSectionField[] }

export async function reportSections(reader: ReportReader): Promise<ReportSection[]> {
  const { orgId, role } = reader
  const modules = role === "superadmin" ? null : await getOrgModuleContext(orgId)
  const open = Object.entries(REPORT_ENTITIES).filter(([, { scope }]) => !moduleAccessDenial(reader, modules, scope, "read"))
  return Promise.all(open.map(async ([entity, def]) => {
    const visible = async (owner: string, name: string) => isFieldVisible(await requireFieldPermissions(orgId, role, owner), role, name)
    const hidden: string[] = []
    for (const { name } of def.fields) {
      const [relation, related] = name.split(".")
      if (!await visible(related ? def.relations![relation].entity : def.entity, related ?? name)) hidden.push(name)
    }
    const own = def.own && await visible(def.entity, "customFields") ? await loadOwnReportFields(orgId, def.own) : []
    return {
      entity, hidden,
      own: own.map((field) => ({ name: field.name, label: field.own.fieldLabel, type: field.type, values: isChoiceField(field.own) ? field.own.options : null, yesNo: field.own.fieldType === "boolean" })),
    }
  }))
}
