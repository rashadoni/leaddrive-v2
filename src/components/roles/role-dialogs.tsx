"use client"

/** The windows of «Rollar»: a new role, its name and picture, and who it is given to. */
import { useState } from "react"
import { Check } from "lucide-react"
import { useTranslations } from "next-intl"
import { ModuleTile } from "@/components/module-tile"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { foldWallText } from "@/lib/module-wall"
import type { RoleConfig } from "@/lib/org-roles"
import { ROLE_ICONS, ROLE_NAME_MAX } from "@/lib/role-access"
import { rolePicture } from "@/lib/role-names"
import { cn } from "@/lib/utils"
import { levelsOfTemplate, TEMPLATES, type Icon, type Person } from "./model"

const TILE = "grid content-start gap-1 rounded-2xl border-2 p-3 text-left hover:border-orange-400"
const ON = "border-orange-600"

const codeOf = async (response: Response) => ((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? "FAILED"
/** A refusal in words; one this screen does not know is «did not work, try again». */
export function useRefusal() {
  const t = useTranslations("rolesBoard.refused")
  return (code: string) => (t.has(code) ? t(code as never) : t("FAILED"))
}

export function NewRoleDialog({ roles, roleName, onClose, onMade }: {
  roles: readonly RoleConfig[]; roleName: (role: RoleConfig) => string; onClose: () => void; onMade: (id: string) => void
}) {
  const t = useTranslations("rolesBoard")
  const refusal = useRefusal()
  const [pick, setPick] = useState<string>(TEMPLATES[0]!.id)
  const [like, setLike] = useState("sales")
  const [typed, setTyped] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const template = TEMPLATES.find((one) => one.id === pick) ?? null
  // The name follows the picture until somebody types their own.
  const name = typed ?? (template && template.id !== "blank" ? t(`template.${template.id}.name`) : "")

  const make = async () => {
    if (!name.trim()) { setProblem(t("refused.NAME_EMPTY")); return }
    setBusy(true)
    setProblem(null)
    const body = template
      ? { name, icon: template.icon, like: template.like, levels: levelsOfTemplate(template), reach: template.reach }
      : { name, icon: "star", like, levels: {}, reach: like === "manager" ? "all" : "own" }
    const response = await fetch("/api/v1/settings/roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    setBusy(false)
    if (!response?.ok) { setProblem(refusal(response ? await codeOf(response) : "FAILED")); return }
    onMade(((await response.json()) as { data: { id: string } }).data.id)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-[52rem]">
      <form onSubmit={(event) => { event.preventDefault(); void make() }}>
        <DialogHeader><DialogTitle>{t("new.title")}</DialogTitle><DialogDescription>{t("new.about")}</DialogDescription></DialogHeader>
        <DialogContent className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {TEMPLATES.map((one) => (
              <button key={one.id} type="button" aria-pressed={pick === one.id} data-template={one.id} className={cn(TILE, pick === one.id && ON)} onClick={() => setPick(one.id)}>
                <ModuleTile moduleId={rolePicture({ id: "", icon: one.icon })} size={36} />
                <b className="text-[15px]">{t(`template.${one.id}.name`)}</b><span className="text-sm text-muted-foreground">{t(`template.${one.id}.about`)}</span>
              </button>
            ))}
            <button type="button" aria-pressed={template === null} data-template="like" className={cn(TILE, template === null && ON)} onClick={() => setPick("like")}>
              <ModuleTile moduleId="crm" size={36} /><b className="text-[15px]">{t("new.like")}</b><span className="text-sm text-muted-foreground">{t("new.likeAbout")}</span>
            </button>
          </div>
          {template === null && (
            <div><Label htmlFor="role-like">{t("new.likeWhich")}</Label>
              <Select id="role-like" value={like} onChange={(event) => setLike(event.target.value)}>
                {roles.filter((role) => role.id !== "admin").map((role) => <option key={role.id} value={role.id}>{roleName(role)}</option>)}
              </Select></div>
          )}
          <div><Label htmlFor="role-name">{t("new.name")}</Label>
            <Input id="role-name" value={name} maxLength={ROLE_NAME_MAX} placeholder={t("new.example")} aria-invalid={problem !== null} onChange={(event) => { setTyped(event.target.value); setProblem(null) }} />
            {problem && <p role="alert" className="mt-1 text-sm text-destructive">{problem}</p>}</div>
        </DialogContent>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button><Button type="submit" disabled={busy} data-testid="role-make">{t("new.make")}</Button></DialogFooter>
      </form>
    </Dialog>
  )
}

export function RenameRoleDialog({ role, onClose, onDone }: { role: { name: string; icon: Icon }; onClose: () => void; onDone: (look: { name: string; icon: Icon }) => void }) {
  const t = useTranslations("rolesBoard")
  const [name, setName] = useState(role.name)
  const [icon, setIcon] = useState<Icon>(role.icon)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) onDone({ name: name.trim(), icon }) }}>
        <DialogHeader><DialogTitle>{t("rename")}</DialogTitle></DialogHeader>
        <DialogContent className="space-y-4">
          <div><Label htmlFor="role-new-name">{t("new.name")}</Label><Input id="role-new-name" value={name} maxLength={ROLE_NAME_MAX} onChange={(event) => setName(event.target.value)} />
            {!name.trim() && <p role="alert" className="mt-1 text-sm text-destructive">{t("refused.NAME_EMPTY")}</p>}</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("picture")}>
            {ROLE_ICONS.map((one) => (
              <button key={one} type="button" aria-pressed={icon === one} aria-label={t(`icon.${one}`)} className={cn("rounded-xl border-2 p-1.5 hover:border-orange-400", icon === one && ON)} onClick={() => setIcon(one)}><ModuleTile moduleId={rolePicture({ id: "", icon: one })} size={40} /></button>
            ))}
          </div>
        </DialogContent>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button><Button type="submit">{t("keep")}</Button></DialogFooter>
      </form>
    </Dialog>
  )
}

