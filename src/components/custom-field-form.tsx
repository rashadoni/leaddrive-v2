"use client"

import { useState, useEffect } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { OWN_FIELD_DESCRIPTION_MAX, OWN_MULTI_ENTITIES, requirementFlags, requirementOf, type OwnFieldRequirement } from "@/lib/custom-fields/own-fields"
import { fieldNameFromLabel } from "@/lib/list-columns"

interface CustomFieldFormData {
  fieldName: string
  fieldLabel: string
  entityType: string
  fieldType: string
  options: string
  /** How the field is filled: not asked for, worth filling (blue star), or required (red star). */
  requirement: OwnFieldRequirement
  /** Only an administrator changes the value; everyone else sees it locked. */
  adminOnly: boolean
  defaultValue: string
  /** «Зачем это поле»: shown under ⓘ beside the field and in the warning about an empty recommended one. */
  description: string
}

interface CustomFieldFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  initialData?: Partial<Omit<CustomFieldFormData, "requirement" | "description">> & {
    id?: string; options?: unknown; isRequired?: boolean; isRecommended?: boolean; description?: string | null
  }
  orgId?: string
  /** Fields already defined, so the name shown for integrations is the one the server will give. */
  existingFields?: readonly { entityType: string; fieldName: string }[]
  /** The entities this screen sets up (Sales: deal and lead; Settings: contact, company, task). The first is the default. */
  entities?: readonly string[]
}

const DEFAULT_ENTITIES = ["contact", "deal", "lead", "company"] as const

const ENTITY_LABEL_KEYS: Record<string, string> = {
  contact: "entityContact", deal: "entityDeal", lead: "entityLead", company: "entityCompany", task: "entityTask",
}

