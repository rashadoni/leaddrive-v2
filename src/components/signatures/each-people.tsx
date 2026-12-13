"use client"

/** The people of one sending «hərəyə öz nüsxəsi»: chosen among the colleagues, pasted from a sheet, or named one by one. */
import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { ClipboardPaste, Loader2, UserPlus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { LinkPeople } from "@/components/signatures/person-search"
import { SignerEditor, type SignerProblems } from "@/components/signatures/signer-editor"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import { MAX_EACH, readPeopleList, type DraftSigner } from "@/lib/sign-docs/places"

const SHOWN = 8

export function EachPeople({ signers, me, editing, problems, onEdit, onChange, onRemove }: {
  signers: DraftSigner[]
  me: string | null
  editing: number | null
  problems: SignerProblems[]
  onEdit: (number: number | null) => void
  onChange: (signers: DraftSigner[]) => void
  onRemove: (number: number) => void
}) {
  const t = useTranslations("signatures")
  const [all, setAll] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [pasting, setPasting] = useState(false)
  const wrong = problems.findLastIndex((p) => p.name || p.contact)
  const shown = all ? signers.length : Math.max(SHOWN, editing ?? 0, wrong + 1)
  const room = MAX_EACH - signers.length

  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-2">
        <Button type="button" variant="outline" className="w-full" onClick={() => setChoosing(true)} data-testid="each-choose"><Users /> {t("chooseColleagues")}</Button>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setPasting(true)} disabled={room <= 0} data-testid="each-paste"><ClipboardPaste /> {t("pasteList")}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={room <= 0} onClick={() => { onChange([...signers, { fullName: "", phone: "", email: "", userId: null }]); onEdit(signers.length + 1) }} data-testid="each-add"><UserPlus /> {t("addOther")}</Button>
        </div>
      </div>
      {signers.length > 0 && <p className="text-sm font-medium" data-testid="each-count">{t("peopleCount", { count: signers.length })}</p>}
      <div className="space-y-2">
        {signers.slice(0, shown).map((signer, i) => (
          <SignerEditor
            key={i} each number={i + 1} count={signers.length} signer={signer} me={me} places={[]} selected={editing === i + 1} editing={editing === i + 1} problems={problems[i] ?? {}}
            onSelect={() => undefined} onEdit={(open) => onEdit(open ? i + 1 : null)} onMove={() => undefined} onRemove={() => onRemove(i + 1)}
            onChange={(next) => onChange(signers.map((one, n) => (n === i ? next : one)))}
          />
        ))}
      </div>
      {signers.length > shown && <Button type="button" size="sm" variant="ghost" className="w-full" onClick={() => setAll(true)}>{t("showRest", { count: signers.length - shown })}</Button>}
      {choosing && <ChooseColleagues signers={signers} onClose={() => setChoosing(false)} onChosen={(next) => { onChange(next); setChoosing(false); onEdit(null) }} />}
      {pasting && <PasteList room={room} onClose={() => setPasting(false)} onPasted={(people) => { onChange([...signers, ...people]); setPasting(false); onEdit(null) }} />}
    </div>
  )
}

function ChooseColleagues({ signers, onClose, onChosen }: { signers: DraftSigner[]; onClose: () => void; onChosen: (signers: DraftSigner[]) => void }) {
  const t = useTranslations("signatures")
  const [users, setUsers] = useState<LinkPeople["users"] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState("")
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(signers.flatMap((s) => (s.userId ? [s.userId] : []))))
  useEffect(() => {
    let stale = false
    fetch("/api/v1/signatures/links?everyone=1")
      .then(async (res) => { if (!res.ok) throw new Error(); return (await res.json()) as { data: LinkPeople } })
      .then((body) => { if (!stale) setUsers(body.data.users) })
      .catch(() => { if (!stale) setFailed(true) })
    return () => { stale = true }
  }, [])
  const found = useMemo(() => (users ?? []).filter((u) => `${u.name ?? ""} ${u.email ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())), [users, query])
  const others = signers.filter((s) => !s.userId)
  const room = MAX_EACH - others.length
  const every = found.length > 0 && found.every((u) => chosen.has(u.id))
  const toggle = (ids: string[], on: boolean) => setChosen((now) => { const next = new Set(now); for (const id of ids) { if (on) next.add(id); else next.delete(id) } return next })
  const done = () => {
    const kept = new Map(signers.flatMap((s) => (s.userId ? [[s.userId, s] as const] : []))) // a number corrected here stays
    onChosen([...(users ?? []).filter((u) => chosen.has(u.id)).map((u) => kept.get(u.id) ?? { fullName: u.name || u.email || "", phone: u.phone ?? "", email: u.email ?? "", userId: u.id }), ...others])
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("chooseColleagues")}</DialogTitle></DialogHeader>
      <DialogContent>
        {failed ? <p className="text-sm text-destructive" role="alert">{t("loadFailed")}</p> : !users ? <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /> : (
          <>
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchPeople")} aria-label={t("searchPeople")} />
            <label className="mt-3 flex cursor-pointer items-center gap-3 border-b pb-3 text-sm font-medium"><Checkbox checked={every} onCheckedChange={(on) => toggle(found.map((u) => u.id), on === true)} data-testid="each-everyone" /> {t("everyone", { count: found.length })}</label>
            <ul className="divide-y">
              {found.map((user) => (
                <li key={user.id}>
                  <label className="flex cursor-pointer items-center gap-3 py-2.5 text-sm">
                    <Checkbox checked={chosen.has(user.id)} onCheckedChange={(on) => toggle([user.id], on === true)} data-testid={`each-user-${user.id}`} />
                    <span className="min-w-0 flex-1"><span className="block break-words font-medium">{user.name || user.email}</span><span className="block break-words text-xs text-muted-foreground">{[user.phone && formatSignerPhone(user.phone), user.email].filter(Boolean).join(" · ") || t("noAddress")}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
      <DialogFooter>
        {chosen.size > room && <p className="mr-auto self-center text-sm text-destructive" role="alert">{t("tooManyPeople", { max: MAX_EACH })}</p>}
        <Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button type="button" disabled={!users || chosen.size > room} onClick={done} data-testid="each-chosen">{t("chooseCount", { count: chosen.size })}</Button>
      </DialogFooter>
    </Dialog>
  )
}

function PasteList({ room, onClose, onPasted }: { room: number; onClose: () => void; onPasted: (people: DraftSigner[]) => void }) {
  const t = useTranslations("signatures")
  const [text, setText] = useState("")
  const people = readPeopleList(text)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("pasteList")}</DialogTitle></DialogHeader>
      <DialogContent>
        <Label htmlFor="each-list">{t("pasteText")}</Label>
        <Textarea id="each-list" value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={"Aynur Məmmədova; 050 123 45 67; aynur@firma.az"} className="mt-1" />
        <p className="mt-2 text-sm text-muted-foreground">{people.length > room ? t("tooManyPeople", { max: MAX_EACH }) : t("pasteFound", { count: people.length })}</p>
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button type="button" disabled={people.length === 0 || people.length > room} onClick={() => onPasted(people.map((person) => ({ ...person, userId: null })))} data-testid="each-pasted">{t("chooseCount", { count: people.length })}</Button>
      </DialogFooter>
    </Dialog>
  )
}
