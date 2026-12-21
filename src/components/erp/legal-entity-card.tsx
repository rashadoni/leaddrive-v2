"use client"

/** The card of an organization of the books (ERP card 008): general information, address and phone, print setup. */
import { useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { LegalEntitySigners } from "@/components/erp/legal-entity-signers"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsPage } from "@/components/erp/settings-page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import {
  CARD_TABS, EMPTY_LEGAL_ENTITY, legalEntityProblems, namesFromShort,
  type CardTab, type FieldProblems, type LegalEntity, type LegalEntityField, type LegalEntityFields, type Signer,
} from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

export interface LegalEntityData { organization: LegalEntity; signers: Signer[]; mayWrite: boolean }

const FIELDS = Object.keys(EMPTY_LEGAL_ENTITY) as LegalEntityField[]
const TABS = Object.keys(CARD_TABS) as CardTab[]
const fieldsOf = (source: LegalEntityFields) => Object.fromEntries(FIELDS.map((field) => [field, source[field]])) as unknown as LegalEntityFields

export function LegalEntityCard({ data, onReload }: { data: LegalEntityData | null; onReload?: () => Promise<void> }) {
  const t = useTranslations("accountingSettings.organizations")
  const problemText = useErpProblem()
  const router = useRouter()
  const [saved, setSaved] = useState<LegalEntity | null>(data?.organization ?? null)
  const [form, setForm] = useState<LegalEntityFields>(() => fieldsOf(data?.organization ?? EMPTY_LEGAL_ENTITY))
  const [tab, setTab] = useState<CardTab>("general")
  const [problems, setProblems] = useState<FieldProblems>({})
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  // What the short name filled in by itself: it follows the short name until a person types their own.
  const offered = useRef({ fullName: "", name: "" })

  const mayWrite = data?.mayWrite ?? true
  const base = saved ? fieldsOf(saved) : EMPTY_LEGAL_ENTITY
  const dirty = mayWrite && FIELDS.some((field) => form[field] !== base[field])
  const guard = useLeaveGuard(dirty)

  const change = (field: LegalEntityField, value: string) => {
    setForm((now) => ({ ...now, [field]: value }))
    if (problems[field]) setProblems(({ [field]: _fixed, ...rest }) => rest)
  }
  const offerNames = () => {
    if (!form.shortName.trim()) return
    const next = namesFromShort(form.shortName)
    const before = offered.current
    setForm((now) => ({
      ...now,
      fullName: !now.fullName || now.fullName === before.fullName ? next.fullName : now.fullName,
      name: !now.name || now.name === before.name ? next.name : now.name,
    }))
    offered.current = next
  }
  /** The first field that is wrong, on whichever tab it stands. */
  const show = (found: FieldProblems) => {
    setProblems(found)
    const first = FIELDS.find((field) => found[field])
    if (!first) return
    setTab(TABS.find((id) => CARD_TABS[id].includes(first)) ?? "general")
    requestAnimationFrame(() => document.getElementById(`erp-org-${first}`)?.focus())
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const found = legalEntityProblems(form)
    if (Object.keys(found).length > 0) return show(found)
    setBusy(true)
    try {
      if (!saved) {
        const made = await erpRequest<{ organization: LegalEntity }>("/legal-entities", { method: "POST", body: form })
        toast.success(t("saved"))
        router.replace(`/accounting/settings/organizations/${made.organization.id}`)
        return
      }
      const { organization } = await erpRequest<{ organization: LegalEntity }>(`/legal-entities/${saved.id}`, { method: "PATCH", body: { ...form, updatedAt: saved.updatedAt } })
      setSaved(organization)
      setForm(fieldsOf(organization))
      toast.success(t("saved"))
    } catch (error) {
      if (error instanceof ErpError && Object.keys(error.problems).length > 0) show(error.problems as FieldProblems)
      else if (error instanceof ErpError && error.code === "STALE") setStale(true)
      else toast.error(problemText(error))
    } finally {
      setBusy(false)
    }
  }

  const field = (name: LegalEntityField, wide = false) => {
    const problem = problems[name]
    const id = `erp-org-${name}`
    const hint = t.has(`hints.${name}` as never) ? t(`hints.${name}` as never) : ""
    return (
      <div className={cn("space-y-1.5", wide && "md:col-span-2")}>
        <Label htmlFor={id}>{t(`fields.${name}` as never)}{name === "shortName" && <span className="text-destructive"> *</span>}</Label>
        <Input
          id={id} autoComplete={NO_AUTOFILL} value={form[name]} disabled={!mayWrite || busy} aria-invalid={Boolean(problem)}
          maxLength={name === "prefix" ? 2 : undefined} inputMode={name === "voen" ? "numeric" : undefined}
          className={cn(problem && PROBLEM_FIELD)} onChange={(event) => change(name, event.target.value)}
          onBlur={name === "shortName" ? offerNames : undefined} />
        {problem ? <FieldProblem text={t(`problems.${problem}` as never)} /> : hint && <p className="text-xs leading-5 text-muted-foreground">{hint}</p>}
      </div>
    )
  }

  return (
    <SettingsPage
      title={<>{saved?.name || t("newTitle")}{saved && <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">{t(`state.${saved.state}` as never)}</span>}</>}
      description={mayWrite ? undefined : t("readOnly")}
      back={{ href: "/accounting/settings/organizations", label: t("title") }}
    >
      {stale && (
        <div role="alert" className="flex max-w-4xl flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          <span className="min-w-0 flex-1">{t("stale")}</span>
          <Button variant="outline" size="sm" onClick={() => void onReload?.()}>{t("reload")}</Button>
        </div>
      )}
      <div className="max-w-4xl rounded-xl border bg-card">
        <div role="tablist" aria-label={t("card")} className="flex flex-wrap gap-1 border-b p-2">
          {TABS.map((id) => {
            const wrong = CARD_TABS[id].some((name) => problems[name])
            return (
              <button key={id} type="button" role="tab" id={`erp-org-tab-${id}`} aria-selected={tab === id} aria-controls={`erp-org-panel-${id}`} onClick={() => setTab(id)}
                className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground", wrong && "text-destructive")}>
                {t(`tabs.${id}` as never)}
              </button>
            )
          })}
        </div>
        <form onSubmit={save} noValidate>
          <div role="tabpanel" id="erp-org-panel-general" aria-labelledby="erp-org-tab-general" hidden={tab !== "general"} className="space-y-6 p-4 md:p-5">
            <div className="grid gap-4 md:grid-cols-2">
              {field("shortName")}{field("name")}{field("fullName", true)}{field("voen")}{field("prefix")}
            </div>
            <fieldset className="grid gap-4 border-t pt-5 md:grid-cols-2">
              <legend className="sr-only">{t("bank")}</legend>
              <h2 className="font-semibold md:col-span-2" aria-hidden>{t("bank")}</h2>
              {field("bankName")}{field("bankAccount")}
            </fieldset>
            <p className="border-t pt-4 text-sm leading-6 text-muted-foreground">{t("elsewhere")}</p>
          </div>
          <div role="tabpanel" id="erp-org-panel-contacts" aria-labelledby="erp-org-tab-contacts" hidden={tab !== "contacts"} className="p-4 md:p-5">
            <div className="grid gap-4 md:grid-cols-2">{field("address", true)}{field("phone")}</div>
          </div>
          {mayWrite && tab !== "print" && (
            <div className="flex flex-wrap items-center gap-3 border-t p-4 md:px-5">
              <Button type="submit" disabled={busy || stale || (saved !== null && !dirty)}>
                {busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t("save")}
              </Button>
              {dirty && <span className="text-sm text-muted-foreground">{t("unsaved")}</span>}
            </div>
          )}
        </form>
        <div role="tabpanel" id="erp-org-panel-print" aria-labelledby="erp-org-tab-print" hidden={tab !== "print"} className="p-4 md:p-5">
          {saved
            ? <LegalEntitySigners legalEntityId={saved.id} initial={data?.signers ?? []} mayWrite={mayWrite} />
            : <p className="text-sm text-muted-foreground">{t("saveFirst")}</p>}
        </div>
      </div>
      <LeaveGuardDialog guard={guard} />
    </SettingsPage>
  )
}
