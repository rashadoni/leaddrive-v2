/** What a client's administrator asked us to switch on and nobody has answered yet. */
import { isCrmCapabilityAvailable } from "./crm-product-availability"
import {
  TENANT_CAPABILITY_CATALOG,
  capabilitySettingsFromTenantSettings,
  isTenantCapabilityEnabled,
  mergeCapabilitySettingsIntoTenantSettings,
} from "./tenant-capabilities"

export interface TenantRequestFields {
  plan?: string | null
  addons?: unknown
  features?: unknown
  modules?: unknown
  settings?: unknown
}

export function openTenantRequests(fields: TenantRequestFields): string[] {
  const requested = capabilitySettingsFromTenantSettings(fields.settings).requested ?? {}
  return TENANT_CAPABILITY_CATALOG
    .filter(({ id }) => requested[id] === true && isCrmCapabilityAvailable(id) && !isTenantCapabilityEnabled(id, fields))
    .map(({ id }) => id)
}

/** The module asked for was switched on by hand: that is the answer. Null when nothing was asked. */
export function settingsWithAnsweredRequests(settings: unknown, ids: readonly string[]): Record<string, unknown> | null {
  const requested = capabilitySettingsFromTenantSettings(settings).requested ?? {}
  const answered = TENANT_CAPABILITY_CATALOG.filter((definition) => requested[definition.id] === true &&
    [definition.moduleId, definition.featureKey].some((key) => key !== undefined && ids.includes(key)))
  if (answered.length === 0) return null
  return mergeCapabilitySettingsIntoTenantSettings(settings, {
    requested: Object.fromEntries(answered.map((definition) => [definition.id, false])),
  })
}
