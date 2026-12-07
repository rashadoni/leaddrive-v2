"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Archive, CircleAlert, Loader2, Send, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint, HintValue } from "@/components/hint"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { isFullPhone, PhoneInput } from "@/components/ui/phone-input"
import { MtmOrganizationPicker, type MtmOrganizationOption } from "@/components/mtm/organization-picker"
import { Textarea } from "@/components/ui/textarea"

export type EditableMtmWorkplace = {
  id: string
  customerId?: string
  jobTitle: string | null
  department: string | null
  room: string | null
  phone: string | null
  isPrimary: boolean
  startedOn: string | null
  endedOn: string | null
  updatedAt: string
  customer: {
    id: string
    code: string | null
    name: string
    address: string | null
    city: string | null
    district: string | null
  }
}

type FormState = {
  jobTitle: string
  department: string
  room: string
  phone: string
  isPrimary: boolean
  startedOn: string
  endedOn: string
}

function dateValue(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : ""
}

function formFromWorkplace(workplace: EditableMtmWorkplace | null): FormState {
  return {
    jobTitle: workplace?.jobTitle ?? "",
    department: workplace?.department ?? "",
    room: workplace?.room ?? "",
    phone: workplace?.phone ?? "",
    isPrimary: workplace?.isPrimary ?? false,
    startedOn: dateValue(workplace?.startedOn),
    endedOn: dateValue(workplace?.endedOn),
  }
}

