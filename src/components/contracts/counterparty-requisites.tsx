"use client"

/**
 * «Реквизиты» of a company in «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»):
 * what the next contract takes from the company — name, VÖEN, address, director, phone, e-mail, bank — and the place
 * to change them. Before this, a new bank or director could be written only by starting the next contract.
 *
 * «Сверить с налоговой» asks the VÖEN register (the wizard's own lookup) and shows where our card says otherwise:
 * name, legal address, director. The register knows no bank. «Взять» puts the register's value into the form; nothing
 * is saved until «Сохранить реквизиты». A signed contract keeps what it was signed with.
 *
 * The fields the role may not change (field permissions, or a register outside the CRM owns them) come from the
 * server as `locked` and stand closed with a lock.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Lock, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { RequisitesFromFileSheet } from "@/components/contracts/requisites-from-file"
import type { ReadValues } from "@/lib/clm/requisites-read"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

type Translate = (key: string, values?: Record<string, string | number>) => string

export const COMPANY_REQUISITE_FIELDS = [
  "name", "voen", "director", "address", "phone", "email",
  "bankName", "bankCode", "bankAccount", "bankSwift", "bankVoen", "bankCorrAccount",
] as const
type Field = (typeof COMPANY_REQUISITE_FIELDS)[number]
type Values = Record<Field, string>

/** The fields that take the whole row of the form. */
const WIDE: readonly Field[] = ["name", "address", "bankAccount", "bankCorrAccount"]
const MONO: readonly Field[] = ["voen", "bankCode", "bankAccount", "bankSwift", "bankVoen", "bankCorrAccount"]
/** What the register can say, and our field it is compared with. */
const REGISTER_FIELDS = [
  { field: "name", from: "name" },
  { field: "address", from: "legalAddress" },
  { field: "director", from: "director" },
] as const

interface Loaded {
  values: Values
  canEdit: boolean
  locked: Field[]
  fromRegister: boolean
}

type Check =
  | { state: "idle" }
  | { state: "asking" }
  | { state: "done"; register: Partial<Record<"name" | "legalAddress" | "director", string | null>> }
  | { state: "problem"; message: string }

