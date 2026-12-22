"use client"

/**
 * «Контрагенты» (ERP card 013, rule A-57): the CRM's companies in the folders of the books, and the card with the
 * program's fields. A field the person may not change stays read-only with the reason; a 1C pharmacy's name and
 * address are its register's.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Building2, ChevronRight, Folder, FolderPlus, Loader2, Pencil, Plus, Search, Trash2, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { SettingsPage } from "@/components/erp/settings-page"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { COUNTERPARTY_KINDS, COUNTERPARTY_LIMITS, HOME_COUNTRY, voenMissingForInvoice, type CounterpartyField, type CounterpartyFields } from "@/lib/erp/warehouses"
import type { Counterparty, CounterpartyRow, ContactPerson } from "@/lib/erp/counterparties-store"
import type { Folder as FolderRow } from "@/lib/erp/nomenclature-store"
import { cn } from "@/lib/utils"

interface Level { counterparties: CounterpartyRow[]; total: number; folders: FolderRow[]; mayRead: boolean; mayWrite: boolean; mayAddContacts: boolean }
const LIST = "/warehouse/counterparties"
const SELECT = "h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm disabled:opacity-60"

/** A folder named by its whole way, so two folders of one name are told apart. */
const folderPath = (folders: FolderRow[], id: string) => {
  const names: string[] = []
  for (let at = folders.find((one) => one.id === id); at; at = folders.find((one) => one.id === at?.parentId)) names.unshift(at.name)
  return names.join(" / ")
}

