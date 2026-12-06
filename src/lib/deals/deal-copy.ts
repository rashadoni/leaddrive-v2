/**
 * «Сделать копию» сделки (owner, 2026-12-06, from the Dynamics 365 review — «Копировать возможную
 * сделку»; the mock-up «Сделка: четыре мелочи» — «Давай»). A repeat sale to the same customer, or a
 * deal like this one for another: a NEW deal, made by the same command as the form, so a code, a
 * name by the rule, the own fields' requirements and the field permissions are those of any deal.
 *
 * What goes over: company and contact, amount, currency and pipeline, the product lines, own fields
 * and tags, and the note of a name assembled by the rule. What does not: the stage (the copy starts
 * at the pipeline's first open one), the owner (the person who presses), the close date, the
 * campaign, and everything the old deal has lived through — invoices, quotes, contracts, the feed,
 * tasks, files. Pure: the route reads, this decides.
 */
import type { CreateDealCommandInput } from "@/lib/crm-commands/schemas/deal"
import { isEmptyOwnValue, type OwnFieldDef } from "@/lib/custom-fields/own-fields"

export interface DealCopySource {
  name: string
  nameNote: string | null
  companyId: string | null
  contactId: string | null
  pipelineId: string | null
  valueAmount: number
  currency: string
  tags: string[]
  customFields: unknown
}

export interface DealCopyContext {
  /** The first stage of the copy's pipeline that is neither won nor lost; null — no pipeline. */
  firstOpenStage: string | null
  /** The pipeline the copy goes to: the source's while it is active, else none (the default). */
  pipelineId: string | null
  ownDefs: readonly OwnFieldDef[]
  /** Administrators carry locked own fields over; everyone else leaves them to their defaults. */
  mayChangeLocked: boolean
  /** Whether this person may write the deal's field — a field they may not write is not copied. */
  writable: (field: string) => boolean
}

export function dealCopyInput(source: DealCopySource, context: DealCopyContext): CreateDealCommandInput {
  const input: CreateDealCommandInput = { name: source.name }
  const put = <K extends keyof CreateDealCommandInput>(field: K, value: CreateDealCommandInput[K] | null | undefined) => {
    if (value === null || value === undefined) return
    if (!context.writable(field)) return
    input[field] = value
  }
  put("companyId", source.companyId)
  put("contactId", source.contactId)
  if (context.pipelineId) {
    put("pipelineId", context.pipelineId)
    if (input.pipelineId && context.firstOpenStage) put("stage", context.firstOpenStage)
  }
  put("valueAmount", source.valueAmount)
  put("currency", source.currency)
  if (source.tags.length > 0) put("tags", [...source.tags])
  if (source.nameNote) put("nameNote", source.nameNote)

  const stored = source.customFields && typeof source.customFields === "object" && !Array.isArray(source.customFields)
    ? (source.customFields as Record<string, unknown>)
    : {}
  const own: Record<string, unknown> = {}
  for (const def of context.ownDefs) {
    if (def.adminOnly && !context.mayChangeLocked) continue
    const value = stored[def.fieldName]
    if (!isEmptyOwnValue(value)) own[def.fieldName] = value
  }
  // Sent always, even empty: the copy is a person's new deal, so a required field has to be filled,
  // as in the form — the refusal names the field that the old deal left empty.
  if (context.writable("customFields")) input.customFields = own
  return input
}

/** Lines go over only together with the amount they add up to. */
export function copiesLines(input: CreateDealCommandInput): boolean {
  return input.valueAmount !== undefined
}
