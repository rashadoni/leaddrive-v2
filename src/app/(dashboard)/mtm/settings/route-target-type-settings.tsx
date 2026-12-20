"use client"

import { Hint } from "@/components/hint"
import { useState } from "react"
import { ArrowDown, ArrowUp, ChevronDown, Lightbulb, Lock, Pencil, Plus, Trash2 } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import {
  MTM_ROUTE_TARGET_AUDIENCES,
  MTM_ROUTE_TARGET_TYPE_ALL_CUSTOMERS,
  coerceMtmRouteTargetTypes,
  renameRouteTarget,
  routeTargetAudience,
  routeTargetAudiencePatch,
  routeTargetLabel,
  type MtmRouteTargetAudience,
  type MtmRouteTargetType,
} from "@/lib/mtm/route-target-types"
import { MtmWord } from "@/components/mtm/button-word"
import { MoreMenu } from "./more-menu"

type Language = keyof MtmRouteTargetType["labels"]
const LANGUAGES: readonly Language[] = ["az", "ru", "en"]

/**
 * The buttons a field agent picks clients with when building a route.
 *
 * This screen used to be five identical forms — «Тип 1», «Тип 2»… — each with
 * three name fields, a «data source», an «organization category» and an
 * «additional exact type», two screens tall before any other setting. Owner,
 * 2026-10-08: «это нельзя как-то интерактивнее сделать? переводы какие-то
 * непонятные и сама структура какая-то непонятная».
 *
 * Now it is what it configures: a short list of buttons beside the picker the
 * agent sees, drawn from the same rows. A row opens to its name and one
 * question — whom does it show. Nothing about what is stored has changed.
 */
