import { AsyncLocalStorage } from "node:async_hooks"

/**
 * A person whose identity was already proven by something other than the browser's cookie: MCP Connect's access token,
 * checked against the database on this very request (lib/mcp/person.ts). Inside `readAsPerson` the CRM's own guards
 * (api-auth.ts) see this person where they would see the session, and ask everything else as always: role, module,
 * hidden sections, field rights, tenant.
 *
 * Reading: `readAsPerson` refuses any request but a GET, and the guards refuse it again. Writing: `writeAsPerson` lets
 * through the ONE request object it was given and no other, so a read can never turn into a write on the way. Whoever
 * calls either answers for the identity: never build one from what a request says.
 */
export type ActingPerson = {
  id: string
  organizationId: string
  role: string
  email: string
  name: string
  hiddenModules: string[]
  hiddenChannelConfigIds: string[]
  settingsSections: string[]
  erpProfile?: string
}

const acting = new AsyncLocalStorage<{ person: ActingPerson; write?: Request }>()

export function readAsPerson<T>(person: ActingPerson, request: Request, work: () => Promise<T>): Promise<T> {
  if (request.method !== "GET") throw new Error("A person is acted for only while reading")
  if (!person.id || !person.organizationId) throw new Error("The acting person is not known")
  return acting.run({ person }, work)
}

/** Only after this very person confirmed this very change (lib/mcp/write-tools.ts). */
export function writeAsPerson<T>(person: ActingPerson, request: Request, work: () => Promise<T>): Promise<T> {
  if (request.method !== "POST" && request.method !== "PATCH") throw new Error("Only creating and changing is done for a person")
  if (!person.id || !person.organizationId) throw new Error("The acting person is not known")
  return acting.run({ person, write: request }, work)
}

/** The person this request is made for, or undefined for an ordinary browser request. */
export const actingPerson = (): ActingPerson | undefined => acting.getStore()?.person

/** The request a confirmed change is made with, and nothing else. */
export const actingMayWrite = (request: Request): boolean => acting.getStore()?.write === request
