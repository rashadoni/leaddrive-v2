"use client"

import { useState, useEffect, useRef } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { formatSlaHours } from "@/lib/format-sla"
import { VoenField, type TaxpayerCardView } from "@/components/companies/voen-field"
import { BANK_FIELDS, type BankField } from "@/lib/companies/bank-requisites"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { OwnFieldsFormBlock, OwnFieldsWorthButtons, OwnFieldsWorthNotice, useOwnFieldsForm } from "@/components/custom-fields/own-fields-form"
import { readOwnFieldsSave } from "@/components/custom-fields/own-fields-panel"

interface CompanyFormData {
  name: string
  industry: string
  website: string
  phone: string
  email: string
  address: string
  city: string
  country: string
  status: string
  description: string
  slaPolicyId: string | null
  creditLimit: string
  creditCurrency: string
  voen: string
  director: string
  bankName: string
  bankCode: string
  bankSwift: string
  bankAccount: string
  bankVoen: string
  bankCorrAccount: string
}

interface SlaPolicyOption {
  id: string
  name: string
  priority: string
  resolutionHours: number
}

interface CompanyFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  initialData?: Partial<CompanyFormData> & {
    id?: string
    externalSource?: string | null
    /** Values of the organisation's own fields (src/lib/custom-fields/own-fields.ts). */
    customFields?: Record<string, unknown> | null
  }
  orgId?: string
}

