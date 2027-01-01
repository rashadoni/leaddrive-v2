"use client"

import { useState, useEffect, useRef } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { useCategoryLabel } from "@/lib/status-labels"
import { OwnFieldsFormBlock, OwnFieldsWorthButtons, OwnFieldsWorthNotice, useOwnFieldsForm } from "@/components/custom-fields/own-fields-form"
import { readOwnFieldsSave } from "@/components/custom-fields/own-fields-panel"
import { PortalEmailNotice } from "@/components/contacts/portal-email-notice"
import { managesPortalAccess } from "@/lib/portal-access"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"

/** The company the contact opens with: its card, or its id with the name the list row carried. */
function initialCompanyOf(initialData?: Record<string, any>): PickedCompany | null {
  const id = initialData?.company?.id ?? initialData?.companyId
  if (!id) return null
  return { id, name: initialData?.company?.name ?? initialData?.companyName ?? "…" }
}

interface ContactFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  initialData?: Record<string, any>
  orgId?: string
  /**
   * The form was opened from a company's page: the new contact is that
   * company's, and the company is shown as text instead of a list to pick from.
   */
  lockedCompany?: { id: string; name: string }
}

export function ContactForm({ open, onOpenChange, onSaved, initialData, orgId, lockedCompany }: ContactFormProps) {
  const t = useTranslations("forms")
  const { data: session } = useSession()
  const mayOpenPortal = managesPortalAccess(session?.user?.role)
  const tc = useTranslations("common")
  const tcp = useTranslations("companyPicker")
  const categoryLabel = useCategoryLabel("common", ["vip", "partner", "prospect", "regular", "inactive"])
  const isEdit = !!initialData?.id
  const [form, setForm] = useState({
    fullName: initialData?.fullName || "",
    email: initialData?.email || "",
    phone: initialData?.phone || "",
    position: initialData?.position || "",
    source: initialData?.source || "",
    brand: initialData?.brand || "",
    category: initialData?.category || "",
    portalAccessEnabled: initialData?.portalAccessEnabled || false,
    preferredLanguage: initialData?.preferredLanguage || "",
  })
  // The company is searched for, not picked from the first 500 (src/components/companies/company-picker.tsx).
  const [company, setCompany] = useState<PickedCompany | null>(initialCompanyOf(initialData))
  const [companyText, setCompanyText] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setForm({
        fullName: initialData?.fullName || "",
        email: initialData?.email || "",
        phone: initialData?.phone || "",
        position: initialData?.position || "",
        source: initialData?.source || "",
        brand: initialData?.brand || "",
        category: initialData?.category || "",
        portalAccessEnabled: initialData?.portalAccessEnabled || false,
        preferredLanguage: initialData?.preferredLanguage || "",
      })
      setCompany(initialCompanyOf(initialData))
      setCompanyText("")
      setError("")
    }
  }, [open, initialData])

  const own = useOwnFieldsForm({
    open, api: "/api/v1/contacts", recordId: initialData?.id, stored: initialData?.customFields, orgId, idPrefix: "contact-form-own",
  })
  // A refusal and the question about an empty field are said at the top; the button that caused them is at the bottom.
  const noticeRef = useRef<HTMLDivElement>(null)
  const notice = error || own.worth.length > 0
  useEffect(() => { if (notice) noticeRef.current?.scrollIntoView?.({ block: "nearest" }) }, [notice])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void submit(false)
  }

  const submit = async (skipWorth: boolean) => {
    setError("")
    const checked = own.check(skipWorth)
    if (!checked.go) {
      setError(checked.error ?? "")
      return
    }
    setSaving(true)
    try {
      const url = isEdit ? `/api/v1/contacts/${initialData!.id}` : "/api/v1/contacts"
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>) },
        body: JSON.stringify({
          ...form,
          // «No company» on an existing contact takes it out of its company:
          // leaving the key out kept the old company for ever.
          companyId: lockedCompany?.id || company?.id || (isEdit ? null : undefined),
          preferredLanguage: form.preferredLanguage || null,
          ...(checked.customFields ? { customFields: checked.customFields } : {}),
        }),
      })
      const saved = await readOwnFieldsSave(res)
      if (!saved.ok) throw new Error(saved.problem ? own.refused(saved.problem) : saved.message || tc("errorUpdateFailed"))
      onSaved()
      onOpenChange(false)
    } catch (err: any) { setError(err.message) }
    finally { setSaving(false) }
  }

  const update = (key: string, value: string) => setForm(f => ({ ...f, [key]: value }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader><DialogTitle>{isEdit ? t("editContact") : t("addContact")}</DialogTitle></DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <DialogContent>
          <div ref={noticeRef}>
            <OwnFieldsWorthNotice form={own} />
            {error && <div role="alert" className="text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded mb-3">{error}</div>}
          </div>
          <div className="grid gap-4">
            <div>
              <Label htmlFor="fullName">{`${tc("fullName")} *`}</Label>
              <Input id="fullName" autoComplete={NO_AUTOFILL} value={form.fullName} onChange={e => update("fullName", e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="email">{tc("email")}</Label><Input id="email" autoComplete={NO_AUTOFILL} type="email" value={form.email} onChange={e => update("email", e.target.value)} /><PortalEmailNotice portalAccessEnabled={Boolean(initialData?.portalAccessEnabled)} before={initialData?.email} after={form.email} /></div>
              <div><Label htmlFor="phone">{tc("phone")}</Label><Input id="phone" autoComplete={NO_AUTOFILL} value={form.phone} onChange={e => update("phone", e.target.value)} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="position">{tc("position")}</Label><Input id="position" value={form.position} onChange={e => update("position", e.target.value)} /></div>
              <div>
                <Label htmlFor="source">{tc("source")}</Label>
                <Select value={form.source} onChange={e => update("source", e.target.value)}>
                  <option value="">{tc("select")}</option>
                  <option value="website">{tc("website")}</option>
                  <option value="referral">{tc("referral")}</option>
                  <option value="cold_call">{tc("coldCall")}</option>
                  <option value="linkedin">{tc("linkedin")}</option>
                  <option value="event">{tc("event")}</option>
                  <option value="sms">SMS</option>
                  <option value="social">{tc("social")}</option>
                  <option value="other">{tc("other")}</option>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="companyId">{tc("company")}</Label>
              {lockedCompany ? (
                <p id="companyId" className="mt-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm font-medium">{lockedCompany.name}</p>
              ) : (
                <CompanyPicker
                  id="companyId"
                  orgId={orgId}
                  selected={company}
                  onSelect={setCompany}
                  text={companyText}
                  onTextChange={setCompanyText}
                  unlinkedHint={tcp("notChosen")}
                  allowCreate
                />
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="brand">{tc("brand")}</Label>
                <Input id="brand" value={form.brand} onChange={e => update("brand", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="category">{tc("category")}</Label>
                <Select value={form.category} onChange={e => update("category", e.target.value)}>
                  <option value="">{tc("select")}</option>
                  <option value="vip">{categoryLabel("vip")}</option>
                  <option value="regular">{categoryLabel("regular")}</option>
                  <option value="partner">{categoryLabel("partner")}</option>
                  <option value="prospect">{categoryLabel("prospect")}</option>
                  <option value="inactive">{categoryLabel("inactive")}</option>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="preferredLanguage">{tc("preferredLanguage") || "Preferred language"}</Label>
              <Select
                value={form.preferredLanguage}
                onChange={e => setForm(f => ({ ...f, preferredLanguage: e.target.value }))}
              >
                <option value="">{tc("useOrgDefault") || "Use org default"}</option>
                <option value="ru">Русский</option>
                <option value="en">English</option>
                <option value="az">Azərbaycan</option>
              </Select>
            </div>
            <OwnFieldsFormBlock form={own} disabled={saving} />
            <div className="flex items-center gap-2 pt-2 border-t">
              <input
                type="checkbox"
                id="portalAccess"
                checked={form.portalAccessEnabled}
                disabled={!mayOpenPortal}
                onChange={e => setForm(f => ({ ...f, portalAccessEnabled: e.target.checked }))}
                className="h-4 w-4 rounded border-input"
              />
              <Label htmlFor="portalAccess" className="text-sm font-normal cursor-pointer">
                {tc("portalAccess")}
                {!mayOpenPortal && <span className="ml-1 text-muted-foreground">— {t("portalAccessByAdmin")}</span>}
              </Label>
            </div>
          </div>
        </DialogContent>
        <DialogFooter>
          {own.worth.length > 0 ? (
            <OwnFieldsWorthButtons form={own} disabled={saving} onSave={() => void submit(true)} />
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
              <Button type="submit" disabled={saving}>{saving ? tc("saving") : isEdit ? tc("update") : tc("create")}</Button>
            </>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  )
}
