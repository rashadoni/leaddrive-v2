"use client"

/**
 * «Əlavə məlumat (vacib deyil)» of the client form — owner 2026-12-13, mockup «Давай»: the birthday, the
 * Instagram, where they heard of the business, the person they prefer, and the fields the business
 * invented itself. Closed until somebody wants it, so adding a client stays a name and a number.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { BirthdayInput, type BirthdayDraft } from "@/components/contacts/birthday-input"
import { OwnFieldInputs } from "@/components/custom-fields/own-field-inputs"
import type { OwnFieldsForm } from "@/components/custom-fields/own-fields-form"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { HEARD_FROM, type HeardFrom } from "@/lib/booking/client-details"
import { fieldNameFromLabel } from "@/lib/list-columns"
import { useBookingWords } from "./booking-words"

export interface ClientExtra {
  birthday: BirthdayDraft
  instagram: string
  heardFrom: HeardFrom | ""
  preferredHostUserId: string
}

const FIELD_TYPES = ["text", "number", "date", "boolean"] as const

/** What the organisation calls «the person they prefer»: its own word when it has one, a salon's otherwise. */
export function useFavouriteLabel(): string | null {
  const t = useTranslations("booking")
  const words = useBookingWords()
  if (words.host === null) return null
  return words.vocabulary.host ? t("clientsPreferredHost") : t("clientsFavouriteHost")
}

export function BookingClientExtra({ open, onToggle, value, onChange, hosts, own, problem, disabled }: {
  open: boolean
  onToggle: () => void
  value: ClientExtra
  onChange: (next: ClientExtra) => void
  hosts: { id: string; name: string }[]
  own: OwnFieldsForm
  problem: "birthday" | "instagram" | null
  disabled: boolean
}) {
  const t = useTranslations("booking")
  const favourite = useFavouriteLabel()
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <Button type="button" variant="ghost" size="sm" className="-ml-2" aria-expanded={open} aria-controls="booking-client-extra" onClick={onToggle}>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />{t("clientsExtra")}
      </Button>
      {open ? (
        <div id="booking-client-extra" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5" role="group" aria-labelledby="booking-client-birthday-label">
              <Label id="booking-client-birthday-label" htmlFor="booking-client-birthday-day">{t("clientsBirthday")}</Label>
              <BirthdayInput idPrefix="booking-client-birthday" value={value.birthday} problem={problem === "birthday"} disabled={disabled} onChange={(birthday) => onChange({ ...value, birthday })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="booking-client-instagram">{t("clientsInstagram")}</Label>
              <Input id="booking-client-instagram" placeholder="@" autoComplete={NO_AUTOFILL} disabled={disabled} aria-invalid={problem === "instagram"} className={problem === "instagram" ? "border-destructive" : ""} value={value.instagram} onChange={(event) => onChange({ ...value, instagram: event.target.value })} />
              {problem === "instagram" ? <p className="text-xs text-destructive" data-testid="field-problem">{t("clientsInstagramProblem")}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="booking-client-heard">{t("clientsHeard")}</Label>
              <Select id="booking-client-heard" disabled={disabled} value={value.heardFrom} onChange={(event) => onChange({ ...value, heardFrom: event.target.value as HeardFrom | "" })}>
                <option value="">{t("clientsNotChosen")}</option>
                {HEARD_FROM.map((item) => <option key={item} value={item}>{t(`clientsHeard_${item}`)}</option>)}
              </Select>
            </div>
            {favourite && hosts.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="booking-client-host">{favourite}</Label>
                <Select id="booking-client-host" disabled={disabled} value={value.preferredHostUserId} onChange={(event) => onChange({ ...value, preferredHostUserId: event.target.value })}>
                  <option value="">{t("clientsAnyHost")}</option>
                  {hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
                </Select>
              </div>
            ) : null}
          </div>
          {own.fields.length > 0 ? (
            <OwnFieldInputs defs={own.fields} draft={own.draft} onChange={own.change} mayChangeLocked={own.mayChangeLocked} disabled={disabled || !own.editable} problemField={own.problemField} idPrefix={own.idPrefix} />
          ) : null}
          {own.mayDefine ? <AddOwnField taken={own.fields.map((def) => def.fieldName)} onAdded={own.reload} /> : null}
        </div>
      ) : null}
    </div>
  )
}

/** A field of the business's own, made where it is missed: a name and a type, and it is in the form. */
function AddOwnField({ taken, onAdded }: { taken: string[]; onAdded: () => Promise<void> }) {
  const t = useTranslations("booking")
  const tf = useTranslations("forms")
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState("")
  const [type, setType] = useState<(typeof FIELD_TYPES)[number]>("text")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const typeLabel = { text: tf("fieldTypeText"), number: tf("fieldTypeNumber"), date: tf("fieldTypeDate"), boolean: tf("fieldTypeBoolean") }

  async function add() {
    const fieldLabel = label.trim()
    if (!fieldLabel || busy) return
    setBusy(true); setFailed(false)
    try {
      const response = await fetch("/api/v1/custom-fields", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entityType: "contact", fieldName: fieldNameFromLabel(fieldLabel, taken), fieldLabel, fieldType: type }),
      })
      if (!response.ok) { setFailed(true); return }
      await onAdded()
      setLabel(""); setType("text"); setOpen(false)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (!open) return <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><Plus aria-hidden="true" className="h-4 w-4" />{t("clientsOwnAdd")}</Button>
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border p-3" data-testid="booking-client-own-add">
      <p className="text-xs text-muted-foreground">{t("clientsOwnAddHint")}</p>
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
        <div className="space-y-1.5">
          <Label htmlFor="booking-own-name">{t("clientsOwnName")}</Label>
          {/* Enter adds the field, not saves the client around it. */}
          <Input id="booking-own-name" autoFocus maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add() } }} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="booking-own-type">{t("clientsOwnType")}</Label>
          <Select id="booking-own-type" value={type} onChange={(event) => setType(event.target.value as typeof type)}>
            {FIELD_TYPES.map((item) => <option key={item} value={item}>{typeLabel[item]}</option>)}
          </Select>
        </div>
        <Button type="button" variant="outline" disabled={busy || !label.trim()} onClick={() => void add()}>{t("clientsOwnCreate")}</Button>
      </div>
      {failed ? <p role="alert" className="text-xs text-destructive">{t("clientsOwnFailed")}</p> : null}
    </div>
  )
}
