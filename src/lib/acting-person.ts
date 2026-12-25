import { AsyncLocalStorage } from "node:async_hooks"

/**
 * A person whose identity was already proven by something other than the browser's cookie: MCP Connect's access token,
 * checked against the database on this very request (lib/mcp/person.ts). Inside `readAsPerson` the CRM's own guards
 * (api-auth.ts) see this person where they would see the session, and ask everything else as always: role, module,
 * hidden sections, field rights, tenant.
 *
 * For READING only: `readAsPerson` refuses any request but a GET, and the guards refuse it again. Whoever calls it
 * answers for the identity: never build one from what a request says.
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

const acting = new AsyncLocalStorage<ActingPerson>()

export function readAsPerson<T>(person: ActingPerson, request: Request, work: () => Promise<T>): Promise<T> {
  if (request.method !== "GET") throw new Error("A person is acted for only while reading")
  if (!person.id || !person.organizationId) throw new Error("The acting person is not known")
  return acting.run(person, work)
}

/** The person this read is made for, or undefined for an ordinary browser request. */
export const actingPerson = (): ActingPerson | undefined => acting.getStore()