function operationKey(prefix: string): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === "function") return `${prefix}-${cryptoApi.randomUUID()}`
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function MtmContactWorkplaceDialog({
  open,
  onOpenChange,
  contactId,
  contactUpdatedAt,
  workplace,
  canManage,
  canRequestChanges,
  orgId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  contactId: string
  contactUpdatedAt: string
  workplace: EditableMtmWorkplace | null
  canManage: boolean
  canRequestChanges: boolean
  orgId?: string
  onSaved: () => Promise<void> | void
}) {
  const t = useTranslations("mtmContactWorkplace")
  const initialForm = useMemo(() => formFromWorkplace(workplace), [workplace])
  const [form, setForm] = useState<FormState>(initialForm)
  const [reason, setReason] = useState("")
  const [organization, setOrganization] = useState<MtmOrganizationOption | null>(workplace?.customer ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const submission = useRef<{ body: string; key: string } | null>(null)
  const requestMode = !canManage && canRequestChanges

  const headers = useMemo<Record<string, string>>(
    () => orgId ? { "x-organization-id": orgId } : {},
    [orgId],
  )

  useEffect(() => {
    if (!open) return
    setForm(initialForm)
    setOrganization(workplace?.customer ?? null)
    setReason("")
    setError("")
    setSaving(false)
    submission.current = null
  }, [initialForm, open, workplace])

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
    setError("")
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!organization) {
      setError(t("organizationRequired"))
      return
    }
    if (form.startedOn && form.endedOn && form.startedOn > form.endedOn) {
      setError(t("dateOrderError"))
      return
    }
    if (requestMode && reason.trim().length < 3) {
      setError(t("reasonRequired"))
      return
    }
    // A number written before the field took only «+» and digits is left as it was.
    if (form.phone.trim() && form.phone.trim() !== (workplace?.phone ?? "").trim() && !isFullPhone(form.phone)) {
      setError(t("phoneInvalid"))
      return
    }

    const payload = {
      ...(workplace ? { id: workplace.id, expectedUpdatedAt: workplace.updatedAt } : {}),
      customerId: organization.id,
      jobTitle: form.jobTitle.trim() || null,
      department: form.department.trim() || null,
      room: form.room.trim() || null,
      phone: form.phone.trim() || null,
      isPrimary: form.endedOn ? false : form.isPrimary,
      startedOn: form.startedOn || null,
      endedOn: form.endedOn || null,
    }

    setSaving(true)
    setError("")
    try {
      let url = `/api/v1/mtm/contacts/${contactId}/workplaces`
      let body: Record<string, unknown> = payload
      let method = "PUT"
      if (requestMode) {
        url = `/api/v1/mtm/contacts/${contactId}/change-requests`
        method = "POST"
        const stableBody = JSON.stringify({
          expectedContactUpdatedAt: contactUpdatedAt,
          kind: "WORKPLACE_UPSERT",
          payload,
          reason: reason.trim(),
        })
        if (!submission.current || submission.current.body !== stableBody) {
          submission.current = { body: stableBody, key: operationKey("workplace") }
        }
        body = {
          idempotencyKey: submission.current.key,
          expectedContactUpdatedAt: contactUpdatedAt,
          kind: "WORKPLACE_UPSERT",
          payload,
          reason: reason.trim(),
        }
      }

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      })
      const result = await response.json() as { error?: string; code?: string }
      if (!response.ok) {
        if (result.code === "MTM_WORKPLACE_CONFLICT" || result.code === "MTM_CONTACT_CONFLICT") {
          throw new Error(t("conflictError"))
        }
        if (result.code === "MTM_WORKPLACE_DUPLICATE") throw new Error(t("duplicateError"))
        throw new Error(result.error || t("saveError"))
      }

      await onSaved()
      onOpenChange(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t("saveError"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }} widthClassName="max-w-3xl" maxHeightClassName="max-h-[92vh]">
      <DialogHeader>
        <DialogTitle>{workplace ? t(requestMode ? "requestEditTitle" : "editTitle") : t(requestMode ? "requestAddTitle" : "addTitle")}</DialogTitle>
        <DialogDescription>{requestMode ? t("requestDescription") : t("manageDescription")}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit}>
        <DialogContent className="space-y-5">
          {error ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <CircleAlert className="mt-0.5 h-4 w-4 flex-none" />
              <span>{error}</span>
            </div>
          ) : null}

          <section className="grid gap-1.5">
            <Label id="workplace-organization-label" htmlFor="workplace-organization">{t("organization")} <span className="text-destructive" aria-hidden="true">*</span></Label>
            <MtmOrganizationPicker id="workplace-organization" labelId="workplace-organization-label" value={organization} onChange={(next) => { setOrganization(next); setError("") }} orgId={orgId} disabled={saving} />
          </section>

          <section className="grid gap-4 rounded-2xl border border-border p-4 sm:grid-cols-2">
            <div className="grid gap-1.5"><Label htmlFor="workplace-job-title">{t("jobTitle")}</Label><Input id="workplace-job-title" value={form.jobTitle} onChange={(event) => update("jobTitle", event.target.value)} maxLength={500} /></div>
            <div className="grid gap-1.5"><Label htmlFor="workplace-department">{t("department")}</Label><Input id="workplace-department" value={form.department} onChange={(event) => update("department", event.target.value)} maxLength={500} /></div>
            <div className="grid gap-1.5"><Label htmlFor="workplace-room">{t("room")}</Label><Input id="workplace-room" value={form.room} onChange={(event) => update("room", event.target.value)} maxLength={500} /></div>
            <div className="grid gap-1.5"><Label htmlFor="workplace-phone">{t("phone")}</Label><PhoneInput id="workplace-phone" value={form.phone} onValueChange={(phone) => update("phone", phone)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="workplace-started-on">{t("startedOn")}</Label><Input id="workplace-started-on" type="date" value={form.startedOn} onChange={(event) => update("startedOn", event.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="workplace-ended-on">{t("endedOn")}</Label><Input id="workplace-ended-on" type="date" value={form.endedOn} onChange={(event) => { update("endedOn", event.target.value); if (event.target.value) update("isPrimary", false) }} /></div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 text-sm font-medium sm:col-span-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.isPrimary} disabled={Boolean(form.endedOn)} onChange={(event) => update("isPrimary", event.target.checked)} />
              <HintValue text={form.endedOn ? t("hint.workplacePrimaryEnded") : t("hint.workplacePrimary")}>{t("primary")}</HintValue>
            </label>
          </section>

          {requestMode ? (
            <div className="grid gap-1.5">
              <Label htmlFor="workplace-reason">{t("reason")} <span className="text-destructive" aria-hidden="true">*</span></Label>
              <Textarea id="workplace-reason" value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={1000} required placeholder={t("reasonPlaceholder")} />
            </div>
          ) : null}
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
          <Hint wrap text={saving ? null : !canManage && !canRequestChanges ? t("hint.workplaceNoRight") : requestMode ? t("hint.workplaceSendRequest") : t("hint.workplaceSave")}>
            <Button type="submit" disabled={saving || (!canManage && !canRequestChanges)}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : requestMode ? <Send className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              {saving ? t("saving") : requestMode ? t("sendRequest") : t("save")}
            </Button>
          </Hint>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

export function MtmContactWorkplaceEndDialog({
  open,
  onOpenChange,
  contactId,
  contactUpdatedAt,
  workplace,
  endedOn,
  canManage,
  canRequestChanges,
  orgId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  contactId: string
  contactUpdatedAt: string
  workplace: EditableMtmWorkplace | null
  endedOn: string
  canManage: boolean
  canRequestChanges: boolean
  orgId?: string
  onSaved: () => Promise<void> | void
}) {
  const t = useTranslations("mtmContactWorkplace")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const submission = useRef<{ body: string; key: string } | null>(null)
  const requestMode = !canManage && canRequestChanges

  useEffect(() => {
    if (!open) return
    setReason("")
    setSaving(false)
    setError("")
    submission.current = null
  }, [open])

  const submit = async () => {
    if (!workplace) return
    if (requestMode && reason.trim().length < 3) {
      setError(t("reasonRequired"))
      return
    }
    setSaving(true)
    setError("")
    try {
      let url = `/api/v1/mtm/contacts/${contactId}/workplaces/${workplace.id}`
      let method = "DELETE"
      let body: Record<string, unknown> | undefined
      if (requestMode) {
        url = `/api/v1/mtm/contacts/${contactId}/change-requests`
        method = "POST"
        const stableBody = JSON.stringify({
          expectedContactUpdatedAt: contactUpdatedAt,
          kind: "WORKPLACE_END",
          payload: { workplaceId: workplace.id, endedOn },
          reason: reason.trim(),
        })
        if (!submission.current || submission.current.body !== stableBody) {
          submission.current = { body: stableBody, key: operationKey("workplace-end") }
        }
        body = {
          idempotencyKey: submission.current.key,
          expectedContactUpdatedAt: contactUpdatedAt,
          kind: "WORKPLACE_END",
          payload: { workplaceId: workplace.id, endedOn },
          reason: reason.trim(),
        }
      }
      const response = await fetch(url, {
        method,
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(orgId ? { "x-organization-id": orgId } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const result = await response.json() as { error?: string; code?: string }
      if (!response.ok) {
        if (result.code === "MTM_WORKPLACE_CONFLICT" || result.code === "MTM_CONTACT_CONFLICT") throw new Error(t("conflictError"))
        throw new Error(result.error || t("endError"))
      }
      await onSaved()
      onOpenChange(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t("endError"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogHeader>
        <DialogTitle>{requestMode ? t("requestEndTitle") : t("endTitle")}</DialogTitle>
        <DialogDescription>{t(requestMode ? "requestEndDescription" : "endDescription", { organization: workplace?.customer.name ?? "" })}</DialogDescription>
      </DialogHeader>
      <DialogContent className="space-y-4">
        {error ? <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="mt-0.5 h-4 w-4 flex-none" /><span>{error}</span></div> : null}
        <div className="rounded-xl border border-border bg-muted/35 p-4">
          <p className="font-medium">{workplace?.customer.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("endDate", { date: endedOn })}</p>
        </div>
        {requestMode ? (
          <div className="grid gap-1.5">
            <Label htmlFor="workplace-end-reason">{t("reason")} <span className="text-destructive" aria-hidden="true">*</span></Label>
            <Textarea id="workplace-end-reason" value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={1000} required placeholder={t("reasonPlaceholder")} />
          </div>
        ) : null}
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
        <Hint wrap text={saving || !workplace ? null : requestMode ? t("hint.workplaceEndRequest") : t("hint.workplaceEnd")}>
          <Button type="button" variant="destructive" disabled={saving || !workplace} onClick={() => void submit()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : requestMode ? <Send className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            {saving ? t("saving") : requestMode ? t("sendRequest") : t("endWorkplace")}
          </Button>
        </Hint>
      </DialogFooter>
    </Dialog>
  )
}
