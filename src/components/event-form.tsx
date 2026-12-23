"use client"

import { useState, useEffect } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  CalendarDays, Users, Globe, MapPin, DollarSign, X, Plus,
  Presentation, Video, Wrench, Coffee, Building2, HelpCircle,
} from "lucide-react"
import { getCurrencySymbol } from "@/lib/currency"
import type { EventRecord } from "@/components/events/event-types"
import { eventMoment } from "@/components/events/event-format"
import { fromDateTimeInput, toDateTimeInput } from "@/lib/events/event-time"

const EMPTY = {
  name: "", description: "", type: "conference", status: "planned",
  startDate: "", endDate: "", location: "", isOnline: false,
  meetingUrl: "", budget: "" as string | number, expectedRevenue: "" as string | number,
  actualCost: "" as string | number, actualRevenue: "" as string | number,
  maxParticipants: "" as string | number, tags: [] as string[],
}

/** «zoom.us/j/1» is what people paste; the letter needs a whole address. */
function wholeUrl(value: string): string {
  const url = value.trim()
  return !url || /^https?:\/\//i.test(url) ? url : `https://${url}`
}

/** The refusals of the dates, worded on the step where the dates are. */
const DATE_REFUSALS: Record<string, string> = { START_INVALID: "startInvalid", END_INVALID: "endInvalid", END_BEFORE_START: "endBeforeStart" }

const TYPE_OPTIONS = [
  { value: "conference", icon: Presentation, color: "bg-blue-100 text-blue-600 border-blue-300" },
  { value: "webinar", icon: Video, color: "bg-violet-100 text-violet-600 border-violet-300" },
  { value: "workshop", icon: Wrench, color: "bg-amber-100 text-amber-600 border-amber-300" },
  { value: "meetup", icon: Coffee, color: "bg-green-100 text-green-600 border-green-300" },
  { value: "exhibition", icon: Building2, color: "bg-pink-100 text-pink-600 border-pink-300" },
  { value: "other", icon: HelpCircle, color: "bg-muted text-muted-foreground border-border" },
]

interface EventFormProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSaved: () => void
  orgId?: string
  initialData?: EventRecord
}

