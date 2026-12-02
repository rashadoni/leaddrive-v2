import { userOpensModule } from "@/lib/user-module-access"

/**
 * Who «Komandalar və istifadəçilər» lists: the people the boards are open to,
 * not the whole organization (owner, 2026-12-02, on Zeytun's page of eighteen:
 * «почему тут показаны другие пользователи, которые не имеют отношение к
 * модулю доски… надо их ограничить»).
 *
 * Open to = an administrator, or a person whose user card does not hide the
 * boards (lib/user-module-access). A person already on a board team, or the
 * one who follows every task, stays listed even after the boards were hidden
 * from them: their place is a fact of this page, and the admin must be able
 * to see and undo it here. Everyone else left out is counted, so the page can
 * say they exist and where access is given.
 */
export interface BoardRosterPerson {
  id: string
  role?: string | null
  isActive?: boolean
  hiddenModules?: unknown
}

export function boardTeamsRoster<T extends BoardRosterPerson>(
  people: readonly T[],
  keep: ReadonlySet<string>,
): { people: T[]; withoutAccess: number } {
  const active = people.filter((person) => person.isActive !== false)
  const shown = active.filter((person) => keep.has(person.id) || userOpensModule(person, "boards"))
  return { people: shown, withoutAccess: active.length - shown.length }
}
