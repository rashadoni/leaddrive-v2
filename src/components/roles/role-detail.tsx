"use client"

/** One role: what it is in a sentence, a level in every section, whose records it sees, what is hidden — and the menu it makes. */
import Link from "next/link"
import { Lock, Pencil, Trash2, UserPlus } from "lucide-react"
import { useTranslations } from "next-intl"
import { ModuleTile } from "@/components/module-tile"
import { Button } from "@/components/ui/button"
import type { AccessLevel, RecordReach } from "@/lib/role-access"
import type { RoleConfig } from "@/lib/org-roles"
import { HIDDEN_FACTS } from "@/lib/role-hidden-facts"
import { rolePicture } from "@/lib/role-names"
import { baseRoleOf } from "@/lib/role-ids"
import { cn } from "@/lib/utils"
import { hides, LEVELS, levelOf, reachOf, savedLevel, setHidden, setLevels, setReach, topLevel, whyLocked, type Board, type Draft, type Group, type Person } from "./model"

/** Nothing, looks, changes, everything: the same four colours on the switch, in the table and in its key. */
export const LEVEL_LOOK: Record<AccessLevel, string> = {
  none: "bg-stone-200 text-stone-700 dark:bg-stone-700 dark:text-stone-200",
  view: "bg-amber-100 text-amber-950 dark:bg-amber-900/60 dark:text-amber-100",
  edit: "bg-orange-200 text-orange-950 dark:bg-orange-800/70 dark:text-orange-50",
  full: "bg-green-200 text-green-950 dark:bg-green-800/70 dark:text-green-50",
}
const BOX = "rounded-2xl border bg-card"
const CHIP = "min-h-11 rounded-full border px-4 py-2 text-[15px] transition-colors hover:border-orange-400"