/** Everybody of the company; a press gives the role at once, by the same request as the user card. */
export function GiveRoleDialog({ role, title, people, nameOf, onClose, onGiven }: {
  role: string; title: string; people: readonly Person[]; nameOf: (role: string) => string; onClose: () => void; onGiven: (person: string) => void
}) {
  const t = useTranslations("rolesBoard")
  const refusal = useRefusal()
  const [query, setQuery] = useState("")
  const [asked, setAsked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)
  const wanted = foldWallText(query)
  const shown = people.filter((person) => person.isActive && foldWallText(`${person.name ?? ""} ${person.email}`).includes(wanted))

  const give = async (person: Person) => {
    setBusy(true)
    setProblem(null)
    const response = await fetch(`/api/v1/users/${person.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }) }).catch(() => null)
    setBusy(false)
    if (!response?.ok) { setProblem({ id: person.id, text: refusal(response ? await codeOf(response) : "FAILED") }); return }
    setAsked(null)
    onGiven(person.id)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("who.title", { role: title })}</DialogTitle><DialogDescription>{t("who.about")}</DialogDescription></DialogHeader>
      <DialogContent className="space-y-3">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("who.find")} aria-label={t("who.find")} />
        {shown.length === 0 && <p className="py-4 text-center text-muted-foreground">{t("who.nobody")}</p>}
        <ul className="divide-y">
          {shown.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-person={person.id}>
              <div className="min-w-0"><p className="font-medium">{person.name || person.email}</p><p className="text-sm text-muted-foreground">{t("who.now", { role: nameOf(person.role) })}</p></div>
              {person.role === role
                ? <span className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700 dark:text-green-400"><Check className="size-4" aria-hidden />{t("who.has")}</span>
                : asked === person.id
                  ? <span className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => setAsked(null)}>{t("cancel")}</Button><Button size="sm" disabled={busy} onClick={() => void give(person)} data-testid="who-sure">{t("who.sure")}</Button></span>
                  : <Button size="sm" variant="outline" onClick={() => { setAsked(person.id); setProblem(null) }} data-testid="who-give">{t("who.give")}</Button>}
              {asked === person.id && !problem && <p className="w-full text-sm text-muted-foreground">{t("who.again")}</p>}
              {problem?.id === person.id && <p role="alert" className="w-full text-sm text-destructive">{problem.text}</p>}
            </li>
          ))}
        </ul>
      </DialogContent>
      <DialogFooter><Button onClick={onClose}>{t("done")}</Button></DialogFooter>
    </Dialog>
  )
}
