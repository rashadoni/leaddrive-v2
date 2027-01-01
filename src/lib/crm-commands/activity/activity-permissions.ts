import { checkPermission, type Module, type Role } from "@/lib/permissions"

/**
 * Какие права нужны, чтобы писать в ленту карточки: право писать в саму
 * карточку. До 2026-11-09 маршрут не спрашивал прав вовсе — заметку или
 * звонок в контакт, сделку или лид мог записать и наблюдатель; голос с этапа 3
 * проверял, экран — нет. Запись без карточки — как раньше.
 */
const RECORD_MODULES: Readonly<Record<string, Module>> = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
  lead: "leads",
  ticket: "tickets",
}

export function activityWriteModules(body: unknown): Module[] {
  const input = body && typeof body === "object" ? body as Record<string, unknown> : {}
  const modules = new Set<Module>()
  if (typeof input.contactId === "string" && input.contactId) modules.add("contacts")
  if (typeof input.companyId === "string" && input.companyId) modules.add("companies")
  if (typeof input.relatedType === "string" && RECORD_MODULES[input.relatedType]) modules.add(RECORD_MODULES[input.relatedType])
  return [...modules]
}

/** The card modules whose write permission lets someone author CRM activity. */
const ACTIVITY_CARD_MODULES: readonly Module[] = ["contacts", "companies", "deals", "leads", "tickets"]

/**
 * What blocks this role from writing this activity, or `null` if allowed.
 * - An activity attached to a card needs write on that card's module (as before).
 * - An activity with NO card ("floating", shown in the org-wide feed) previously
 *   passed with no check at all, so a read-only viewer could post to the feed
 *   (pentest L-1). It now requires the ability to write at least one CRM card,
 *   which a viewer (read-only everywhere) does not have.
 * Returns the offending module, or "activity" for the floating case.
 */
export function activityWriteDenial(role: Role, body: unknown): Module | "activity" | null {
  for (const module of activityWriteModules(body)) {
    if (!checkPermission(role, module, "write")) return module
  }
  if (activityWriteModules(body).length === 0) {
    if (!ACTIVITY_CARD_MODULES.some((module) => checkPermission(role, module, "write"))) return "activity"
  }
  return null
}