export function EventForm({ open, onOpenChange, onSaved, orgId, initialData }: EventFormProps) {
  const tf = useTranslations("forms")
  const tc = useTranslations("common")
  const t = useTranslations("events")
  const locale = useLocale()
  const isEdit = !!initialData?.id
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [step, setStep] = useState(1) // 1=basic, 2=location, 3=financial
  const [tagInput, setTagInput] = useState("")
  const [form, setForm] = useState(EMPTY)

  useEffect(() => {
    // An amount nobody wrote stays an empty field, not a zero to be erased first.
    setForm(initialData ? {
      name: initialData.name || "",
      description: initialData.description || "",
      type: initialData.type || "conference",
      status: initialData.status || "planned",
      startDate: toDateTimeInput(initialData.startDate),
      endDate: toDateTimeInput(initialData.endDate),
      location: initialData.location || "",
      isOnline: initialData.isOnline || false,
      meetingUrl: initialData.meetingUrl || "",
      budget: initialData.budget || "",
      expectedRevenue: initialData.expectedRevenue || "",
      actualCost: initialData.actualCost || "",
      actualRevenue: initialData.actualRevenue || "",
      maxParticipants: initialData.maxParticipants || "",
      tags: initialData.tags || [],
    } : EMPTY)
    setStep(1)
    setError("")
  }, [initialData, open])

  const refuse = (text: string, onStep: number) => {
    setStep(onStep)
    setError(text)
  }

  const handleSubmit = async () => {
    if (!form.name.trim()) return refuse(t("form.nameRequired"), 1)
    if (!form.startDate) return refuse(t("form.startRequired"), 2)
    setSaving(true)
    setError("")

    try {
      const url = isEdit ? `/api/v1/events/${initialData.id}` : "/api/v1/events"
      const { actualCost, actualRevenue, ...rest } = form
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify({
          ...rest,
          // The moment itself: the field shows this person's own clock, the server keeps the instant.
          startDate: fromDateTimeInput(form.startDate),
          endDate: fromDateTimeInput(form.endDate) || null,
          meetingUrl: wholeUrl(form.meetingUrl),
          budget: Number(form.budget) || 0,
          expectedRevenue: Number(form.expectedRevenue) || 0,
          // Empty — no limit.
          maxParticipants: Number(form.maxParticipants) || null,
          ...(isEdit ? { actualCost: Number(actualCost) || 0, actualRevenue: Number(actualRevenue) || 0 } : {}),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        const dates = DATE_REFUSALS[json?.code]
        if (dates) refuse(t(`form.${dates}`), 2)
        else setError(t("saveFailed"))
        return
      }
      onOpenChange(false)
      onSaved()
    } catch {
      setError(t("networkError"))
    } finally { setSaving(false) }
  }

  const set = (key: keyof typeof EMPTY, value: string | boolean | string[]) => setForm(f => ({ ...f, [key]: value }))

  const addTag = () => {
    const tag = tagInput.trim()
    if (tag && !form.tags.includes(tag)) {
      set("tags", [...form.tags, tag])
    }
    setTagInput("")
  }

  const removeTag = (tag: string) => set("tags", form.tags.filter(t => t !== tag))

  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-primary" />
          {isEdit ? tf("editEvent") : tf("newEvent")}
        </DialogTitle>
      </DialogHeader>
      <DialogContent>
        {/* Step indicator */}
        <div className="flex gap-1 mb-2">
          {[
            { n: 1, label: t("stepBasicInfo") },
            { n: 2, label: t("stepLocationTime") },
            { n: 3, label: t("stepBudgetTags") },
          ].map(s => (
            <button
              key={s.n}
              onClick={() => setStep(s.n)}
              className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-all ${
                step === s.n ? "crm-choice-selected " : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          {/* Step 1: Basic Info */}
          {step === 1 && (
            <>
              <div>
                <Label htmlFor="event-name">{t("eventName")} *</Label>
                <Input value={form.name} onChange={e => set("name", e.target.value)} placeholder={t("form.namePlaceholder")} id="event-name" className="mt-1" />
              </div>

              <div>
                <Label>{tc("description")}</Label>
                <Textarea value={form.description} onChange={e => set("description", e.target.value)} rows={3} placeholder={t("descriptionPlaceholder")} className="mt-1" />
              </div>

              <div>
                <Label className="mb-2 block">{tc("type")}</Label>
                <div className="grid grid-cols-3 gap-2">
                  {TYPE_OPTIONS.map(opt => {
                    const Icon = opt.icon
                    const active = form.type === opt.value
                    const labelKey = `type${opt.value.charAt(0).toUpperCase() + opt.value.slice(1)}`
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => set("type", opt.value)}
                        className={`flex items-center gap-2 p-2.5 rounded-lg border-2 transition-all text-sm font-medium ${
                          active ? `${opt.color} border-current shadow-sm` : "border-transparent bg-muted/50 text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        {t(labelKey)}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <Label>{tc("status")}</Label>
                <select className="w-full h-9 border border-input rounded-md px-3 text-sm mt-1" value={form.status} onChange={e => set("status", e.target.value)}>
                  <option value="planned">{t("statusPlanned")}</option>
                  <option value="registration_open">{t("statusRegistrationOpen")}</option>
                  <option value="in_progress">{t("statusInProgress")}</option>
                  <option value="completed">{t("statusCompleted")}</option>
                  <option value="cancelled">{t("statusCancelled")}</option>
                </select>
              </div>
            </>
          )}

          {/* Step 2: Location & Time */}
          {step === 2 && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="event-start">{tc("startDate")} *</Label>
                  <Input id="event-start" type="datetime-local" value={form.startDate} onChange={e => set("startDate", e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="event-end">{tc("endDate")}</Label>
                  <Input id="event-end" type="datetime-local" value={form.endDate} onChange={e => set("endDate", e.target.value)} className="mt-1" />
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                  <input type="checkbox" checked={form.isOnline} onChange={e => set("isOnline", e.target.checked)} className="rounded" />
                  <Globe className="h-4 w-4 text-blue-500" />
                  {t("onlineEvent")}
                </label>
              </div>

              {form.isOnline && (
                <div>
                  <Label>{t("meetingUrl")}</Label>
                  <Input value={form.meetingUrl} onChange={e => set("meetingUrl", e.target.value)} placeholder="https://zoom.us/j/..." className="mt-1" />
                </div>
              )}

              <div>
                <Label className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {t("location")}</Label>
                <Input value={form.location} onChange={e => set("location", e.target.value)} placeholder={t("locationPlaceholder")} className="mt-1" />
              </div>

              <div>
                <Label className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {t("form.seats")}</Label>
                <Input type="number" min={1} value={form.maxParticipants} onChange={e => set("maxParticipants", e.target.value)} placeholder={t("form.unlimited")} className="mt-1" />
              </div>
            </>
          )}

          {/* Step 3: Budget & Tags */}
          {step === 3 && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="flex items-center gap-1"><DollarSign className="h-3.5 w-3.5" /> {t("budget")} ({getCurrencySymbol()})</Label>
                  <Input type="number" min={0} placeholder="0" value={form.budget} onChange={e => set("budget", e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label>{t("expectedRevenue")} ({getCurrencySymbol()})</Label>
                  <Input type="number" min={0} placeholder="0" value={form.expectedRevenue} onChange={e => set("expectedRevenue", e.target.value)} className="mt-1" />
                </div>
              </div>

              {/* Known only once the event is over; the report counts from them. */}
              {isEdit && (
                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="event-actual-cost">{t("form.actualCost")} ({getCurrencySymbol()})</Label>
                      <Input id="event-actual-cost" type="number" min={0} placeholder="0" value={form.actualCost} onChange={e => set("actualCost", e.target.value)} className="mt-1" />
                    </div>
                    <div>
                      <Label htmlFor="event-actual-revenue">{t("form.actualRevenue")} ({getCurrencySymbol()})</Label>
                      <Input id="event-actual-revenue" type="number" min={0} placeholder="0" value={form.actualRevenue} onChange={e => set("actualRevenue", e.target.value)} className="mt-1" />
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{t("form.actualHint")}</p>
                </div>
              )}

              <div>
                <Label>{tc("tags")}</Label>
                <div className="flex gap-2 mt-1">
                  <Input
                    value={tagInput}
                    onChange={e => setTagInput(e.target.value)}
                    placeholder={t("addTag")}
                    onKeyDown={e => e.key === "Enter" && (e.preventDefault(), addTag())}
                    className="flex-1"
                  />
                  <Button type="button" variant="outline" size="icon" onClick={addTag}><Plus className="h-4 w-4" /></Button>
                </div>
                {form.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {form.tags.map(tag => (
                      <Badge key={tag} variant="secondary" className="gap-1 pr-1">
                        {tag}
                        <button onClick={() => removeTag(tag)} className="hover:text-red-500"><X className="h-3 w-3" /></button>
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              {/* Preview summary */}
              <div className="p-3 rounded-lg bg-muted/50 space-y-1 text-sm">
                <p className="font-medium text-xs text-muted-foreground uppercase">{t("summary")}</p>
                <p><strong>{form.name || t("untitled")}</strong> — {TYPE_OPTIONS.find(opt => opt.value === form.type) && t(`type${form.type.charAt(0).toUpperCase() + form.type.slice(1)}`)}</p>
                {form.startDate && <p className="text-muted-foreground">{eventMoment(form.startDate, locale)}</p>}
                {form.location && <p className="text-muted-foreground"><MapPin className="h-3 w-3 inline mr-1" />{form.location}</p>}
                {form.isOnline && <p className="text-muted-foreground"><Globe className="h-3 w-3 inline mr-1" />{t("online")}</p>}
              </div>
            </>
          )}

          {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}

          <div className="flex justify-between">
            <div>
              {step > 1 && <Button variant="outline" onClick={() => setStep(s => s - 1)}>{tc("back")}</Button>}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
              {step < 3 && <Button variant={isEdit ? "outline" : "default"} onClick={() => setStep(s => s + 1)}>{tc("next")}</Button>}
              {(isEdit || step === 3) && (
                <Button onClick={handleSubmit} disabled={saving}>{saving ? tc("saving") : isEdit ? tc("save") : tc("create")}</Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
