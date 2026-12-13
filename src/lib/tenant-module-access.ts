/**
 * Which modules a tenant has, as the superadmin's card reads and writes it.
 *
 * The answer lives in two columns: `Organization.features` (a list) and
 * `Organization.modules` (a map whose explicit `false` beats the list). The old
 * editor showed the list and the client got the merge, so on 2026-11-27 Zeytun
 * had Support, Analytics and Social Monitoring «on» in the admin and absent from
 * its menu, and nothing on the screen said so. Here there is one reading — the
 * same `hasModule` the client's menu and API go through — and one write that
 * puts the decision into both columns.
 */
import {
  TENANT_MODULE_CONTROLS,
  TENANT_PAGE_FEATURES,
  setTenantModuleSelection,
  type TenantModuleSelection,
} from "./admin-sidebar-catalog"
import {
  featureFlagsToArray,
  GROUP_MODULE_IDS,
  hasModule,
  MODULE_REGISTRY,
  moduleRecordFromOrgFields,
  type ModuleId,
} from "./modules"
import { FIELD_TENANT_CAPABILITY_IDS } from "./tenant-capabilities"
import {
  getTenantEditorCapabilities,
  reconcileTenantEditorEntitlements,
  type TenantEditorCapabilityChanges,
} from "./tenant-editor-entitlements"

export interface TenantModuleFields {
  plan?: string | null
  addons?: unknown
  features?: unknown
  modules?: unknown
}

/** What the module card switches: group modules and the pages with a switch of their own. */
const SWITCHED_FEATURES: ReadonlySet<string> = new Set<string>([...GROUP_MODULE_IDS, ...TENANT_PAGE_FEATURES])

/** Never a plain flag: these belong to the module card or to the capability API. */
const NOT_A_FLAG: ReadonlySet<string> = new Set<string>([...SWITCHED_FEATURES, ...FIELD_TENANT_CAPABILITY_IDS])

/** The modules and pages the client really gets today. */
export function readTenantModules(fields: TenantModuleFields): TenantModuleSelection {
  const modules = moduleRecordFromOrgFields(fields)
  const org = { plan: fields.plan || "starter", addons: featureFlagsToArray(fields.addons), modules }
  return {
    features: [
      ...featureFlagsToArray(fields.features).filter((feature) => !SWITCHED_FEATURES.has(feature)),
      ...GROUP_MODULE_IDS.filter((id) => hasModule(org, id)),
      ...TENANT_PAGE_FEATURES.filter((feature) => modules[feature] === true),
    ],
    capabilities: getTenantEditorCapabilities(fields),
  }
}

/** Modules that are on and cannot work without `id` — it stays on while they are. */
export function modulesRequiring(selection: TenantModuleSelection, id: string): ModuleId[] {
  return GROUP_MODULE_IDS.filter((moduleId) =>
    selection.features.includes(moduleId) && MODULE_REGISTRY[moduleId].requires.includes(id as ModuleId))
}

export type TenantModuleChange =
  | { ok: true; features: string[]; modules: Record<string, boolean> }
  | { ok: false; code: "UNKNOWN_MODULE"; id: string }
  | { ok: false; code: "MODULE_REQUIRED"; id: string; requiredBy: ModuleId[] }

/** Switch modules (by their control id) or flagged pages, from the tenant's present state. */
export function changeTenantModules(
  fields: TenantModuleFields,
  ids: readonly string[],
  enabled: boolean,
): TenantModuleChange {
  const current = readTenantModules(fields)
  const controls = TENANT_MODULE_CONTROLS.filter((control) => ids.includes(control.id))
  const pages = TENANT_PAGE_FEATURES.filter((feature) => ids.includes(feature))
  const unknown = ids.find((id) => !controls.some((control) => control.id === id) && !pages.includes(id))
  if (unknown !== undefined) return { ok: false, code: "UNKNOWN_MODULE", id: unknown }

  if (!enabled) {
    for (const control of controls) {
      const requiredBy = modulesRequiring(current, control.id).filter((id) => !ids.includes(id))
      if (requiredBy.length > 0) return { ok: false, code: "MODULE_REQUIRED", id: control.id, requiredBy }
    }
  }

  const next = setTenantModuleSelection(current, controls, enabled)
  const features = enabled
    ? [...new Set([...next.features, ...pages])]
    : next.features.filter((feature) => !pages.includes(feature))
  const changes: TenantEditorCapabilityChanges = {}
  for (const control of controls) if (control.kind === "capability") changes[control.id] = enabled

  const patch = reconcileTenantEditorEntitlements(features, fields, changes)
  // A capability approval copies every flag into the map, and a stale `true` there
  // would keep a page on after its switch went off.
  for (const feature of TENANT_PAGE_FEATURES) patch.modules[feature] = patch.features.includes(feature)
  return { ok: true, features: patch.features, modules: patch.modules }
}

/** `{ flag: on }` from the tenant editor: everything in `features` that is not a module. */
export function isTenantFlagChanges(value: unknown): value is Record<string, boolean> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([flag, on]) => flag.length > 0 && !NOT_A_FLAG.has(flag) && typeof on === "boolean")
}

/**
 * Only the flags somebody changed. The editor used to send the whole list back, so a
 * tab opened in the morning undid a module switched on at noon.
 */
export function applyTenantFlagChanges(
  fields: TenantModuleFields,
  changes: Record<string, boolean>,
): { features: string[]; modules?: Record<string, boolean> } {
  const features = featureFlagsToArray(fields.features).filter((feature) => changes[feature] === undefined)
  for (const [flag, on] of Object.entries(changes)) if (on) features.push(flag)
  const stored = fields.modules
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return { features }
  return {
    features,
    modules: Object.fromEntries(Object.entries(stored as Record<string, boolean>).filter(([key]) => changes[key] === undefined)),
  }
}
