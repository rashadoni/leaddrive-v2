/** What this person can build a report of: the sections open to them, without the fields hidden from their role. */
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { isChoiceField } from "@/lib/custom-fields/own-fields"
import { shownStage } from "@/lib/ai/stage-labels"
import { dealStageRule } from "@/lib/crm-metrics"
import { prisma } from "@/lib/prisma"
import type { Locale } from "@/i18n/routing"
import { isFieldVisible, requireFieldPermissions } from "@/lib/field-filter"
import { REPORT_ENTITIES, type ReportFieldType } from "./fields"
import { loadOwnReportFields } from "./own-columns"
import type { ReportReader } from "./run-report"

export interface OwnSectionField {
  name: string; label: string; type: ReportFieldType; values: string[] | null; yesNo: boolean
  /** One record may hold several of its values. */
  several: boolean
}
/** A deal stage as the board shows it, with every spelling it is kept in. */
export interface SectionStage { label: string; names: string[]; won: boolean }
export interface ReportSection { entity: string; hidden: string[]; own: OwnSectionField[]; stages: SectionStage[] }

async function dealStages(orgId: string, locale: Locale): Promise<SectionStage[]> {
  const [rule, rows]: [Awaited<ReturnType<typeof dealStageRule>>, Array<{ name: string; displayName: string }>] = await Promise.all([
    dealStageRule(orgId),
    prisma.pipelineStage.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { name: true, displayName: true } }),
  ])
  const stages = new Map<string, SectionStage>()
  for (const { name, displayName } of rows) {
    if (rule.isWon(name)) continue
    const label = shownStage(name, displayName, locale)
    const known = stages.get(label)
    if (!known) stages.set(label, { label, names: [name], won: false })
    else if (!known.names.includes(name)) known.names.push(name)
  }
  // Won is one choice, however many stages and spellings it has.
  return [...stages.values(), ...(rule.won.length > 0 ? [{ label: shownStage("WON", null, locale), names: [...rule.won], won: true }] : [])]
}

export async function reportSections(reader: ReportReader, locale: Locale): Promise<ReportSection[]> {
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
      stages: entity === "deals" && !hidden.includes("stage") ? await dealStages(orgId, locale) : [],
      own: own.map((field) => ({ name: field.name, label: field.own.fieldLabel, type: field.type, values: isChoiceField(field.own) ? field.own.options : null, yesNo: field.own.fieldType === "boolean", several: field.own.fieldType === "multiselect" })),
    }
  }))
}