const valuesOf = (company: Record<string, unknown> | null | undefined): Values =>
  Object.fromEntries(COMPANY_REQUISITE_FIELDS.map((field) => [field, typeof company?.[field] === "string" ? (company[field] as string) : ""])) as Values

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase() === (b ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase()

export function CounterpartyRequisites({
  companyId,
  editing,
  onEditingChange,
  onSaved,
}: {
  companyId: string
  editing: boolean
  onEditingChange: (editing: boolean) => void
  /** The name may have changed: the card's title reads it again. */
  onSaved?: (name: string) => void
}) {
  const t = useTranslations("counterparties") as unknown as Translate
  const [loaded, setLoaded] = useState<Loaded | "loading" | "failed">("loading")
  const [form, setForm] = useState<Values | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [check, setCheck] = useState<Check>({ state: "idle" })
  const [version, setVersion] = useState(0)
  const [fileOpen, setFileOpen] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/v1/contracts/counterparties/companies/${encodeURIComponent(companyId)}`)
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => null) }))
      .catch(() => ({ ok: false, json: null }))
      .then(({ ok, json }) => {
        if (!alive) return
        if (!ok || !json?.success) return setLoaded("failed")
        setLoaded({
          values: valuesOf(json.data.company),
          canEdit: json.data.canEdit === true,
          locked: Array.isArray(json.data.locked) ? json.data.locked : [],
          fromRegister: json.data.fromRegister === true,
        })
      })
    return () => { alive = false }
  }, [companyId, version])

  // Opening the form starts from what is saved; closing it drops what was typed. Adjusted while rendering, as React
  // advises for state that follows a prop: a value taken from the register opens the form with it already in.
  const [seen, setSeen] = useState({ editing, loaded })
  if (seen.editing !== editing || seen.loaded !== loaded) {
    setSeen({ editing, loaded })
    if (loaded !== "loading" && loaded !== "failed") {
      setForm((current) => (editing ? (current ?? { ...loaded.values }) : null))
      if (!editing) setError(null)
    }
  }

  if (loaded === "loading") return <div className="flex justify-center py-6 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
  if (loaded === "failed") return <p className="text-sm text-muted-foreground">{t("requisitesFailed")}</p>

  const label = (field: Field) => t(`field_${field}`)
  const isLocked = (field: Field) => loaded.locked.includes(field)
  const shown = form ?? loaded.values

  const askRegister = async () => {
    const voen = shown.voen.replace(/\D/g, "")
    if (voen.length !== 10) return setCheck({ state: "problem", message: t("checkNoVoen") })
    setCheck({ state: "asking" })
    const res = await fetch("/api/v1/contracts/wizard/registry-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voen }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (res?.ok && json?.data?.card) return setCheck({ state: "done", register: json.data.card })
    const code = json?.code
    setCheck({ state: "problem", message: code === "NOT_FOUND" ? t("checkNotFound") : code === "INVALID_VOEN" ? t("checkNoVoen") : t("checkUnavailable") })
  }

  const take = (field: Field, value: string) => {
    if (!editing) onEditingChange(true)
    setForm((current) => ({ ...(current ?? loaded.values), [field]: value }))
  }

  // «Реквизиты из файла» (owner 2026-12-04): the ticked values open the form with them in; «Сохранить» saves them.
  const takeFromFile = (values: ReadValues) => {
    if (!editing) onEditingChange(true)
    setForm((current) => {
      const next = { ...(current ?? loaded.values) }
      for (const field of COMPANY_REQUISITE_FIELDS) if (values[field] !== undefined && !isLocked(field)) next[field] = values[field] as string
      return next
    })
  }

  const save = async () => {
    if (!form) return
    const changed = Object.fromEntries(COMPANY_REQUISITE_FIELDS.filter((field) => !isLocked(field) && form[field] !== loaded.values[field]).map((field) => [field, form[field]]))
    if (Object.keys(changed).length === 0) return onEditingChange(false)
    setSaving(true)
    setError(null)
    const res = await fetch(`/api/v1/contracts/counterparties/companies/${encodeURIComponent(companyId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changed),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    setSaving(false)
    if (!res?.ok || !json?.success) {
      const fields = Array.isArray(json?.fields) ? (json.fields as Field[]).map(label).join(", ") : ""
      setError(
        json?.code === "INVALID_VOEN" ? t("errVoen")
          : json?.code === "FIELD_LOCKED" ? t("errLocked", { fields })
            : json?.code === "SOURCE_MANAGED" ? t("errSource", { fields })
              : t("saveFailed"),
      )
      return
    }
    toast.success(t("saved"))
    onEditingChange(false)
    setCheck({ state: "idle" })
    setVersion((v) => v + 1)
    if (changed.name) onSaved?.(changed.name)
  }

  const registerPanel = check.state === "idle" ? null : (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3" data-testid="requisites-register">
      <div className="text-sm font-bold">{t("checkTitle")}</div>
      {check.state === "asking" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("checking")}</p>}
      {check.state === "problem" && <p className="text-sm text-muted-foreground" data-testid="requisites-register-problem">{check.message}</p>}
      {check.state === "done" && (
        <div className="divide-y text-sm">
          {REGISTER_FIELDS.map(({ field, from }) => {
            const theirs = check.register[from] ?? null
            const ours = shown[field]
            const equal = !theirs || same(ours, theirs)
            return (
              <div key={field} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-2 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)_auto]" data-testid={`requisites-register-${field}`}>
                <span className="col-span-2 font-semibold text-muted-foreground sm:col-span-1">{label(field)}</span>
                <span className={cn("min-w-0 break-words", !equal && "text-muted-foreground line-through")}>{ours || "—"}</span>
                <span className="min-w-0 break-words font-semibold sm:col-start-3">{theirs ?? "—"}</span>
                <span className="row-start-2 self-center justify-self-end sm:col-start-4 sm:row-start-1">
                  {!theirs ? (
                    <span className="text-xs text-muted-foreground">{t("checkUnknown")}</span>
                  ) : equal ? (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{t("checkSame")}</span>
                  ) : loaded.canEdit && !isLocked(field) ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => take(field, theirs)} data-testid={`requisites-take-${field}`}>{t("checkTake")}</Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t("checkDiffers")}</span>
                  )}
                </span>
              </div>
            )
          })}
          <p className="pt-2 text-xs text-muted-foreground">{t("checkBank")}</p>
        </div>
      )}
    </div>
  )

  return (
    <div className="space-y-3" data-testid="counterparty-requisites">
      {editing && form ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {COMPANY_REQUISITE_FIELDS.map((field) => (
            <div key={field} className={cn("min-w-0 space-y-1", WIDE.includes(field) && "sm:col-span-2")}>
              <Label htmlFor={`req-${field}`} className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                {label(field)}
                {isLocked(field) && <Lock className="h-3 w-3" aria-label={t("lockedField")} />}
              </Label>
              <Input autoComplete={NO_AUTOFILL}
                id={`req-${field}`}
                value={form[field]}
                disabled={isLocked(field)}
                onChange={(event) => setForm((current) => current && { ...current, [field]: event.target.value })}
                className={cn(MONO.includes(field) && "font-mono", form[field] !== loaded.values[field] && "border-primary")}
                data-testid={`requisites-input-${field}`}
              />
            </div>
          ))}
        </div>
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          {COMPANY_REQUISITE_FIELDS.map((field) => (
            <div key={field} className="contents">
              <dt className="text-muted-foreground">{label(field)}</dt>
              <dd className={cn("min-w-0 break-words font-medium", MONO.includes(field) && "font-mono", !loaded.values[field] && "text-muted-foreground")} data-testid={`requisites-value-${field}`}>
                {loaded.values[field] || "—"}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {registerPanel}

      <RequisitesFromFileSheet
        open={fileOpen}
        onOpenChange={setFileOpen}
        subject={shown.name}
        whose="theirs"
        fields={COMPANY_REQUISITE_FIELDS.filter((field) => !isLocked(field))}
        current={shown}
        onTake={takeFromFile}
      />

      {error && <p className="text-sm text-destructive" data-testid="requisites-error">{error}</p>}
      {loaded.fromRegister && <p className="text-xs text-muted-foreground">{t("fromRegisterNote")}</p>}
      {editing && loaded.locked.length > 0 && <p className="text-xs text-muted-foreground">{t("lockedNote")}</p>}
      <p className="rounded-lg border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{t("signedStay")}</p>

      <div className="flex flex-wrap justify-end gap-2">
        {loaded.canEdit && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setFileOpen(true)} data-testid="requisites-from-file">
              <Upload className="mr-1.5 h-4 w-4" aria-hidden /> {t("fromFile")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={askRegister} disabled={check.state === "asking"} data-testid="requisites-check">
              {t("check")}
            </Button>
          </>
        )}
        {editing ? (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => { onEditingChange(false); setCheck({ state: "idle" }) }}>{t("cancel")}</Button>
            <Button type="button" size="sm" onClick={save} disabled={saving} data-testid="requisites-save">
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t("save")}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )
}
