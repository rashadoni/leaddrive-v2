"use client"

/** «Redaktə et» of a contact: the window as it was on the page, now with its own state. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Pencil, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"
import { PortalEmailNotice } from "@/components/contacts/portal-email-notice"
import { BirthdayInput, birthdayDraft, birthdayOf, type BirthdayDraft } from "@/components/contacts/birthday-input"
import { birthdayToIso, readBirthday } from "@/lib/contacts/birthday"

export interface EditableContact {
  id: string
  fullName: string
  email?: string
  phone?: string
  phones: string[]
  position?: string
  department?: string
  dateOfBirth?: string
  source?: string
  brand?: string
  category?: string
  isActive: boolean
  portalAccessEnabled?: boolean
  companyId?: string
  company?: { id: string; name: string }
}

/** Mounted when it is opened: the fields start from the contact as it is now. */
export function ContactEditDialog({ contact, orgId, isEditable, onClose, onSaved }: {
  contact: EditableContact
  orgId?: string
  isEditable: (field: string) => boolean
  onClose: () => void
  onSaved: () => void
}) {
  const tc = useTranslations("common")
  const tcp = useTranslations("companyPicker")
  const t = useTranslations("personCard")
  const [data, setData] = useState({
    fullName: contact.fullName || "", email: contact.email || "", phone: contact.phone || "", position: contact.position || "", department: contact.department || "",
    source: contact.source || "", brand: contact.brand || "", category: contact.category || "", companyId: contact.companyId || "", phones: contact.phones || [],
  })
  // Day and month; the year only when the person gave it (src/lib/contacts/birthday.ts).
  const [birthday, setBirthday] = useState<BirthdayDraft>(() => birthdayDraft(readBirthday(contact.dateOfBirth)))
  const [birthdayWrong, setBirthdayWrong] = useState(false)
  // The company is searched for, not picked from the first 500 (src/components/companies/company-picker.tsx).
  const [company, setCompany] = useState<PickedCompany | null>(contact.company ? { id: contact.company.id, name: contact.company.name } : null)
  const [companyText, setCompanyText] = useState("")
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const set = (part: Partial<typeof data>) => setData((now) => ({ ...now, ...part }))

  const save = async () => {
    const day = birthdayOf(birthday)
    setBirthdayWrong(!day.ok)
    if (!day.ok) return
    setSaving(true)
    setFailed(null)
    try {
      const res = await fetch(`/api/v1/contacts/${contact.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {}) },
        body: JSON.stringify({
          fullName: data.fullName,
          email: data.email || undefined,
          phone: data.phone || undefined,
          position: data.position || undefined,
          department: data.department || undefined,
          // null clears the date (a key left out would keep it)
          dateOfBirth: day.birthday ? birthdayToIso(day.birthday) : null,
          source: data.source || undefined,
          brand: data.brand || undefined,
          category: data.category || undefined,
          // «No company» takes the contact out of its company (the key left out kept the old one).
          companyId: data.companyId || null,
          isActive: contact.isActive,
          phones: data.phones.filter((phone) => phone.trim()),
        }),
      })
      const json = await res.json().catch(() => ({}))
      // A refusal used to change nothing on the screen: the window stayed open without a word.
      if (!res.ok || !json.success) { setFailed(typeof json.message === "string" ? json.message : t("w.failed")); return }
      onSaved()
    } catch { setFailed(t("w.failed")) } finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{tc("edit")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="space-y-4">
          <div>
            <Label htmlFor="contact-edit-name" className="text-sm font-medium">{tc("fullName")} *</Label>
            <Input id="contact-edit-name" value={data.fullName} onChange={(e) => set({ fullName: e.target.value })} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="contact-edit-email" className="text-sm font-medium">{tc("email")}</Label>
            <Input id="contact-edit-email" value={data.email} onChange={(e) => set({ email: e.target.value })} disabled={!isEditable("email")} className="mt-1" />
            <PortalEmailNotice portalAccessEnabled={contact.portalAccessEnabled} before={contact.email} after={data.email} />
          </div>
          <div>
            <Label htmlFor="contact-edit-phone" className="text-sm font-medium">{tc("phone")}</Label>
            <Input id="contact-edit-phone" value={data.phone} onChange={(e) => set({ phone: e.target.value })} disabled={!isEditable("phone")} placeholder="+994..." className="mt-1" />
            {data.phones.map((phone, i) => (
              <div key={i} className="mt-1.5 flex items-center gap-2">
                <Input aria-label={t("facts.phones")} value={phone} onChange={(e) => set({ phones: data.phones.map((one, at) => (at === i ? e.target.value : one)) })} disabled={!isEditable("phone")} placeholder="+994..." className="flex-1" />
                <Button type="button" size="icon" variant="ghost" aria-label={tc("delete")} onClick={() => set({ phones: data.phones.filter((_, at) => at !== i) })} className="h-9 w-9 shrink-0 text-red-600"><X className="h-4 w-4" /></Button>
              </div>
            ))}
            {isEditable("phone") && <Button type="button" size="sm" variant="outline" onClick={() => set({ phones: [...data.phones, ""] })} className="mt-1.5 h-8 gap-1"><Plus className="h-3.5 w-3.5" />{t("facts.addPhone")}</Button>}
          </div>
          <div>
            <Label htmlFor="contact-edit-position" className="text-sm font-medium">{tc("position")}</Label>
            <Input id="contact-edit-position" value={data.position} onChange={(e) => set({ position: e.target.value })} disabled={!isEditable("position")} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="contact-edit-department" className="text-sm font-medium">{tc("department")}</Label>
            <Input id="contact-edit-department" value={data.department} onChange={(e) => set({ department: e.target.value })} disabled={!isEditable("department")} className="mt-1" />
          </div>
          <div>
            <Label className="text-sm font-medium">{tc("dateOfBirth")}</Label>
            <div className="mt-1">
              <BirthdayInput idPrefix="contact-birthday" value={birthday} problem={birthdayWrong} disabled={!isEditable("dateOfBirth")} onChange={(next) => { setBirthday(next); setBirthdayWrong(false) }} />
            </div>
          </div>
          <div>
            <Label className="text-sm font-medium">{tc("company")}</Label>
            <div className="mt-1" data-testid="contact-edit-company">
              <CompanyPicker orgId={orgId} selected={company} onSelect={(picked) => { setCompany(picked); set({ companyId: picked?.id ?? "" }) }} text={companyText} onTextChange={setCompanyText} unlinkedHint={tcp("notChosen")} allowCreate />
            </div>
          </div>
          <div>
            <Label htmlFor="contact-edit-source" className="text-sm font-medium">{tc("source")}</Label>
            <Input id="contact-edit-source" value={data.source} onChange={(e) => set({ source: e.target.value })} disabled={!isEditable("source")} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="contact-edit-brand" className="text-sm font-medium">{tc("brand")}</Label>
            <Input id="contact-edit-brand" value={data.brand} onChange={(e) => set({ brand: e.target.value })} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="contact-edit-category" className="text-sm font-medium">{tc("category")}</Label>
            <Select id="contact-edit-category" value={data.category} onChange={(e) => set({ category: e.target.value })} className="mt-1">
              <option value="">—</option>
              <option value="vip">{tc("categoryVip")}</option>
              <option value="regular">{tc("categoryRegular")}</option>
              <option value="partner">{tc("categoryPartner")}</option>
              <option value="prospect">{tc("categoryProspect")}</option>
              <option value="inactive">{tc("categoryInactive")}</option>
            </Select>
          </div>
        </div>
      </DialogContent>
      <DialogFooter>
        {failed && <p role="alert" className="mr-auto text-sm text-red-700 dark:text-red-300">{failed}</p>}
        <Button variant="outline" onClick={onClose}>{tc("cancel")}</Button>
        <Button onClick={() => void save()} disabled={saving || !data.fullName.trim()} className="gap-1.5" data-testid="contact-edit-save">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
          {saving ? tc("saving") : tc("save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
