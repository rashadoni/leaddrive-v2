"use client"

/**
 * Which modules this person's organization has, as the session carries them (audit 2026-12-03, «договоры без
 * других модулей»): a screen of one module shows a button into another only when the other answers. The contract
 * card offered «Выставить счёт» on the role alone, and an organization with Contracts and no Finance got 403.
 *
 * The same rule the API gates by — `hasModule` over the organization's modules, masked by what an admin hid from
 * this person (lib/auth.ts applies the mask to the session). A superadmin is shown everything, as the API lets them.
 * Until the session is read, nothing is on: a button appears a moment later rather than leading into a refusal.
 */
import { useSession } from "next-auth/react"
import { hasModule, type ModuleId } from "@/lib/modules"

type SessionModules = { role?: string; plan?: string; addons?: string[]; modules?: Record<string, boolean> }

/** Pure, for a session user already read: whether the organization (and this person) has the module. */
export function sessionHasModule(user: SessionModules | null | undefined, id: ModuleId): boolean {
  if (!user) return false
  if (user.role === "superadmin") return true
  return hasModule({ plan: user.plan || "", addons: user.addons, modules: user.modules }, id)
}

export function useOrgModules(): { has: (id: ModuleId) => boolean } {
  const { data: session } = useSession()
  const user = session?.user as SessionModules | undefined
  return { has: (id) => sessionHasModule(user, id) }
}
