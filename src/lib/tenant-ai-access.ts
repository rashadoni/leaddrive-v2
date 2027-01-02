/**
 * What the AI does at a tenant, as the superadmin's page shows and changes it.
 *
 * A scenario is kept as two flags in `Organization.features`: `<key>` (acts by itself) and
 * `<key>_shadow` (prepares, a person decides). The old editor showed them as two buttons, so both
 * could be lit at once and nobody could say which one counted. The jobs read the first flag first
 * (`api/cron/ai-auto-actions`), so there are three states here, and a change leaves one flag at most.
 */
import { featureFlagsToArray, hasModule, moduleRecordFromOrgFields, type ModuleId } from "./modules"
import type { AiAutomationFlag } from "./ai-feature-flags"
import { AI_OWN_KEYS_FEATURE } from "./ai/own-keys-feature"
import { MCP_FEATURE } from "./mcp/feature"
import type { TenantModuleFields } from "./tenant-module-access"

export type TenantAiMode = "off" | "suggest" | "auto"

export interface TenantAiScenario {
  /** Its name and description are `admin.aiCard.items.<id>`. */
  id: string
  auto: AiAutomationFlag | typeof MCP_FEATURE | typeof AI_OWN_KEYS_FEATURE
  /** Absent: the AI only tells people something, there is nothing to hand over to it. */
  suggest?: AiAutomationFlag
  /** The module whose records it works on. */
  module?: ModuleId
  /** A section of the list other than its module's; named in `admin.aiCard.groups`. */
  group?: "clients" | "digest"
  /** Acting by itself, it sends the customer something nobody at the company has read. */
  reachesCustomer?: true
}

export interface TenantAiChange { id: string; mode: TenantAiMode }

export interface TenantAiGroup {
  /** The module's id, or the section's own when `named`. */
  id: string
  named: boolean
  scenarios: TenantAiScenario[]
}

export const TENANT_AI_SCENARIOS: readonly TenantAiScenario[] = [
  { id: "hotLead", auto: "ai_auto_hot_lead", suggest: "ai_auto_hot_lead_shadow", module: "sales" },
  { id: "stageAdvance", auto: "ai_auto_stage_advance", suggest: "ai_auto_stage_advance_shadow", module: "sales" },
  { id: "followup", auto: "ai_auto_followup", suggest: "ai_auto_followup_shadow", module: "sales" },
  { id: "meetingRecap", auto: "ai_auto_meeting_recap", suggest: "ai_auto_meeting_recap_shadow", reachesCustomer: true, group: "clients" },
  { id: "renewal", auto: "ai_auto_renewal", suggest: "ai_auto_renewal_shadow", module: "contracts", reachesCustomer: true },
  { id: "duplicate", auto: "ai_auto_duplicate", suggest: "ai_auto_duplicate_shadow", module: "crm", group: "clients" },
  { id: "triage", auto: "ai_auto_triage", suggest: "ai_auto_triage_shadow", module: "support" },
  { id: "acknowledge", auto: "ai_auto_acknowledge", suggest: "ai_auto_acknowledge_shadow", module: "support", reachesCustomer: true },
  { id: "sentiment", auto: "ai_auto_sentiment", suggest: "ai_auto_sentiment_shadow", module: "support" },
  { id: "kbClose", auto: "ai_auto_kb_close", suggest: "ai_auto_kb_close_shadow", module: "support", reachesCustomer: true },
  { id: "payment", auto: "ai_auto_payment_reminder", suggest: "ai_auto_payment_reminder_shadow", module: "finance", reachesCustomer: true },
  { id: "creditLimit", auto: "ai_auto_credit_limit", suggest: "ai_auto_credit_limit_shadow", module: "finance" },
  { id: "socialReply", auto: "ai_auto_social_reply", suggest: "ai_auto_social_reply_shadow", module: "social" },
  { id: "socialViral", auto: "ai_auto_social_viral", suggest: "ai_auto_social_viral_shadow", module: "social" },
  { id: "briefing", auto: "ai_daily_briefing", group: "digest" },
  { id: "anomaly", auto: "ai_anomaly_detection", group: "digest" },
  { id: "leadScoring", auto: "ai_lead_scoring", module: "sales" },
  // «MCP Connect» (src/lib/mcp): not something the AI does by itself, but the client's own Claude or ChatGPT let in.
  // Here because its page is under Settings, which the module card has no row for.
  { id: "mcpConnect", auto: MCP_FEATURE },
  // «Ключи ИИ»: whether the client may enter keys of its own at all is LeadDrive's to decide (owner, 2027-01-02).
  { id: "ownKeys", auto: AI_OWN_KEYS_FEATURE },
]