export function CompanyForm({ open, onOpenChange, onSaved, initialData, orgId }: CompanyFormProps) {
  const t = useTranslations("forms")
  const tc = useTranslations("common")
  const tv = useTranslations("companyVoen")
  const tb = useTranslations("companyBank")
  const isEdit = !!initialData?.id
  // A company from an outside register (1C): its name, phone, city and address are edited there.
  const sourceLocked = Boolean(initialData?.externalSource)
  const [form, setForm] = useState<CompanyFormData>({
    name: initialData?.name || "",
    industry: initialData?.industry || "",
    website: initialData?.website || "",
    phone: initialData?.phone || "",
    email: initialData?.email || "",
    address: initialData?.address || "",
    city: initialData?.city || "",
    country: initialData?.country || "",
    status: initialData?.status || "prospect",
    description: initialData?.description || "",
    slaPolicyId: (initialData as any)?.slaPolicyId || null,
    creditLimit: (initialData as any)?.creditLimit != null ? String((initialData as any).creditLimit) : "",
    creditCurrency: (initialData as any)?.creditCurrency || "",
    voen: initialData?.voen || "",
    director: initialData?.director || "",
    ...bankForm(initialData),
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [slaPolicies, setSlaPolicies] = useState<SlaPolicyOption[]>([])
  const own = useOwnFieldsForm({
    open, api: "/api/v1/companies", recordId: initialData?.id, stored: initialData?.customFields, orgId, idPrefix: "company-form-own",
  })
  // A refusal and the question about an empty field are said at the top; the button that caused them is at the bottom.
  const noticeRef = useRef<HTMLDivElement>(null)
  const notice = error || own.worth.length > 0
  useEffect(() => { if (notice) noticeRef.current?.scrollIntoView?.({ block: "nearest" }) }, [notice])

  useEffect(() => {
    if (open) {
      setForm({
        name: initialData?.name || "",
        industry: initialData?.industry || "",
        website: initialData?.website || "",
        phone: initialData?.phone || "",
        email: initialData?.email || "",
        address: initialData?.address || "",
        city: initialData?.city || "",
        country: initialData?.country || "",
        status: initialData?.status || "prospect",
        description: initialData?.description || "",
        slaPolicyId: (initialData as any)?.slaPolicyId || null,
        creditLimit: (initialData as any)?.creditLimit != null ? String((initialData as any).creditLimit) : "",
        creditCurrency: (initialData as any)?.creditCurrency || "",
        voen: initialData?.voen || "",
        director: initialData?.director || "",
        ...bankForm(initialData),
      })
      setError("")
      // Fetch SLA policies
      fetch("/api/v1/sla-policies", {
        headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
      })
        .then(r => r.json())
        .then(json => {
          if (json.success) setSlaPolicies(json.data || [])
        })
        .catch(() => {})
    }
  }, [open, initialData])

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
      const url = isEdit ? `/api/v1/companies/${initialData!.id}` : "/api/v1/companies"
      const payload: any = { ...form, ...(checked.customFields ? { customFields: checked.customFields } : {}) }
      payload.creditLimit = form.creditLimit.trim() === "" ? null : Number(form.creditLimit)
      payload.creditCurrency = form.creditCurrency.trim() === "" ? null : form.creditCurrency.trim().toUpperCase()
      if (payload.creditLimit !== null && (isNaN(payload.creditLimit) || payload.creditLimit < 0)) {
        throw new Error(tc("invalidNumber") || "Invalid credit limit")
      }
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>),
        },
        body: JSON.stringify(payload),
      })
      const saved = await readOwnFieldsSave(res)
      if (!saved.ok) throw new Error(saved.problem ? own.refused(saved.problem) : saved.message || tc("errorUpdateFailed"))
      onSaved()
      onOpenChange(false)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const update = (key: keyof CompanyFormData, value: string) => setForm((f) => ({ ...f, [key]: value }))
  // The registry's card fills only what is still empty: what the user typed stays.
  const applyRegistryCard = (card: TaxpayerCardView) => setForm((f) => ({
    ...f,
    name: f.name.trim() ? f.name : card.name,
    address: f.address.trim() ? f.address : card.legalAddress || "",
    director: f.director.trim() ? f.director : card.director || "",
    country: f.country.trim() ? f.country : "Azərbaycan",
  }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{isEdit ? t("editCompany") : t("addCompany")}</DialogTitle>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <DialogContent>
          <div ref={noticeRef}>
            <OwnFieldsWorthNotice form={own} />
            {error && <div role="alert" className="text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded mb-3">{error}</div>}
          </div>
          <div className="grid gap-4">
            {sourceLocked ? <p className="text-xs text-muted-foreground">{t("sourceManaged")}</p> : null}
            <VoenField value={form.voen} onChange={(v) => update("voen", v)} companyId={initialData?.id} orgId={orgId} onApply={applyRegistryCard} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="name">{`${tc("name")} *`}</Label>
                <Input autoComplete={NO_AUTOFILL} id="name" value={form.name} onChange={(e) => update("name", e.target.value)} required disabled={sourceLocked} />
              </div>
              <div>
                <Label htmlFor="director">{tv("director")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="director" value={form.director} onChange={(e) => update("director", e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="industry">{tc("industry")}</Label>
                <Input id="industry" value={form.industry} onChange={(e) => update("industry", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="status">{tc("status")}</Label>
                <Select value={form.status} onChange={(e) => update("status", e.target.value)}>
                  <option value="prospect">Prospect</option>
                  <option value="active">{tc("active")}</option>
                  <option value="inactive">{tc("inactive")}</option>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="email">{tc("email")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="email" type="email" value={form.email} onChange={(e) => update("email", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="phone">{tc("phone")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="phone" value={form.phone} onChange={(e) => update("phone", e.target.value)} disabled={sourceLocked} />
              </div>
            </div>
            <div>
              <Label htmlFor="website">{tc("website")}</Label>
              <Input id="website" value={form.website} onChange={(e) => update("website", e.target.value)} placeholder="https://" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="city">{tc("city")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="city" value={form.city} onChange={(e) => update("city", e.target.value)} disabled={sourceLocked} />
              </div>
              <div>
                <Label htmlFor="country">{tc("country")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="country" value={form.country} onChange={(e) => update("country", e.target.value)} />
              </div>
            </div>
            <div>
              <Label htmlFor="address">{tc("address")}</Label>
              <Input autoComplete={NO_AUTOFILL} id="address" value={form.address} onChange={(e) => update("address", e.target.value)} disabled={sourceLocked} />
            </div>
            <fieldset className="grid gap-3 rounded-md border p-3" data-testid="company-bank-requisites">
              <legend className="px-1 text-sm font-medium">{tb("title")}</legend>
              <p className="text-xs text-muted-foreground">{tb("hint")}</p>
              <div className="grid grid-cols-2 gap-3">
                {BANK_FIELDS.map((field) => (
                  <div key={field}>
                    <Label htmlFor={field}>{tb(field)}</Label>
                    <Input autoComplete={NO_AUTOFILL} id={field} value={form[field]} onChange={(e) => update(field, e.target.value)} />
                  </div>
                ))}
              </div>
            </fieldset>
            <div>
              <Label htmlFor="slaPolicy">{t("slaPolicy")}</Label>
              <Select
                value={form.slaPolicyId || ""}
                onChange={(e) => setForm(f => ({ ...f, slaPolicyId: e.target.value || null }))}
              >
                <option value="">{t("defaultSla")}</option>
                {slaPolicies.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.priority} ({formatSlaHours(p.resolutionHours)})
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-[2fr_1fr] gap-3">
              <div>
                <Label htmlFor="creditLimit">{tc("creditLimit") || "Credit limit"}</Label>
                <Input
                  id="creditLimit" type="number" step="100" min="0"
                  value={form.creditLimit}
                  onChange={(e) => update("creditLimit", e.target.value)}
                  placeholder={tc("creditLimitPlaceholder") || "10000"}
                />
              </div>
              <div>
                <Label htmlFor="creditCurrency">{tc("currency") || "Currency"}</Label>
                <Select
                  value={form.creditCurrency}
                  onChange={(e) => update("creditCurrency", e.target.value)}
                >
                  <option value="">—</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="AZN">AZN</option>
                  <option value="RUB">RUB</option>
                  <option value="GBP">GBP</option>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="description">{tc("description")}</Label>
              <Textarea id="description" value={form.description} onChange={(e) => update("description", e.target.value)} rows={3} />
            </div>
            <OwnFieldsFormBlock form={own} disabled={saving} />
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

/** The bank fields of the form, from a company that may not have them yet. */
function bankForm(initial: Partial<Record<BankField, string | null>> | undefined): Record<BankField, string> {
  return Object.fromEntries(BANK_FIELDS.map((field) => [field, initial?.[field] || ""])) as Record<BankField, string>
}
