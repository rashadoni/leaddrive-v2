"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Hash } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { HelpButton } from "@/components/help/help-button"
import { readOwnFieldsAccess } from "@/components/custom-fields/own-fields-panel"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import {
  DEAL_CODE_DIGITS,
  DEAL_NAME_PARTS_MAX,
  DEAL_NAME_SEPARATORS,
  DEAL_NAME_STANDARD_PARTS,
  DEAL_NAMING_DEFAULT,
  formatDealCode,
  normalizeDealCodePrefix,
  ownNamePart,
  ownNamePartField,
  readDealNamingView,
  type DealNaming,
} from "@/lib/deals/deal-naming"

const SEPARATOR_KEYS = ["dash", "slash", "dot", "comma"] as const

/**
 * «Код и название сделки» — the administrator's one setting (src/lib/deals/deal-naming.ts):
 * two equal cards, the code and the name, and one «Сохранить». Nothing is written until it is
 * pressed; turning codes on gives every deal without one a code, oldest first.
 */
export function DealNamingSettings() {
  const t = useTranslations("dealNaming")
  const [saved, setSaved] = useState<DealNaming | null>(null)
  const [draft, setDraft] = useState<DealNaming>(DEAL_NAMING_DEFAULT)
  const [nextNumber, setNextNumber] = useState<number | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [ownFields, setOwnFields] = useState<OwnFieldDef[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const [namingRes, ownRes] = await Promise.all([fetch("/api/v1/deals/naming"), fetch("/api/v1/deals/own-fields")])
      const view = namingRes.ok ? readDealNamingView(await namingRes.json()) : null
      if (!view) { setLoadFailed(true); return }
      const naming: DealNaming = { code: view.code, name: view.name }
      setSaved(naming)
      setDraft(naming)
      setCanEdit(view.canEdit)
      // The next number, read back out of the code the server would give next.
      const digits = view.nextCode.replace(/^.*-/, "")
      setNextNumber(/^\d+$/.test(digits) ? Number(digits) : null)
      if (ownRes.ok) setOwnFields(readOwnFieldsAccess(await ownRes.json()).fields)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const partLabel = useCallback((part: string): string => {
    const field = ownNamePartField(part)
    if (field) return ownFields.find((def) => def.fieldName === field)?.fieldLabel ?? field
    return t(`part.${part}` as "part.company")
  }, [ownFields, t])

  const allParts = useMemo(
    () => [...DEAL_NAME_STANDARD_PARTS, ...ownFields.map((def) => ownNamePart(def.fieldName))],
    [ownFields],
  )
  const addable = allParts.filter((part) => !draft.name.parts.includes(part))
  const changed = saved !== null && JSON.stringify(saved) !== JSON.stringify(draft)
  const nameWithoutParts = draft.name.enabled && draft.name.parts.length === 0

  const setCode = (patch: Partial<DealNaming["code"]>) => setDraft((d) => ({ ...d, code: { ...d.code, ...patch } }))
  const setName = (patch: Partial<DealNaming["name"]>) => setDraft((d) => ({ ...d, name: { ...d.name, ...patch } }))
  const moveName = (index: number, by: -1 | 1) => {
    const parts = [...draft.name.parts]
    const to = index + by
    if (to < 0 || to >= parts.length) return
    ;[parts[index], parts[to]] = [parts[to], parts[index]]
    setName({ parts })
  }

  const save = async () => {
    if (nameWithoutParts) return
    setSaving(true)
    try {
      const res = await fetch("/api/v1/deals/naming", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        toast.error(json?.code === "ADMIN_ONLY" ? t("adminOnly") : t("saveFailed"))
        return
      }
      const coded = typeof json?.data?.coded === "number" ? json.data.coded : 0
      toast.success(coded > 0 ? t("savedCoded", { count: coded }) : t("saved"))
      await load()
    } catch {
      toast.error(t("saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const nextCode = nextNumber !== null ? formatDealCode(draft.code, nextNumber) : null
  const example = draft.name.parts.map(partLabel)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Hash className="h-6 w-6 text-primary" aria-hidden="true" />
            {t("title")}
            <HelpButton slug="deals" variant="label" />
          </h1>
          <p className="mt-0.5 max-w-[70ch] text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {canEdit && (
          <Button onClick={() => void save()} disabled={!changed || saving || nameWithoutParts} data-deal-naming-save>
            {saving ? t("saving") : t("save")}
          </Button>
        )}
      </div>

      {loadFailed && <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{t("loadFailed")}</p>}

      {saved && (
        <div className="grid items-stretch gap-4 lg:grid-cols-2">
          {/* ── The code ── */}
          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4" aria-labelledby="deal-code-heading" data-deal-code-settings>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="deal-code-heading" className="text-base font-semibold">{t("codeHeading")}</h2>
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("codeHeading")}>
                <Button type="button" size="sm" variant={draft.code.enabled ? "selected" : "outline"} aria-pressed={draft.code.enabled} disabled={!canEdit} onClick={() => setCode({ enabled: true })}>
                  {t("codeOn")}
                </Button>
                <Button type="button" size="sm" variant={!draft.code.enabled ? "selected" : "outline"} aria-pressed={!draft.code.enabled} disabled={!canEdit} onClick={() => setCode({ enabled: false })}>
                  {t("codeOff")}
                </Button>
              </div>
            </div>
            <div className={draft.code.enabled ? "flex flex-col gap-4" : "flex flex-col gap-4 opacity-50"}>
              <div className="flex flex-wrap gap-3">
                <div className="min-w-[140px] flex-1">
                  <Label htmlFor="deal-code-prefix">{t("prefix")}</Label>
                  <Input
                    id="deal-code-prefix"
                    value={draft.code.prefix}
                    placeholder="AZE"
                    maxLength={8}
                    disabled={!canEdit || !draft.code.enabled}
                    onChange={(e) => setCode({ prefix: normalizeDealCodePrefix(e.target.value) })}
                  />
                </div>
                <div className="min-w-[140px] flex-1">
                  <Label htmlFor="deal-code-digits">{t("digits")}</Label>
                  <Select
                    id="deal-code-digits"
                    value={String(draft.code.digits)}
                    disabled={!canEdit || !draft.code.enabled}
                    onChange={(e) => setCode({ digits: Number(e.target.value) })}
                  >
                    {DEAL_CODE_DIGITS.map((digits) => <option key={digits} value={digits}>{digits}</option>)}
                  </Select>
                </div>
              </div>
              <div className="rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5">
                <p className="text-xs text-muted-foreground">{t("nextCode")}</p>
                <p className="text-base font-bold tabular-nums tracking-wide" data-deal-next-code>
                  {draft.code.enabled ? nextCode ?? "—" : t("codeNotGiven")}
                </p>
              </div>
              <p className="text-sm text-muted-foreground">{t("codeRules")}</p>
            </div>
          </section>

          {/* ── The name ── */}
          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4" aria-labelledby="deal-name-heading" data-deal-name-settings>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="deal-name-heading" className="text-base font-semibold">{t("nameHeading")}</h2>
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("nameHeading")}>
                <Button type="button" size="sm" variant={draft.name.enabled ? "selected" : "outline"} aria-pressed={draft.name.enabled} disabled={!canEdit} onClick={() => setName({ enabled: true })}>
                  {t("nameAuto")}
                </Button>
                <Button type="button" size="sm" variant={!draft.name.enabled ? "selected" : "outline"} aria-pressed={!draft.name.enabled} disabled={!canEdit} onClick={() => setName({ enabled: false })}>
                  {t("nameManual")}
                </Button>
              </div>
            </div>
            <div className={draft.name.enabled ? "flex flex-col gap-4" : "flex flex-col gap-4 opacity-50"}>
              <ol className="flex flex-col" aria-label={t("partsLabel")} data-deal-name-parts>
                {draft.name.parts.map((part, index) => (
                  <li key={part} className="flex min-w-0 items-center gap-2 border-t border-border py-1.5 first:border-t-0">
                    <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 font-medium">
                      {partLabel(part)}
                      {ownNamePartField(part) && <span className="rounded bg-sky-50 px-1.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">{t("ownField")}</span>}
                    </span>
                    <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label={t("moveUp", { part: partLabel(part) })} disabled={!canEdit || !draft.name.enabled || index === 0} onClick={() => moveName(index, -1)}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label={t("moveDown", { part: partLabel(part) })} disabled={!canEdit || !draft.name.enabled || index === draft.name.parts.length - 1} onClick={() => moveName(index, 1)}>
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={!canEdit || !draft.name.enabled} onClick={() => setName({ parts: draft.name.parts.filter((p) => p !== part) })}>
                      {t("remove")}
                    </Button>
                  </li>
                ))}
                {draft.name.parts.length === 0 && <li className="py-1.5 text-sm text-muted-foreground">{t("noParts")}</li>}
              </ol>
              <div className="flex flex-wrap gap-3">
                <div className="min-w-[160px] flex-1">
                  <Label htmlFor="deal-name-add">{t("addPart")}</Label>
                  <Select
                    id="deal-name-add"
                    value=""
                    disabled={!canEdit || !draft.name.enabled || addable.length === 0 || draft.name.parts.length >= DEAL_NAME_PARTS_MAX}
                    onChange={(e) => { if (e.target.value) setName({ parts: [...draft.name.parts, e.target.value] }) }}
                  >
                    <option value="">{addable.length === 0 ? t("allPartsUsed") : t("choosePart")}</option>
                    {addable.map((part) => (
                      <option key={part} value={part}>{partLabel(part)}{ownNamePartField(part) ? ` (${t("ownField")})` : ""}</option>
                    ))}
                  </Select>
                </div>
                <div className="min-w-[160px] flex-1">
                  <Label htmlFor="deal-name-separator">{t("separator")}</Label>
                  <Select
                    id="deal-name-separator"
                    value={draft.name.separator}
                    disabled={!canEdit || !draft.name.enabled}
                    onChange={(e) => setName({ separator: e.target.value })}
                  >
                    {DEAL_NAME_SEPARATORS.map((separator, index) => (
                      <option key={separator} value={separator}>{t(`separators.${SEPARATOR_KEYS[index]}` as "separators.dash")}</option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5">
                <p className="text-xs text-muted-foreground">{t("example")}</p>
                <p className="break-words text-base font-bold" data-deal-name-example>
                  {example.join(draft.name.separator)}
                  {example.length > 0 && draft.name.separator}
                  <span className="font-semibold text-primary">{t("noteExample")}</span>
                </p>
              </div>
              {nameWithoutParts
                ? <p className="text-sm font-medium text-red-600 dark:text-red-400">{t("noPartsRefused")}</p>
                : <p className="text-sm text-muted-foreground">{t("nameRules")}</p>}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
