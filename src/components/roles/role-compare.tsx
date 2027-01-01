"use client"

/** All roles side by side. A press on a cell moves it to the next level; who is compared is chosen above the table. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ModuleTile } from "@/components/module-tile"
import type { RoleConfig } from "@/lib/org-roles"
import { rolePicture } from "@/lib/role-names"
import { cn } from "@/lib/utils"
import { LEVELS, levelOf, nextLevel, savedLevel, setLevels, whyLocked, type Board, type Draft, type Group } from "./model"
import { LEVEL_LOOK } from "./role-detail"

const AT_ONCE = 7

export function RoleCompare({ board, draft, current, roleName, groups, scopeName, change }: {
  board: Board
  draft: Draft
  current: string
  roleName: (role: RoleConfig) => string
  groups: readonly Group[]
  scopeName: (group: Group, scope: string) => string
  change: (next: Draft) => void
}) {
  const t = useTranslations("rolesBoard")
  const [picked, setPicked] = useState<string[]>(() => {
    // The opened role first, then those somebody works under, then the rest: an empty role says the least.
    const used = (role: RoleConfig) => (role.id === current ? 2 : board.people.some((person) => person.role === role.id) ? 1 : 0)
    return board.roles.filter((role) => role.id !== "admin").sort((a, b) => used(b) - used(a)).slice(0, AT_ONCE).map((role) => role.id)
  })
  const shown = board.roles.filter((role) => picked.includes(role.id))
  const toggle = (id: string) => setPicked((now) => now.includes(id) ? (now.length > 1 ? now.filter((one) => one !== id) : now) : [...now, id].slice(-AT_ONCE))

  return (
    <section className="space-y-4" data-testid="roles-compare">
      <div>
        <h2 className="font-semibold">{t("compare.who")}</h2>
        <p className="text-sm text-muted-foreground">{t("compare.most", { count: AT_ONCE })}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {board.roles.map((role) => (
            <button key={role.id} type="button" aria-pressed={picked.includes(role.id)} onClick={() => toggle(role.id)} data-compare={role.id}
              className={cn("min-h-10 rounded-full border px-3.5 text-sm hover:border-orange-400", picked.includes(role.id) && "border-orange-400 bg-orange-100 font-semibold text-orange-950 dark:bg-orange-900/50 dark:text-orange-50")}>{roleName(role)}</button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground md:hidden">{t("compare.phone")}</p>
      <div className="hidden md:block">
        <div className="mb-3 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          {LEVELS.map((level) => <span key={level} className="inline-flex items-center gap-2"><i className={cn("size-4 rounded", LEVEL_LOOK[level])} aria-hidden />{t(`level.${level}`)}</span>)}
          <span>{t("compare.press")}</span>
        </div>
        <table className="w-full table-fixed border-separate border-spacing-1">
          <thead>
            <tr>
              <th className="w-44 bg-background p-1 text-left text-sm font-semibold">{t("compare.section")}</th>
              {shown.map((role) => (
                <th key={role.id} className="bg-background p-1 align-bottom text-sm font-semibold [overflow-wrap:anywhere]">
                  <span className="flex flex-col items-center gap-1"><ModuleTile moduleId={rolePicture(role)} size={32} />{roleName(role)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => [
              <tr key={group.id}><th colSpan={shown.length + 1} scope="colgroup" className="pt-4 text-left text-[15px] font-semibold">{group.label}</th></tr>,
              ...group.scopes.map((scope) => (
                <tr key={`${group.id}-${scope}`} data-compare-scope={scope}>
                  <th scope="row" className="pr-2 text-left text-sm font-normal">{scopeName(group, scope)}</th>
                  {shown.map((role) => {
                    const level = levelOf(board, draft, role.id, scope)
                    const why = whyLocked(role.id, scope, group.id)
                    return (
                      <td key={role.id}>
                        <button type="button" disabled={why !== null} data-cell={`${role.id}:${scope}`}
                          title={why ? t(`locked.${why}`, { level: t(`level.${level}`) }) : undefined}
                          aria-label={`${roleName(role)}, ${scopeName(group, scope)}: ${t(`level.${level}`)}`}
                          className={cn("min-h-10 w-full rounded-lg px-1 text-[13px] font-semibold", LEVEL_LOOK[level],
                            why ? "opacity-50" : "hover:ring-2 hover:ring-orange-500",
                            level !== savedLevel(board, role.id, scope) && "ring-2 ring-orange-600")}
                          onClick={() => change(setLevels(board, draft, role.id, [scope], nextLevel(level)))}>{t(`level.${level}`)}</button>
                      </td>
                    )
                  })}
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
    </section>
  )
}