/** On or off, shown beside the assistant and not among the reports. */
export const TENANT_AI_CONNECT = "mcpConnect"
export const TENANT_AI_OWN_KEYS = "ownKeys"
/** Pages LeadDrive opens to a client, not work the AI does: their rows stand beside the assistant. */
export const TENANT_AI_PAGES: readonly string[] = [TENANT_AI_CONNECT, TENANT_AI_OWN_KEYS]

/** The scenarios by section, in the order they first appear above. */
export const TENANT_AI_GROUPS: readonly TenantAiGroup[] = (() => {
  const groups = new Map<string, TenantAiGroup>()
  for (const scenario of TENANT_AI_SCENARIOS) {
    if (TENANT_AI_PAGES.includes(scenario.id)) continue
    const id = scenario.group ?? scenario.module ?? "digest"
    const group = groups.get(id) ?? { id, named: Boolean(scenario.group) || !scenario.module, scenarios: [] }
    group.scenarios.push(scenario)
    groups.set(id, group)
  }
  return [...groups.values()]
})()

/** The Da Vinci assistant itself: the `ai` module, which no menu group switches. */
export const TENANT_AI_ASSISTANT = "assistant"

export interface TenantAiState {
  assistant: boolean
  modes: Record<string, TenantAiMode>
}

export function readTenantAi(fields: TenantModuleFields): TenantAiState {
  const flags = new Set(featureFlagsToArray(fields.features))
  return {
    assistant: hasModule({
      plan: fields.plan || "starter",
      addons: featureFlagsToArray(fields.addons),
      modules: moduleRecordFromOrgFields(fields),
    }, "ai"),
    modes: Object.fromEntries(TENANT_AI_SCENARIOS.map((scenario) => [
      scenario.id,
      flags.has(scenario.auto) ? "auto" : scenario.suggest && flags.has(scenario.suggest) ? "suggest" : "off",
    ])),
  }
}

function storedModules(value: unknown): Record<string, boolean> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, boolean>) } : {}
}

/** Null when there is no such scenario, or it has no such mode. */
export function changeTenantAi(
  fields: TenantModuleFields,
  id: string,
  mode: TenantAiMode,
): { features: string[]; modules: Record<string, boolean> } | null {
  const modules = storedModules(fields.modules)
  if (id === TENANT_AI_ASSISTANT) {
    if (mode === "suggest") return null
    const on = mode === "auto"
    const features = featureFlagsToArray(fields.features).filter((feature) => feature !== "ai")
    // Both columns, and an explicit `false`: the «ai» package would hand the assistant back.
    return { features: on ? [...features, "ai"] : features, modules: { ...modules, ai: on } }
  }

  const scenario = TENANT_AI_SCENARIOS.find((item) => item.id === id)
  if (!scenario || (mode === "suggest" && !scenario.suggest)) return null
  const own = [scenario.auto, ...(scenario.suggest ? [scenario.suggest] : [])] as string[]
  const features = featureFlagsToArray(fields.features).filter((feature) => !own.includes(feature))
  if (mode === "auto") features.push(scenario.auto)
  if (mode === "suggest") features.push(scenario.suggest!)
  // A capability approval once copied every flag into the map; a copy there would outlive the choice.
  for (const flag of own) delete modules[flag]
  return { features, modules }
}

/** Several choices as one save: all of them, or null and none. */
export function changeTenantAiTogether(fields: TenantModuleFields, changes: readonly TenantAiChange[]): ReturnType<typeof changeTenantAi> {
  let result: ReturnType<typeof changeTenantAi> = null
  for (const { id, mode } of changes) {
    result = changeTenantAi({ ...fields, ...result }, id, mode)
    if (!result) return null
  }
  return result
}