export function CounterpartiesList() {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const router = useRouter()
  const params = useSearchParams()
  const folderId = params.get("folder") || null
  const [search, setSearch] = useState("")
  const [asked, setAsked] = useState("")
  const [level, setLevel] = useState<Level | null>(null)
  const [failed, setFailed] = useState("")
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<FolderRow | null>(null)

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams()
      if (folderId) query.set("folderId", folderId)
      if (asked) query.set("search", asked)
      setLevel(await warehouseRequest<Level>(`/counterparties?${query}`))
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [folderId, asked, problemText])
  useEffect(() => { void load() }, [load])

  const open = (folder: string | null) => {
    setAsked("")
    setSearch("")
    router.push(folder ? `${LIST}?folder=${folder}` : LIST)
  }
  const saveFolder = async (event: FormEvent) => {
    event.preventDefault()
    if (!folderForm?.name.trim()) return
    try {
      await warehouseRequest(folderForm.id ? `/counterparties/folders/${folderForm.id}` : "/counterparties/folders", {
        method: folderForm.id ? "PATCH" : "POST",
        body: { name: folderForm.name.trim(), parentId: folderForm.id ? level?.folders.find((one) => one.id === folderForm.id)?.parentId ?? null : folderId },
      })
      setFolderForm(null)
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  const trail: FolderRow[] = []
  for (let at = level?.folders.find((one) => one.id === folderId); at; at = level?.folders.find((one) => one.id === at?.parentId)) trail.unshift(at)
  const children = asked ? [] : (level?.folders ?? []).filter((one) => one.parentId === folderId)

  return (
    <SettingsPage title={t("counterparties.title")} description={t("counterparties.subtitle")} back={{ href: "/warehouse", label: t("panel") }}
      actions={level?.mayWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button asChild data-testid="counterparty-create"><Link href={`${LIST}/new${folderId ? `?folder=${folderId}` : ""}`}><Plus className="size-4" aria-hidden /> {t("create")}</Link></Button>
          <Button variant="outline" onClick={() => setFolderForm({ name: "" })} data-testid="counterparty-folder-create"><FolderPlus className="size-4" aria-hidden /> {t("createFolder")}</Button>
        </div>
      ) : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      <form className="flex max-w-xl gap-2" onSubmit={(event) => { event.preventDefault(); setAsked(search.trim()) }}>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input className="pl-8" value={search} placeholder={t("counterparties.search")} onChange={(event) => setSearch(event.target.value)} aria-label={t("counterparties.search")} />
        </div>
        <Button type="submit" variant="outline">{t("find")}</Button>
        {asked && <Button type="button" variant="ghost" onClick={() => { setAsked(""); setSearch("") }}>{t("clearSearch")}</Button>}
      </form>
      {!asked && trail.length > 0 && (
        <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label={t("path")}>
          <button type="button" className="font-medium text-primary hover:underline" onClick={() => open(null)}>{t("counterparties.title")}</button>
          {trail.map((one) => <span key={one.id} className="inline-flex items-center gap-1"><ChevronRight className="size-3.5 text-muted-foreground" aria-hidden /><button type="button" className="hover:underline" onClick={() => open(one.id)}>{one.name}</button></span>)}
        </nav>
      )}
      {!level ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="counterparties-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5">{t("counterparties.fields.name")}</th>
                <th className="px-4 py-2.5 max-md:hidden">{t("counterparties.fields.voen")}</th>
                <th className="px-4 py-2.5 max-md:hidden">{t("counterparties.fields.erpKind")}</th>
                <th className="w-20 px-4 py-2.5"><span className="sr-only">{t("actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {children.map((one) => (
                <tr key={one.id} className="border-b" data-folder={one.name}>
                  <td className="px-4 py-2.5" colSpan={3}>
                    <button type="button" className="inline-flex items-center gap-2 font-medium hover:underline" onClick={() => open(one.id)}><Folder className="size-4 text-amber-500" aria-hidden />{one.name}</button>
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {level.mayWrite && (
                      <span className="inline-flex">
                        <Button size="icon" variant="ghost" aria-label={t("renameFolder", { name: one.name })} onClick={() => setFolderForm({ id: one.id, name: one.name })}><Pencil className="size-4" aria-hidden /></Button>
                        <Button size="icon" variant="ghost" aria-label={t("removeFolder", { name: one.name })} onClick={() => setRemoving(one)}><Trash2 className="size-4" aria-hidden /></Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {level.counterparties.map((row) => (
                <tr key={row.id} className="border-b last:border-b-0" data-counterparty={row.name}>
                  <td className="px-4 py-2.5">
                    <Link href={`${LIST}/${row.id}`} className="inline-flex items-start gap-2 break-words font-medium hover:underline"><Building2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />{row.name}</Link>
                    {asked && row.folderId && <p className="ml-6 text-xs text-muted-foreground">{folderPath(level.folders, row.folderId)}</p>}
                    <p className="ml-6 text-xs text-muted-foreground md:hidden">{[row.voen, row.erpKind ? t(`counterpartyKinds.${row.erpKind}`) : ""].filter(Boolean).join(" · ")}</p>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums max-md:hidden">{row.voen}</td>
                  <td className="px-4 py-2.5 max-md:hidden">{row.erpKind ? t(`counterpartyKinds.${row.erpKind}`) : <span className="text-muted-foreground">—</span>}</td>
                  <td />
                </tr>
              ))}
              {children.length + level.counterparties.length === 0 && <tr><td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">{asked ? t("nothingFound") : t("counterparties.empty")}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {level && level.total > level.counterparties.length && <p className="text-xs text-muted-foreground" data-testid="counterparties-more">{t("counterparties.more", { shown: level.counterparties.length, total: level.total })}</p>}
      <Dialog open={folderForm !== null} onOpenChange={(next) => { if (!next) setFolderForm(null) }} widthClassName="max-w-md">
        <form onSubmit={saveFolder}>
          <DialogHeader><DialogTitle>{folderForm?.id ? t("renameFolderTitle") : t("createFolder")}</DialogTitle></DialogHeader>
          <DialogContent>
            <Label htmlFor="counterparty-folder-name">{t("folderName")}</Label>
            <Input id="counterparty-folder-name" className="mt-1.5" maxLength={100} autoFocus value={folderForm?.name ?? ""} onChange={(event) => folderForm && setFolderForm({ ...folderForm, name: event.target.value })} />
            {!folderForm?.id && trail.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("folderInside", { name: trail[trail.length - 1].name })}</p>}
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFolderForm(null)}>{t("cancel")}</Button>
            <Button type="submit" disabled={!folderForm?.name.trim()}>{t("save")}</Button>
          </DialogFooter>
        </form>
      </Dialog>
      <ConfirmDialog open={removing !== null} onOpenChange={(next) => { if (!next) setRemoving(null) }} title={t("removeFolderTitle")} itemName={removing?.name} confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!removing) return
          try {
            await warehouseRequest(`/counterparties/folders/${removing.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          setRemoving(null)
          await load()
        }} />
    </SettingsPage>
  )
}

type Form = Omit<CounterpartyFields, "folderId" | "contactPersonId"> & { folderId: string; contactPersonId: string }
const blank = (folderId: string): Form => ({
  erpKind: "legal", name: "", fullName: "", folderId, country: HOME_COUNTRY, voen: "", bankName: "", bankAccount: "",
  address: "", phone: "", contactPersonId: "", comment: "",
})

export function CounterpartyCard({ id }: { id: string | null }) {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const router = useRouter()
  const params = useSearchParams()
  const [card, setCard] = useState<Counterparty | null>(null)
  const [folders, setFolders] = useState<FolderRow[] | null>(null)
  const [may, setMay] = useState<{ mayWrite: boolean; mayAddContacts: boolean } | null>(null)
  const [form, setForm] = useState<Form>(() => blank(params.get("folder") ?? ""))
  const [fullNameTouched, setFullNameTouched] = useState(false)
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState("")
  const [refusedFields, setRefusedFields] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [person, setPerson] = useState<{ fullName: string; phone: string } | null>(null)

  const take = useCallback((next: Counterparty) => {
    setCard(next)
    setForm({
      erpKind: next.erpKind ?? "legal", name: next.name, fullName: next.fullName, folderId: next.folderId ?? "", country: next.country,
      voen: next.voen, bankName: next.bankName, bankAccount: next.bankAccount, address: next.address, phone: next.phone,
      contactPersonId: next.contactPersonId ?? "", comment: next.comment,
    })
    setFullNameTouched(Boolean(next.fullName && next.fullName !== next.name))
  }, [])
  const load = useCallback(async () => {
    try {
      if (id) {
        const answer = await warehouseRequest<{ counterparty: Counterparty; folders: FolderRow[]; mayWrite: boolean; mayAddContacts: boolean }>(`/counterparties/${id}`)
        take(answer.counterparty)
        setFolders(answer.folders)
        setMay(answer)
      } else {
        const answer = await warehouseRequest<{ folders: FolderRow[]; mayWrite: boolean; mayAddContacts: boolean }>("/counterparties/folders")
        setFolders(answer.folders)
        setMay(answer)
      }
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [id, problemText, take])
  useEffect(() => { void load() }, [load])

  const set = (patch: Partial<Form>) => setForm((now) => {
    const next = { ...now, ...patch }
    // «Наименование для документов» follows the name until it is written apart, as in the program.
    if (patch.name !== undefined && !fullNameTouched) next.fullName = patch.name
    return next
  })
  const locked = new Set<CounterpartyField>(card?.locked ?? [])
  const nameMissing = !form.name.trim()
  const save = async (close: boolean) => {
    setTried(true)
    if (nameMissing) return
    setSaving(true)
    setRefusedFields([])
    const fields = { ...form, folderId: form.folderId || null, contactPersonId: form.contactPersonId || null }
    try {
      if (!card) {
        const { contactPersonId: _person, ...rest } = fields
        const made = await warehouseRequest<{ counterparty: Counterparty }>("/counterparties", { method: "POST", body: rest })
        toast.success(t("saved"))
        router.push(close ? `${LIST}${fields.folderId ? `?folder=${fields.folderId}` : ""}` : `${LIST}/${made.counterparty.id}`)
        return
      }
      const sent = Object.fromEntries(Object.entries(fields).filter(([field]) => !locked.has(field as CounterpartyField)))
      const answer = await warehouseRequest<{ counterparty: Counterparty }>(`/counterparties/${card.id}`, { method: "PATCH", body: { ...sent, updatedAt: card.updatedAt } })
      take(answer.counterparty)
      setFailed("")
      toast.success(t("saved"))
      if (close) router.push(`${LIST}${fields.folderId ? `?folder=${fields.folderId}` : ""}`)
    } catch (error) {
      if (error instanceof ErpError && Array.isArray(error.more.fields)) setRefusedFields(error.more.fields as string[])
      if (error instanceof ErpError && typeof error.more.field === "string") setRefusedFields([error.more.field])
      setFailed(problemText(error))
    } finally {
      setSaving(false)
    }
  }
  const addPerson = async (event: FormEvent) => {
    event.preventDefault()
    if (!card || !person?.fullName.trim()) return
    try {
      const answer = await warehouseRequest<{ contact: ContactPerson }>(`/counterparties/${card.id}/contact-persons`, { method: "POST", body: { fullName: person.fullName.trim(), phone: person.phone.trim() } })
      setCard({ ...card, contacts: [...card.contacts, answer.contact] })
      set({ contactPersonId: answer.contact.id })
      setPerson(null)
    } catch (error) {
      setFailed(problemText(error))
    }
  }

  if (failed && !may) return <SettingsPage title={t("counterparties.title")} back={{ href: LIST, label: t("counterparties.title") }}><p className="text-sm text-destructive" role="alert">{failed}</p></SettingsPage>
  if (!may || !folders || (id && !card)) return <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>
  const off = (field: CounterpartyField) => !may.mayWrite || saving || locked.has(field)
  const outline = (field: string) => (refusedFields.includes(field) || (field === "name" && tried && nameMissing) ? PROBLEM_FIELD : "")
  const row = (field: CounterpartyField, label: ReactNode, control: ReactNode, extra?: ReactNode) => (
    <div className="grid gap-1.5 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-start sm:gap-4" data-field={field}>
      <Label htmlFor={`counterparty-${field}`} className="sm:pt-2">{label}</Label>
      <div className="min-w-0">
        {control}
        {field === "name" && tried && nameMissing && <FieldProblem text={t("nameRequired")} testId="problem-name" />}
        {locked.has(field) && may.mayWrite && <p className="mt-1 text-xs text-muted-foreground">{card?.fromRegister && ["name", "address", "phone"].includes(field) ? t("counterparties.fromRegister") : t("counterparties.locked")}</p>}
        {extra}
      </div>
    </div>
  )
  const text = (field: Exclude<CounterpartyField, "erpKind" | "folderId" | "contactPersonId" | "fullName">, max: number) => (
    <Input id={`counterparty-${field}`} value={form[field]} maxLength={max} disabled={off(field)} autoComplete={NO_AUTOFILL} className={outline(field)}
      onChange={(event) => set({ [field]: event.target.value } as Partial<Form>)} />
  )

  return (
    <SettingsPage title={card ? card.name : t("counterparties.newTitle")} description={t("counterparties.cardSubtitle")} back={{ href: `${LIST}${form.folderId ? `?folder=${form.folderId}` : ""}`, label: t("counterparties.title") }}
      actions={may.mayWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void save(true)} disabled={saving} data-testid="counterparty-save-close">{saving && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("saveAndClose")}</Button>
          <Button variant="outline" onClick={() => void save(false)} disabled={saving} data-testid="counterparty-save">{t("saveOnly")}</Button>
        </div>
      ) : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      <form className="max-w-3xl space-y-4 rounded-xl border bg-card p-4 md:p-6" onSubmit={(event: FormEvent) => { event.preventDefault(); void save(false) }} data-testid="counterparty-form">
        {row("erpKind", t("counterparties.fields.erpKind"), (
          <select id="counterparty-erpKind" className={SELECT} value={form.erpKind} disabled={off("erpKind")} onChange={(event) => set({ erpKind: event.target.value as Form["erpKind"] })}>
            {COUNTERPARTY_KINDS.map((kind) => <option key={kind} value={kind}>{t(`counterpartyKinds.${kind}`)}</option>)}
          </select>
        ))}
        {row("name", <>{t("counterparties.fields.name")} <span className="text-destructive">*</span></>, text("name", COUNTERPARTY_LIMITS.name))}
        {row("fullName", t("counterparties.fields.fullName"), (
          <Textarea id="counterparty-fullName" rows={2} value={form.fullName} maxLength={COUNTERPARTY_LIMITS.fullName} disabled={off("fullName")} className={outline("fullName")} onChange={(event) => { setFullNameTouched(true); set({ fullName: event.target.value }) }} />
        ))}
        {row("folderId", t("counterparties.fields.folderId"), (
          <select id="counterparty-folderId" className={cn(SELECT, outline("folderId"))} value={form.folderId} disabled={off("folderId")} onChange={(event) => set({ folderId: event.target.value })}>
            <option value="">{t("noFolder")}</option>
            {folders.map((one) => <option key={one.id} value={one.id}>{folderPath(folders, one.id)}</option>)}
          </select>
        ))}
        {row("country", t("counterparties.fields.country"), text("country", COUNTERPARTY_LIMITS.country))}
        {row("voen", t("counterparties.fields.voen"), text("voen", 40), voenMissingForInvoice(form) ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-testid="voen-missing">{t("counterparties.voenMissing")}</p> : null)}
        <fieldset className="space-y-4 border-t pt-4">
          <legend className="text-sm font-semibold">{t("counterparties.bankGroup")}</legend>
          {row("bankName", t("counterparties.fields.bankName"), text("bankName", COUNTERPARTY_LIMITS.bankName))}
          {row("bankAccount", t("counterparties.fields.bankAccount"), text("bankAccount", COUNTERPARTY_LIMITS.bankAccount))}
        </fieldset>
        <fieldset className="space-y-4 border-t pt-4">
          <legend className="text-sm font-semibold">{t("counterparties.addressGroup")}</legend>
          {row("address", t("counterparties.fields.address"), text("address", COUNTERPARTY_LIMITS.address))}
          {row("phone", t("counterparties.fields.phone"), text("phone", COUNTERPARTY_LIMITS.phone))}
        </fieldset>
        {row("contactPersonId", t("counterparties.fields.contactPersonId"), card ? (
          <select id="counterparty-contactPersonId" className={cn(SELECT, outline("contactPersonId"))} value={form.contactPersonId} disabled={off("contactPersonId")} onChange={(event) => set({ contactPersonId: event.target.value })}>
            <option value="">{t("counterparties.noPerson")}</option>
            {card.contacts.map((one) => <option key={one.id} value={one.id}>{one.phone ? `${one.fullName} · ${one.phone}` : one.fullName}</option>)}
          </select>
        ) : <p className="pt-2 text-sm text-muted-foreground">{t("counterparties.personAfterSave")}</p>, card && may.mayWrite && may.mayAddContacts && !locked.has("contactPersonId") ? (
          <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => setPerson({ fullName: "", phone: "" })} data-testid="person-create"><UserPlus className="size-4" aria-hidden /> {t("counterparties.personCreate")}</Button>
        ) : null)}
        {row("comment", t("counterparties.fields.comment"), (
          <Textarea id="counterparty-comment" rows={3} value={form.comment} maxLength={COUNTERPARTY_LIMITS.comment} disabled={off("comment")} onChange={(event) => set({ comment: event.target.value })} />
        ))}
      </form>
      <Dialog open={person !== null} onOpenChange={(next) => { if (!next) setPerson(null) }} widthClassName="max-w-md">
        <form onSubmit={addPerson}>
          <DialogHeader><DialogTitle>{t("counterparties.personCreate")}</DialogTitle></DialogHeader>
          <DialogContent className="space-y-3">
            <div><Label htmlFor="person-name">{t("counterparties.personName")}</Label><Input id="person-name" className="mt-1.5" maxLength={200} autoFocus autoComplete={NO_AUTOFILL} value={person?.fullName ?? ""} onChange={(event) => person && setPerson({ ...person, fullName: event.target.value })} /></div>
            <div><Label htmlFor="person-phone">{t("counterparties.fields.phone")}</Label><Input id="person-phone" className="mt-1.5" maxLength={50} autoComplete={NO_AUTOFILL} value={person?.phone ?? ""} onChange={(event) => person && setPerson({ ...person, phone: event.target.value })} /></div>
            <p className="text-xs text-muted-foreground">{t("counterparties.personHint")}</p>
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPerson(null)}>{t("cancel")}</Button>
            <Button type="submit" disabled={!person?.fullName.trim()}>{t("save")}</Button>
          </DialogFooter>
        </form>
      </Dialog>
    </SettingsPage>
  )
}
