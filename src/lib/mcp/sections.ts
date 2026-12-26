import { NextRequest } from "next/server"
import { readAsPerson } from "@/lib/acting-person"
import { openableRecord } from "@/lib/ai/record-history"
import { isWithdrawnCrmPath } from "@/lib/crm-product-availability"
import { hasModule, MODULE_REGISTRY, type ModuleId } from "@/lib/modules"
import { canRead, CATALOG_HOME_MODULES, isCatalogApiPath, PERMISSION_MODULE_TO_MODULE_ID, resolveModuleFromPath } from "@/lib/permissions"
import { isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"
import { hideableIdForUngatedApiPath } from "@/lib/user-module-access"
import { mcpBaseUrl } from "./config"
import type { McpPerson } from "./person"
import { MODULE_SECTIONS, type SectionGet, type SectionModule } from "./section-list"

type Answer = { success: boolean; data?: unknown; error?: string }
type Entry = (typeof MODULE_SECTIONS)[SectionModule][number]

export const SECTIONS_TOOL = {
  name: "crm_sections",
  title: "What can be read, by module",
  description: "Every module of the CRM open to this person and the sections in it: stock, accounting, cash desk, routes and visits, staff, loyalty, conversations, contracts, production and the rest. Call it first when no other tool covers the question, then read_crm_section. With `module`, that module's sections with their filters.",
  input_schema: {
    type: "object" as const, additionalProperties: false,
    properties: { module: { type: "string", enum: Object.keys(MODULE_SECTIONS), description: "One module, for its sections in detail" } },
  },
}

export const READ_SECTION_TOOL = {
  name: "read_crm_section",
  title: "Read a section of the CRM",
  description: "Reads one section named by crm_sections, as the CRM's own screen shows it to this person. Sections marked needsId are about one record: take its id from the list of the same section. A list may come in pages: read its total and the next page before saying there is no more.",
  input_schema: {
    type: "object" as const, additionalProperties: false, required: ["section"],
    properties: {
      section: { type: "string", description: "The section's name from crm_sections, e.g. warehouse/stock" },
      id: { type: "string", description: "The record's id, for a section marked needsId" },
      filters: { type: "object", description: "Filters of the section by name, as crm_sections lists them", additionalProperties: { type: ["string", "number", "boolean"] } },
    },
  },
}

const PLACE = /\[(\w+)\]/
/** The places of an address, in order: a document of the warehouse is named by two, its kind and its id. */
const placesOf = (path: string) => [...path.matchAll(/\[(\w+)\]/g)].map((one) => one[1])
const ID = /^[\w.:-]{1,191}$/
/** A page's own keys and links that let somebody in: never of use to an assistant. */
const SECRET = /(secret|password|passwordhash|token|apikey|api_key|credentials?)$/i
/** Cards of the records that have an owner or a type's own rule: opened here only if the person's lists would show them. */
const RECORD_OF: Record<string, Parameters<typeof openableRecord>[0]> = {
  deals: "deal", leads: "lead", tasks: "task", tickets: "ticket", contacts: "contact", companies: "company", quotes: "quote", invoices: "invoice",
}
const MODULES = Object.keys(MODULE_SECTIONS) as SectionModule[]
const byPath = new Map(MODULES.flatMap((module) => MODULE_SECTIONS[module].map((entry) => [entry[0], { module, entry }] as const)))

const urlOf = (entry: Entry, id = "") => `/api/${entry[3]?.outsideV1 ? "" : "v1/"}${placesOf(entry[0]).reduce((path, _name, index) => path.replace(PLACE, encodeURIComponent(id.split("/")[index] ?? "x")), entry[0])}`

/** The company has the module, it is not hidden from this person, and the company has not closed it to assistants. */
export function moduleOpen(person: McpPerson, module: SectionModule): boolean {
  if (person.closedModules.includes(module)) return false
  if (module === "personnel") return isTenantCapabilityEnabled(module, person.org)
  if (module === "mtm") return isTenantCapabilityEnabled("route-field", person.org) || hasModule(person.org, "mtm")
  return hasModule(person.org, module)
}

/**
 * What the site's entrance (src/proxy.ts) refuses by the address alone, before a route is reached. A read from here does
 * not pass the entrance, and `withRls` routes leave the module to it, so the same questions are asked here.
 */
export function addressOpen(person: McpPerson, url: string): boolean {
  if (isWithdrawnCrmPath(url)) return false
  const hidden = hideableIdForUngatedApiPath(url)
  if (hidden && person.session.hiddenModules.includes(hidden)) return false
  // Field and staff sections are one address space with several entitlements: moduleOpen has asked for theirs.
  if (url.startsWith("/api/v1/mtm/")) return true
  if (isCatalogApiPath(url)) return CATALOG_HOME_MODULES.some((id) => hasModule(person.org, id))
  const scope = resolveModuleFromPath(url)
  const id = scope ? PERMISSION_MODULE_TO_MODULE_ID[scope] ?? scope : undefined
  return !id || !(id in MODULE_REGISTRY) || hasModule(person.org, id as ModuleId)
}

const closedTo = (person: McpPerson, module: SectionModule, entry: Entry, id = "x") =>
  !moduleOpen(person, module) || !addressOpen(person, urlOf(entry, id)) || (!!entry[3]?.scope && !canRead(person.role, entry[3].scope))

/** Only for the list: the route itself answers for its role. «Склад» and «Бухгалтерия» go by a person's profile, not by the role. */
function offered(person: McpPerson, module: SectionModule, entry: Entry): boolean {
  if (closedTo(person, module, entry)) return false
  const url = urlOf(entry, "x")
  const scope = resolveModuleFromPath(url)
  return !scope || module === "warehouse" || module === "accounting" || isCatalogApiPath(url) || canRead(person.role, scope)
}

export function listSections(person: McpPerson, wanted: unknown): Answer {
  const open = MODULES.map((module) => ({ module, entries: MODULE_SECTIONS[module].filter((entry) => offered(person, module, entry)) }))
    .filter(({ entries }) => entries.length > 0)
  if (wanted === undefined) {
    return { success: true, data: { modules: open.map(({ module, entries }) => ({ module, sections: entries.map(([path]) => path) })) } }
  }
  const one = open.find(({ module }) => module === wanted)
  if (!one) return { success: false, error: "This module is not open to this person. Call crm_sections without `module` for those that are." }
  return {
    success: true,
    data: {
      module: one.module,
      sections: one.entries.map(([section, about, , more]) => ({
        section, about, ...(PLACE.test(section) ? { needsId: true } : {}), ...(more?.filters ? { filters: more.filters.split(" ") } : {}),
      })),
    },
  }
}

export async function readSection(person: McpPerson, args: Record<string, unknown>): Promise<Answer> {
  const found = typeof args.section === "string" ? byPath.get(args.section) : undefined
  if (!found) return { success: false, error: "There is no such section. crm_sections names them." }
  const { module, entry } = found
  if (closedTo(person, module, entry)) return { success: false, error: "This section of the CRM is not open to this person." }

  const places = placesOf(entry[0])
  const place = places.length > 0
  const id = typeof args.id === "string" ? args.id : typeof args.id === "number" ? String(args.id) : undefined
  const parts = id?.split("/") ?? []
  if (place && (parts.length !== places.length || parts.some((part) => !ID.test(part) || /^\.+$/.test(part)))) {
    return { success: false, error: places.length > 1 ? `This section is about one record: give its id as ${places.join("/")}.` : "This section is about one record: give its id." }
  }
  if (!place && id !== undefined) return { success: false, error: "This section is a list and takes no id." }

  const record = place ? RECORD_OF[entry[0].split("/")[0]] : undefined
  if (record) {
    const seen = await openableRecord(record, id!, { orgId: person.orgId, userId: person.userId, role: person.role, timezone: "UTC", now: new Date(), locale: "en" })
    if (!seen || seen === "denied") return { success: false, error: "Nothing is found under this id, or it is not open to this person." }
  }

  const known = entry[3]?.filters?.split(" ") ?? []
  const asked = args.filters && typeof args.filters === "object" && !Array.isArray(args.filters) ? Object.entries(args.filters) : []
  const url = new URL(urlOf(entry, id), mcpBaseUrl())
  for (const [name, value] of asked) {
    if (!known.includes(name)) return { success: false, error: known.length ? `No filter «${name.slice(0, 40)}» here. There are: ${known.join(", ")}.` : "This section has no filters." }
    if (!["string", "number", "boolean"].includes(typeof value) || String(value).length > 500) return { success: false, error: `The filter ${name} must be one short value.` }
    url.searchParams.set(name, String(value))
  }

  const request = new NextRequest(url)
  const get = (await entry[2]()).GET as SectionGet
  const answer = await readAsPerson(person.session, request, async () => get(request, { params: Promise.resolve(Object.fromEntries(places.map((name, index) => [name, parts[index]]))) }))
  if (!answer.headers.get("content-type")?.includes("application/json")) return { success: false, error: "This section cannot be read from here. Open it in the CRM." }
  const body: unknown = await answer.json()
  return answer.ok ? { success: true, data: withoutSecrets(body) } : { success: false, error: refusal(answer.status, body) }
}

function refusal(status: number, body: unknown): string {
  if (status === 401 || status === 403) return "This section of the CRM is not open to this person."
  if (status === 404) return "Nothing is found under this id, or the section is not turned on for the company."
  if (status >= 500) return "The CRM could not answer. Try again in a minute."
  const { code, error } = (body && typeof body === "object" ? body : {}) as { code?: unknown; error?: unknown }
  const why = [error, code].find((one): one is string => typeof one === "string")
  return `The CRM did not accept these filters${why ? ` (${why.slice(0, 160)})` : ""}. See crm_sections for this module.`
}

function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => !(SECRET.test(key) && typeof item === "string")).map(([key, item]) => [key, withoutSecrets(item)]))
}