export function CustomFieldForm({
  open, onOpenChange, onSaved, initialData, orgId, existingFields = [], entities = DEFAULT_ENTITIES,
}: CustomFieldFormProps) {
  const tf = useTranslations("forms")
  const tc = useTranslations("common")
  const isEdit = !!initialData?.id
  const [form, setForm] = useState<CustomFieldFormData>({
    fieldName: "",
    fieldLabel: "",
    entityType: entities[0] ?? "contact",
    fieldType: "text",
    options: "",
    requirement: "optional",
    adminOnly: false,
    defaultValue: "",
    description: "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // The type the field has today: «several values» is reached from a one-choice list and left only back to it.
  const savedType = isEdit ? initialData?.fieldType || "text" : null
  const multiAllowed = (OWN_MULTI_ENTITIES as readonly string[]).includes(form.entityType)
  const typeOffered = (type: string): boolean => {
    if (type === "multiselect" && !multiAllowed) return false
    if (!savedType || savedType === type) return true
    if (savedType === "multiselect") return type === "select"
    if (type === "multiselect") return savedType === "select"
    return true
  }

  useEffect(() => {
    if (open) {
      const opts = initialData?.options
      const optionsStr = Array.isArray(opts) ? opts.join(", ") : (typeof opts === "string" ? opts : "")
      setForm({
        fieldName: initialData?.fieldName || "",
        fieldLabel: initialData?.fieldLabel || "",
        entityType: initialData?.entityType || entities[0] || "contact",
        fieldType: initialData?.fieldType || "text",
        options: optionsStr,
        requirement: requirementOf({ isRequired: initialData?.isRequired ?? false, isRecommended: initialData?.isRecommended ?? false }),
        adminOnly: initialData?.adminOnly ?? false,
        defaultValue: initialData?.defaultValue || "",
        description: initialData?.description || "",
      })
      setError("")
    }
  }, [open, initialData, entities])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError("")

    const optionsArray = form.options
      ? form.options.split(",").map((s) => s.trim()).filter(Boolean)
      : []

    try {
      const url = isEdit ? `/api/v1/custom-fields/${initialData!.id}` : "/api/v1/custom-fields"
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>),
        },
        body: JSON.stringify({
          // A new field's name for integrations is spelled by the server from the label; an existing one keeps its own.
          ...(isEdit ? { fieldName: form.fieldName } : {}),
          fieldLabel: form.fieldLabel,
          entityType: form.entityType,
          fieldType: form.fieldType,
          options: optionsArray,
          ...requirementFlags(form.requirement),
          adminOnly: form.adminOnly,
          defaultValue: form.defaultValue || undefined,
          description: form.description.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        // A change of type that would lose values is said in words, with how many records stand in the way.
        if (json.code === "SEVERAL_VALUES_HELD") throw new Error(tf("multiBackRefused", { count: json.count ?? 0 }))
        if (json.code === "TYPE_CHANGE_NOT_ALLOWED") throw new Error(tf("typeChangeRefused"))
        if (json.code === "MULTI_NOT_FOR_ENTITY") throw new Error(tf("multiNotForEntity"))
        throw new Error(json.error || "Failed to save")
      }
      onSaved()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : tc("error"))
    } finally {
      setSaving(false)
    }
  }

  const update = <K extends keyof CustomFieldFormData>(key: K, value: CustomFieldFormData[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{isEdit ? tf("editCustomField") : tf("newCustomField")}</DialogTitle>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <DialogContent>
          {error && <div className="text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded mb-3">{error}</div>}
          <div className="grid gap-4">
            <div>
              <Label htmlFor="fieldLabel">{tf("displayLabel")} *</Label>
              <Input id="fieldLabel" value={form.fieldLabel} onChange={(e) => update("fieldLabel", e.target.value)} required />
              <p className="mt-1 text-xs text-muted-foreground">{tf("displayLabelHint")}</p>
              {(isEdit ? form.fieldName : form.fieldLabel.trim()) && (
                <p className="mt-1 text-xs text-muted-foreground" data-field-api-name>
                  {tf("fieldApiName")}{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                    {isEdit ? form.fieldName : fieldNameFromLabel(form.fieldLabel, existingFields.filter((f) => f.entityType === form.entityType).map((f) => f.fieldName))}
                  </code>
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="entityType">{tf("entityType")}</Label>
                <Select value={form.entityType} onChange={(e) => {
                  const entityType = e.target.value
                  // Tasks have no «several values» field: a list stays a one-choice list there.
                  setForm((f) => ({
                    ...f,
                    entityType,
                    fieldType: f.fieldType === "multiselect" && !(OWN_MULTI_ENTITIES as readonly string[]).includes(entityType) ? "select" : f.fieldType,
                  }))
                }}>
                  {entities.map((entity) => (
                    <option key={entity} value={entity}>{ENTITY_LABEL_KEYS[entity] ? tf(ENTITY_LABEL_KEYS[entity]) : entity}</option>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{tf("entityTypeHint")}</p>
              </div>
              <div>
                <Label htmlFor="fieldType">{tf("fieldType")}</Label>
                <Select id="fieldType" value={form.fieldType} onChange={(e) => update("fieldType", e.target.value)}>
                  {([
                    ["text", "fieldTypeText"], ["number", "fieldTypeNumber"], ["date", "fieldTypeDate"],
                    ["select", "fieldTypeSelect"], ["multiselect", "fieldTypeMultiselect"],
                    ["boolean", "fieldTypeBoolean"], ["textarea", "fieldTypeTextarea"],
                  ] as const).filter(([type]) => typeOffered(type)).map(([type, key]) => (
                    <option key={type} value={type}>{tf(key)}</option>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-muted-foreground" data-field-type-hint>
                  {savedType === "select" && form.fieldType === "multiselect" ? tf("toMultiHint")
                    : savedType === "multiselect" && form.fieldType === "select" ? tf("toSelectHint")
                      : form.fieldType === "multiselect" ? tf("fieldTypeMultiselectHint")
                        : tf("fieldTypeHint")}
                </p>
              </div>
            </div>
            {(form.fieldType === "select" || form.fieldType === "multiselect") && (
              <div>
                <Label htmlFor="options">{tf("optionsCommaSeparated")}</Label>
                <Textarea
                  id="options"
                  value={form.options}
                  onChange={(e) => update("options", e.target.value)}
                  rows={3}
                  placeholder="Option 1, Option 2, Option 3"
                />
                <p className="mt-1 text-xs text-muted-foreground">{tf("optionsHint")}</p>
              </div>
            )}
            <div>
              <Label htmlFor="defaultValue">{tf("defaultValue")}</Label>
              <Input id="defaultValue" value={form.defaultValue} onChange={(e) => update("defaultValue", e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">{tf("defaultValueHint")}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="requirement">{tf("fillLevel")}</Label>
                <Select id="requirement" value={form.requirement} onChange={(e) => update("requirement", e.target.value as OwnFieldRequirement)}>
                  <option value="optional">{tf("fillOptional")}</option>
                  <option value="recommended">{tf("fillRecommended")}</option>
                  <option value="required">{tf("fillRequired")}</option>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{tf("fillLevelHint")}</p>
              </div>
              <div>
                <Label htmlFor="adminOnly">{tf("whoChanges")}</Label>
                <Select id="adminOnly" value={form.adminOnly ? "admin" : "everyone"} onChange={(e) => update("adminOnly", e.target.value === "admin")}>
                  <option value="everyone">{tf("whoChangesEveryone")}</option>
                  <option value="admin">{tf("whoChangesAdmin")}</option>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{tf("whoChangesHint")}</p>
              </div>
            </div>
            <div>
              <Label htmlFor="fieldDescription">{tf("fieldWhy")}</Label>
              <Textarea
                id="fieldDescription"
                value={form.description}
                maxLength={OWN_FIELD_DESCRIPTION_MAX}
                rows={2}
                onChange={(e) => update("description", e.target.value)}
                placeholder={tf("fieldWhyPlaceholder")}
              />
              <p className="mt-1 text-xs text-muted-foreground">{tf("fieldWhyHint")}</p>
            </div>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
          <Button type="submit" disabled={saving}>{saving ? tc("saving") : isEdit ? tc("update") : tc("create")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