export function RoleDetail({ board, draft, role, name, groups, scopeName, change, onGive, onRename, onDelete }: {
  board: Board
  draft: Draft
  role: RoleConfig
  name: string
  groups: readonly Group[]
  scopeName: (group: Group, scope: string) => string
  change: (next: Draft) => void
  onGive: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const t = useTranslations("rolesBoard")
  const locked = role.id === "admin"
  const people = board.people.filter((person) => person.role === role.id)
  const say = (level: AccessLevel) => groups.flatMap((group) => group.scopes
    .filter((scope) => levelOf(board, draft, role.id, scope) === level && [null, "profile"].includes(whyLocked(role.id, scope, group.id)))
    .map((scope) => scopeName(group, scope)))
  const parts = (["full", "edit", "view"] as const).flatMap((level) => {
    const names = say(level)
    if (names.length === 0) return []
    return [t(`says.${level}`, { names: names.length > 6 ? `${names.slice(0, 6).join(", ")} ${t("says.more", { count: names.length - 6 })}` : names.join(", ") })]
  })
  const sentence = locked ? t("says.admin") : parts.length > 0 ? parts.join(" ") : t("says.nothing")

  return (
    <div className="space-y-4" data-testid="role-detail" data-role={role.id}>
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#2b1f18] p-5 text-white">
        <div className="flex min-w-0 flex-1 basis-80 items-start gap-4">
          <ModuleTile moduleId={rolePicture(role)} size={52} />
          <div className="min-w-0">
            <h2 className="text-xl font-semibold">{name}</h2>
            <p className="mt-1 max-w-3xl text-[15px] text-stone-200" data-testid="role-sentence">{sentence}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Faces people={people} />
          <Button data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px]" onClick={onGive} data-testid="role-give"><UserPlus aria-hidden />{t("give")}</Button>
        </div>
      </section>

      {!role.isSystem && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-11 !rounded-xl" onClick={onRename} data-testid="role-rename"><Pencil aria-hidden />{t("rename")}</Button>
          <Button variant="outline" className="h-11 !rounded-xl" onClick={onDelete} data-testid="role-delete"><Trash2 aria-hidden />{t("delete")}</Button>
        </div>
      )}

      <div className="@container">
        <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-w-0 space-y-3">
            {groups.map((group) => {
              const open = group.scopes.filter((scope) => whyLocked(role.id, scope, group.id) === null)
              return (
                <section key={group.id} className={cn(BOX, "px-4 py-1")} data-group={group.id}>
                  <header className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <h3 className="flex items-center gap-3 text-base font-semibold"><ModuleTile moduleId={group.picture} size={34} />{group.label}</h3>
                    {open.length > 1 && (
                      <span className="flex flex-wrap gap-2">
                        {(["none", "view", "full"] as const).map((level) => (
                          <button key={level} type="button" className="min-h-9 rounded-lg border px-3 text-sm hover:border-orange-400" data-all={level}
                            onClick={() => change(setLevels(board, draft, role.id, open, level))}>{t(`all.${level}`)}</button>
                        ))}
                      </span>
                    )}
                  </header>
                  {group.scopes.map((scope) => {
                    const why = whyLocked(role.id, scope, group.id)
                    const level = levelOf(board, draft, role.id, scope)
                    const label = scopeName(group, scope)
                    return (
                      <div key={scope} className="grid items-center gap-2 border-t py-2.5 @[620px]:grid-cols-[minmax(0,1fr)_auto] @[620px]:gap-4" data-scope={scope}>
                        <div className="min-w-0">
                          <p className="text-[15px] font-medium">{label}{level !== savedLevel(board, role.id, scope) && <span className="ml-2 text-xs font-semibold text-orange-700 dark:text-orange-400">{t("changed")}</span>}</p>
                          <p className="text-sm text-muted-foreground">{t.has(`scope.${scope}`) ? t(`scope.${scope}` as never) : null}</p>
                        </div>
                        {why ? (
                          <p className="flex max-w-sm items-center gap-2 text-sm text-muted-foreground"><Lock className="size-4 shrink-0" aria-hidden />{t(`locked.${why}`, { level: t(`level.${level}`) })}</p>
                        ) : (
                          <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1 @[620px]:w-[372px]" role="group" aria-label={label}>
                            {LEVELS.map((one) => (
                              <button key={one} type="button" aria-pressed={level === one} data-level={one}
                                className={cn("min-h-10 rounded-lg px-1 text-sm font-semibold", level === one ? LEVEL_LOOK[one] : "text-muted-foreground hover:bg-background")}
                                onClick={() => change(setLevels(board, draft, role.id, [scope], one))}>{t(`level.${one}`)}</button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </section>
              )
            })}

            {!locked && (
              <section className={cn(BOX, "space-y-3 p-4")} data-testid="role-reach">
                <div><h3 className="text-base font-semibold">{t("reach.title")}</h3><p className="text-sm text-muted-foreground">{t("reach.about")}</p></div>
                {role.id === "manager"
                  ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Lock className="size-4" aria-hidden />{t("reach.manager")}</p>
                  : <div className="flex flex-wrap gap-2">
                      {(["own", "team", "all"] as RecordReach[]).map((reach) => {
                        const on = reachOf(board, draft, role.id) === reach
                        return <button key={reach} type="button" aria-pressed={on} data-reach={reach} className={cn(CHIP, on && "border-orange-400 bg-orange-100 font-semibold text-orange-950 dark:bg-orange-900/50 dark:text-orange-50")}
                          onClick={() => change(setReach(board, draft, role.id, reach))}>{t(`reach.${reach}`)}</button>
                      })}
                    </div>}
                {reachOf(board, draft, role.id) === "team" && <p className="text-sm text-muted-foreground">{t("reach.teamHow")}</p>}
                {board.sharingRules > 0 && role.id !== "manager" && <p className="text-sm text-muted-foreground">{t("reach.rules", { count: board.sharingRules })}</p>}
              </section>
            )}

            {!locked && (
              <section className={cn(BOX, "space-y-3 p-4")} data-testid="role-hidden">
                <div><h3 className="text-base font-semibold">{t("hide.title")}</h3><p className="text-sm text-muted-foreground">{t("hide.about")}</p></div>
                <div className="flex flex-wrap gap-2">
                  {HIDDEN_FACTS.map((fact) => {
                    const on = hides(board, draft, role.id, fact)
                    return <button key={fact} type="button" aria-pressed={on} data-hide={fact} className={cn(CHIP, on && "border-red-300 bg-red-100 font-semibold text-red-900 dark:bg-red-950 dark:text-red-100")}
                      onClick={() => change(setHidden(board, draft, role.id, fact, !on))}>{on ? t("hide.on", { what: t(`hide.${fact}`) }) : t(`hide.${fact}`)}</button>
                  })}
                </div>
                <Link href="/settings/field-permissions" className="inline-block text-sm underline underline-offset-4">{t("hide.more")}</Link>
              </section>
            )}
          </div>

          <aside className={cn(BOX, "p-4 @[900px]:sticky @[900px]:top-4")} data-testid="role-menu">
            <h3 className="font-semibold">{t("menu.title")}</h3>
            <p className="text-sm text-muted-foreground">{t("menu.about")}</p>
            <ul className="mt-3 space-y-1">
              {groups.filter((group) => group.id !== "settings" && (group.id !== "personnel" || locked || baseRoleOf(role.id) === "hr")).map((group) => {
                const top = menuLevel(board, draft, role.id, group)
                return (
                  <li key={group.id} data-menu={group.id} data-open={top !== "none"} className={cn("flex items-center gap-2.5 rounded-lg px-1.5 py-1 text-[15px]", top === "none" && "text-muted-foreground opacity-55")}>
                    <ModuleTile moduleId={group.picture} size={26} /><span className={cn("min-w-0 flex-1", top === "none" && "line-through")}>{group.label}</span>
                    {top !== "none" && <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", LEVEL_LOOK[top])}>{t(`level.${top}`)}</span>}
                  </li>
                )
              })}
            </ul>
            <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{t("menu.person")} <Link href="/settings/users" className="underline underline-offset-4">{t("menu.users")}</Link></p>
          </aside>
        </div>
      </div>
    </div>
  )
}

/** Personnel is checked by the rights of the routes; to anybody but HR it opens by the person, so the list leaves it out. */
function menuLevel(board: Board, draft: Draft, role: string, group: Group): AccessLevel {
  if (role === "admin") return "full"
  if (group.id === "personnel") return "full"
  if (group.id === "mtm" && baseRoleOf(role) === "hr") return "none"
  return topLevel(board, draft, role, group)
}

function Faces({ people }: { people: readonly Person[] }) {
  const t = useTranslations("rolesBoard")
  const shown = people.slice(0, 5)
  return (
    <span className="flex items-center gap-2">
      <span className="flex pl-2">
        {shown.map((person) => (
          <span key={person.id} title={person.name || person.email} className="-ml-2 grid size-9 place-items-center rounded-full border-2 border-[#2b1f18] bg-orange-200 text-sm font-semibold text-orange-950">
            {(person.name || person.email).trim().slice(0, 1).toLocaleUpperCase("az")}
          </span>
        ))}
      </span>
      <span className="text-sm text-stone-200">{t("people", { count: people.length })}</span>
    </span>
  )
}