export function RouteTargetTypeSettings({
  value,
  onChange,
}: {
  value: unknown
  onChange: (value: MtmRouteTargetType[]) => void
}) {
  const t = useTranslations("mtmSettingsPage")
  const viewerLocale = useLocale()
  const language: Language = viewerLocale === "az" || viewerLocale === "en" ? viewerLocale : "ru"
  const rows = Array.isArray(value) ? value as MtmRouteTargetType[] : coerceMtmRouteTargetTypes(value)
  const enabledCount = rows.filter((row) => row.enabled).length
  const [openId, setOpenId] = useState<string | null>(null)
  const [translationsOpen, setTranslationsOpen] = useState(false)
  const labelKeys = {
    az: "routeTargetLabelAZ",
    ru: "routeTargetLabelRU",
    en: "routeTargetLabelEN",
  } as const
  const audienceName = (audience: MtmRouteTargetAudience | "custom") => t(`routeTargetAudience_${audience}`)
  // The same words end a sentence in the row («Показывает: врачи») and stand
  // alone in the list of choices, where they start with a capital.
  const audienceChoice = (audience: MtmRouteTargetAudience | "custom") => {
    const name = audienceName(audience)
    return name.charAt(0).toLocaleUpperCase(viewerLocale) + name.slice(1)
  }

  function update(id: string, patch: Partial<MtmRouteTargetType>) {
    onChange(rows.map((row) => row.id === id ? { ...row, ...patch } : row))
  }

  function updateLabel(id: string, locale: "az" | "ru" | "en", label: string) {
    onChange(rows.map((row) => row.id === id
      ? { ...row, labels: locale === language ? renameRouteTarget(row.labels, locale, label) : { ...row.labels, [locale]: label } }
      : row))
  }

  function addRow() {
    const id = `custom-${Date.now().toString(36)}`
    onChange([...rows, {
      id,
      labels: { az: t("routeTargetNew"), ru: t("routeTargetNew"), en: t("routeTargetNew") },
      direction: "ORGANIZATION",
      objectType: "OTHER",
      organizationKind: null,
      enabled: true,
    }])
    setOpenId(id)
  }

  function moveRow(index: number, direction: -1 | 1) {
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= rows.length) return
    const next = [...rows]
    const [row] = next.splice(index, 1)
    next.splice(nextIndex, 0, row)
    onChange(next)
  }

  const shown = rows.filter((row) => row.enabled)

  return (
    <section aria-labelledby="route-target-types-title">
      {/* The panel around this block carries its title; here it is for a screen reader. */}
      <h2 id="route-target-types-title" className="sr-only">{t("routeTargetTitle")}</h2>
      <div className="mb-4 flex items-start gap-3 rounded-2xl border border-l-4 border-border border-l-orange-500 bg-card p-3 text-sm leading-relaxed" data-testid="route-target-now">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted"><Lightbulb className="h-4 w-4 text-orange-500" aria-hidden="true" /></span>
        <span>{t.rich("routeTargetNow", { count: shown.length, list: shown.map((row) => routeTargetLabel(row, language)).join(", "), b: (chunks) => <b className="font-semibold">{chunks}</b> })}</span>
      </div>

      {/* The list and what the agent sees stand side by side. */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0">
        <ul className="grid gap-2" data-testid="route-target-rows">
          {rows.map((row, index) => {
            // The unfiltered button is always there, always first and always on
            // (coerceMtmRouteTargetTypes): only its name is the organization's.
            const fixed = row.id === MTM_ROUTE_TARGET_TYPE_ALL_CUSTOMERS.id
            const lastEnabled = row.enabled && enabledCount === 1
            const audience = routeTargetAudience(row)
            const open = openId === row.id
            const name = routeTargetLabel(row, language)
            return (
              <li key={row.id} data-testid={`route-target-row-${row.id}`} className={cn("rounded-2xl bg-muted/50", open && "ring-2 ring-primary/30")}>
                {/* One worded action on the row — «Dəyiş» — and the order under «Daha çox». */}
                <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                  {fixed ? (
                    // The first button never moves: its slot says so.
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-card text-muted-foreground" title={t("routeTargetAlways")} data-testid="route-target-fixed-slot">
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  ) : (
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-card text-xs font-bold text-muted-foreground">{index + 1}</span>
                  )}
                  <span className={cn("min-w-0 flex-1 px-1", !row.enabled && "opacity-60")} data-testid="route-target-row-name">
                    <span className="block truncate text-sm font-semibold">{name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {t("routeTargetShows", { who: audienceName(audience) })}{row.organizationKind ? ` · ${row.organizationKind}` : ""}
                    </span>
                  </span>
                  <button data-crm-color-role="toggle"
                    type="button"
                    role="switch"
                    aria-checked={row.enabled}
                    aria-disabled={fixed || lastEnabled}
                    aria-label={t("routeTargetEnabled")}
                    title={fixed ? t("routeTargetAlways") : lastEnabled ? t("routeTargetLastEnabled") : undefined}
                    onClick={() => {
                      if (fixed || lastEnabled) return
                      update(row.id, { enabled: !row.enabled })
                    }}
                    className={cn(
                      "relative mx-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
                      row.enabled ? "bg-primary" : "bg-zinc-300 dark:bg-zinc-700",
                      (fixed || lastEnabled) && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <span className={cn("inline-block h-5 w-5 rounded-full bg-white transition-transform", row.enabled ? "translate-x-[22px]" : "translate-x-0.5")} />
                  </button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-9"
                    aria-expanded={open}
                    aria-label={t("routeTargetEdit", { name })}
                    onClick={() => { setOpenId(open ? null : row.id); setTranslationsOpen(false) }}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{open ? <MtmWord word="close" /> : t("evalQuestionEdit")}
                  </Button>
                  {fixed ? null : (
                    <MoreMenu
                      items={[
                        { key: "up", label: <MtmWord word="up" />, icon: <ArrowUp className="h-4 w-4" aria-hidden="true" />, ariaLabel: t("routeTargetMoveUp"), hint: t("hint.routeTargetMoveUp"), disabled: index <= 1, onSelect: () => moveRow(index, -1) },
                        { key: "down", label: <MtmWord word="down" />, icon: <ArrowDown className="h-4 w-4" aria-hidden="true" />, ariaLabel: t("routeTargetMoveDown"), hint: t("hint.routeTargetMoveDown"), disabled: index === rows.length - 1, onSelect: () => moveRow(index, 1) },
                        { key: "delete", label: t("routeTargetDelete"), icon: <Trash2 className="h-4 w-4" aria-hidden="true" />, danger: true, hint: t("hint.routeTargetDelete"), disabled: rows.length <= 1 || lastEnabled, onSelect: () => onChange(rows.filter((candidate) => candidate.id !== row.id)) },
                      ]}
                    />
                  )}
                </div>

                {open ? (
                  <div className="space-y-3 border-t border-border px-3 pb-3 pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-xs">
                        <span className="text-muted-foreground">{t("routeTargetName")}</span>
                        <Input value={row.labels[language]} maxLength={60} onChange={(event) => updateLabel(row.id, language, event.target.value)} />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-muted-foreground">{t("routeTargetAudience")}</span>
                        <Select
                          value={audience}
                          disabled={fixed}
                          onChange={(event) => update(row.id, routeTargetAudiencePatch(event.target.value as MtmRouteTargetAudience))}
                        >
                          {audience === "custom" ? <option value="custom" disabled>{audienceChoice("custom")}</option> : null}
                          {MTM_ROUTE_TARGET_AUDIENCES.map((option) => <option key={option} value={option}>{audienceChoice(option)}</option>)}
                        </Select>
                      </label>
                    </div>

                    {fixed ? (
                      <p className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("routeTargetAlways")}
                      </p>
                    ) : audience !== "doctors" ? (
                      <label className="block space-y-1 text-xs">
                        <span className="text-muted-foreground">{t("routeTargetKind")}</span>
                        <Input
                          value={row.organizationKind ?? ""}
                          maxLength={120}
                          placeholder={t("routeTargetKindPlaceholder")}
                          onChange={(event) => update(row.id, { organizationKind: event.target.value || null })}
                        />
                      </label>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-expanded={translationsOpen}
                        onClick={() => setTranslationsOpen((current) => !current)}
                        className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-primary"
                      >
                        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", translationsOpen && "rotate-180")} aria-hidden="true" />
                        {t("routeTargetOtherLanguages")}
                      </button>
                    </div>
                    {translationsOpen ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {LANGUAGES.filter((other) => other !== language).map((other) => (
                          <label key={other} className="space-y-1 text-xs">
                            <span className="text-muted-foreground">{t(labelKeys[other])}</span>
                            <Input value={row.labels[other]} maxLength={60} onChange={(event) => updateLabel(row.id, other, event.target.value)} />
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
        <Hint wrap text={t("hint.routeTargetAdd")}>
          <Button type="button" className="mt-3 min-h-10" onClick={addRow} disabled={rows.length >= 20}>
            <Plus className="h-4 w-4" />{t("routeTargetAdd")}
          </Button>
        </Hint>
        </div>

        {/* The picker as the agent's phone draws it, from the rows on the left:
            what is switched off is not here, and the order is the order. */}
        <aside className="rounded-[26px] bg-zinc-900 p-3 shadow-sm" aria-label={t("routeTargetPreviewTitle")} data-testid="route-target-preview">
          <p className="mb-2 text-center text-xs text-zinc-300">{t("routeTargetPreviewTitle")}</p>
          <div className="mx-auto w-full rounded-[18px] bg-zinc-50 p-3 dark:bg-zinc-800">
          <p className="mt-2 text-sm font-semibold">{t("routeTargetPreviewQuestion")}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {shown.map((row, index) => {
              const name = routeTargetLabel(row, language)
              return (
                <span
                  key={row.id}
                  className={cn(
                    "truncate rounded-xl border px-2 py-2 text-center text-xs font-medium",
                    index === 0 ? "border-primary bg-primary text-primary-foreground" : "border-zinc-300 bg-background dark:border-border",
                    // Pairs; an odd last button takes the whole row instead of half of it.
                    shown.length % 2 === 1 && index === shown.length - 1 && "col-span-2",
                  )}
                >
                  {name}
                </span>
              )
            })}
          </div>
          </div>
        </aside>
      </div>

      <details className="mt-4">
        <summary className="cursor-pointer list-none text-sm font-semibold text-primary">{t("wall.how")}</summary>
        <p className="mt-1 text-sm text-muted-foreground">{t("routeTargetHint")}</p>
      </details>
    </section>
  )
}
