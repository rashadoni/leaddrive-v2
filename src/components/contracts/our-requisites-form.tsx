"use client"

/**
 * «Bizim rekvizitlər» — our side of a contract, inside the contracts module (owner 2026-12-03, mock «Bizim rekvizitlər»,
 * «Давай»). Our name, VÖEN, address, bank, who signs, the signature and the stamp lived only on «Hesab-faktura
 * ayarları», a page of the Finance module: a client with Contracts alone could not reach it at all, and the wizard's
 * «Ayarlarda doldurun» took everyone else out of the contracts menu — and out of the wizard, losing what was typed.
 *
 * One setting, not two: the form reads and writes the same `settings.invoice` keys as that page (the server merges what
 * it is sent and keeps the rest — numbering, VAT, e-mail texts stay the Finance page's). `page` is the page in the
 * contracts menu; `sheet` is the short form the wizard opens over itself.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Building2, Landmark, Loader2, PenLine, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MARK_MAX_DATA_URL_CHARS, MARK_SOURCE_MAX_BYTES, MarkBox, markPicture, type MarkField } from "@/components/settings/company-mark-picker"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import { RequisitesFromFileSheet } from "@/components/contracts/requisites-from-file"
import { PageJob } from "@/lib/client/page-job"
import { OurBankAccounts } from "@/components/contracts/our-bank-accounts"
import type { ReadField, ReadValues } from "@/lib/clm/requisites-read"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

export const REQUISITE_TEXT_FIELDS = [
  "companyName",
  "companyVoen",
  "companyAddress",
  "companyPhone",
  "companyEmail",
  "bankName",
  "bankCode",
  "bankSwift",
  "bankAccount",
  "bankCorrAccount",
  "bankVoen",
  "signerName",
  "signerTitle",
] as const
export const REQUISITE_MARK_FIELDS = ["signerSignatureUrl", "companyStampUrl"] as const satisfies readonly MarkField[]

type TextField = (typeof REQUISITE_TEXT_FIELDS)[number]
type MarkKey = (typeof REQUISITE_MARK_FIELDS)[number]
export type Requisites = Record<TextField | MarkKey, string>

/** The fields the wizard's short form shows: what «Bizim tərəf» and its bank print. */
const SHEET_FIELDS: readonly TextField[] = ["companyName", "companyVoen", "signerName", "companyAddress", "bankName", "bankAccount"]

export type RequisiteGap = "companyName" | "companyVoen" | "companyAddress" | "signerName" | "bank" | "stamp"

/** What is still empty: what a contract or a letter would print blank. */
export function requisiteGaps(values: Requisites): RequisiteGap[] {
  const empty = (value: string) => !value.trim()
  const gaps: RequisiteGap[] = []
  if (empty(values.companyName)) gaps.push("companyName")
  if (empty(values.companyVoen)) gaps.push("companyVoen")
  if (empty(values.companyAddress)) gaps.push("companyAddress")
  if (empty(values.signerName)) gaps.push("signerName")
  if (empty(values.bankName) || empty(values.bankAccount)) gaps.push("bank")
  if (empty(values.companyStampUrl)) gaps.push("stamp")
  return gaps
}

function emptyRequisites(): Requisites {
  return Object.fromEntries([...REQUISITE_TEXT_FIELDS, ...REQUISITE_MARK_FIELDS].map((key) => [key, ""])) as Requisites
}

/** What the server is sent: the text the form shows, and the pictures only where the form shows them. */
export function requisitesBody(values: Requisites, withMarks: boolean, only?: readonly TextField[]): Record<string, string> {
  const body: Record<string, string> = {}
  for (const key of only ?? REQUISITE_TEXT_FIELDS) body[key] = values[key]
  if (withMarks) for (const key of REQUISITE_MARK_FIELDS) body[key] = values[key]
  return body
}

/** The inputs drawn amber while empty: those a gap above names. */
const GAP_FIELDS: readonly TextField[] = ["companyName", "companyVoen", "companyAddress", "signerName", "bankName", "bankAccount"]

const GAP_KEY: Record<RequisiteGap, string> = {
  companyName: "companyName",
  companyVoen: "voen",
  companyAddress: "address",
  signerName: "signerName",
  bank: "bank",
  stamp: "stamp",
}
const FIELD_KEY: Record<TextField, string> = {
  companyName: "companyName",
  companyVoen: "voen",
  companyAddress: "address",
  companyPhone: "phone",
  companyEmail: "email",
  bankName: "bankName",
  bankCode: "bankCode",
  bankSwift: "bankSwift",
  bankAccount: "bankAccount",
  bankCorrAccount: "bankCorrAccount",
  bankVoen: "bankVoen",
  signerName: "signerName",
  signerTitle: "signerTitle",
}
/** «Наши реквизиты» from our own requisites file (owner 2026-12-04): which field of ours each read field fills. */
const FROM_FILE: Partial<Record<ReadField, TextField>> = {
  name: "companyName",
  voen: "companyVoen",
  address: "companyAddress",
  phone: "companyPhone",
  email: "companyEmail",
  director: "signerName",
  bankName: "bankName",
  bankCode: "bankCode",
  bankSwift: "bankSwift",
  bankAccount: "bankAccount",
  bankCorrAccount: "bankCorrAccount",
  bankVoen: "bankVoen",
}
const FILE_FIELDS = Object.keys(FROM_FILE) as ReadField[]

const PLACEHOLDER: Partial<Record<TextField, string>> = {
  companyVoen: "1234567891",
  companyAddress: "Bakı şəhəri, …",
  companyPhone: "+994 12 000 00 00",
  // no real bank here: product copy never names one of the clients (product-copy-client-names.test.ts)
  bankName: "… Bank ASC",
  bankSwift: "XXXXAZ22",
  bankAccount: "AZ00 XXXX 0000 0000 0000 0000 0000",
  signerTitle: "Direktor",
}

export function OurRequisitesForm({ mode, onSaved, onClose }: { mode: "page" | "sheet"; onSaved?: () => void; onClose?: () => void }) {
  const t = useTranslations("ourRequisites")
  const tc = useTranslations("common")
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  // the server lets only settings write save these (an administrator) — the form says so instead of failing
  const canEdit = checkPermission(role, "settings", "write")

  const [values, setValues] = useState<Requisites>(emptyRequisites)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fileOpen, setFileOpen] = useState(false)
  const [fromFile, setFromFile] = useState<ReadonlySet<TextField>>(new Set())

  useEffect(() => {
    let alive = true
    fetch("/api/v1/settings/invoice")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (!alive) return
        const data = (json?.data ?? {}) as Record<string, unknown>
        setValues((prev) => {
          const next = { ...prev }
          for (const key of [...REQUISITE_TEXT_FIELDS, ...REQUISITE_MARK_FIELDS]) if (typeof data[key] === "string") next[key] = data[key] as string
          return next
        })
      })
      .catch(() => alive && setLoadError(true))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  const gaps = useMemo(() => requisiteGaps(values), [values])
  const fileCurrent = useMemo(
    () => Object.fromEntries(FILE_FIELDS.map((read) => [read, values[FROM_FILE[read] as TextField]])) as Partial<Record<ReadField, string>>,
    [values],
  )
  const takeFromFile = (taken: ReadValues) => {
    const keys: TextField[] = []
    setValues((prev) => {
      const next = { ...prev }
      for (const [read, value] of Object.entries(taken) as [ReadField, string][]) {
        const key = FROM_FILE[read]
        if (key && value !== undefined) {
          next[key] = value
          keys.push(key)
        }
      }
      return next
    })
    setFromFile((seen) => new Set([...seen, ...keys]))
    toast.success(t("fromFileTaken"))
  }
  const set = (key: keyof Requisites, value: string) => setValues((prev) => ({ ...prev, [key]: value }))

  const pickMark = async (field: MarkKey, file: File | undefined) => {
    if (!file) return
    if (file.size > MARK_SOURCE_MAX_BYTES) return void toast.error(t("markFileTooLarge"))
    try {
      const picture = await markPicture(file)
      if (picture.length > MARK_MAX_DATA_URL_CHARS) return void toast.error(t("markTooLarge"))
      set(field, picture)
    } catch {
      toast.error(t("markUnreadable"))
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch("/api/v1/settings/invoice", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "page" ? requisitesBody(values, true) : requisitesBody(values, false, SHEET_FIELDS)),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const known = json.code === "MARK_TOO_LARGE" ? t("markTooLarge") : json.code === "MARK_INVALID" ? t("markInvalid") : res.status === 403 ? t("adminOnly") : null
        throw new Error(known || json.error || tc("failedToSave"))
      }
      // the pictures come back as their addresses: the next save keeps them instead of sending them again
      const data = (json?.data ?? {}) as Record<string, unknown>
      setValues((prev) => {
        const next = { ...prev }
        for (const key of REQUISITE_MARK_FIELDS) if (typeof data[key] === "string") next[key] = data[key] as string
        return next
      })
      toast.success(tc("savedSuccessfully"))
      onSaved?.()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("failedToSave"))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {tc("loading")}
      </div>
    )
  }
  if (loadError) return <p className="py-12 text-center text-sm text-muted-foreground">{t("loadError")}</p>

  const field = (key: TextField, className?: string) => (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={`req-${key}`} className="flex items-center gap-1.5">
        {t(FIELD_KEY[key])}
        {fromFile.has(key) && <span className="rounded bg-primary/10 px-1.5 text-[11px] font-semibold text-primary">{t("fromFileTag")}</span>}
      </Label>
      <Input autoComplete={NO_AUTOFILL}
        id={`req-${key}`}
        value={values[key]}
        placeholder={PLACEHOLDER[key]}
        disabled={!canEdit}
        onChange={(e) => set(key, e.target.value)}
        data-testid={`requisites-${key}`}
        className={cn(GAP_FIELDS.includes(key) && !values[key].trim() && "border-amber-300 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/20")}
      />
    </div>
  )
  const saveButton = canEdit && (
    <Button type="button" onClick={save} disabled={saving} data-testid="requisites-save">
      {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
      {tc("save")}
    </Button>
  )
  const gapsLine = (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="requisites-gaps">
      {gaps.length === 0 ? (
        <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">✓ {t("allFilled")}</span>
      ) : (
        <>
          <b>{t("notFilled")}</b>
          {gaps.map((gap) => (
            <span key={gap} className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 dark:bg-orange-950/50 dark:text-orange-300" data-testid={`requisites-gap-${gap}`}>
              {t(GAP_KEY[gap])}
            </span>
          ))}
        </>
      )}
    </div>
  )
  const adminNote = !canEdit && <p className="text-sm text-muted-foreground" data-testid="requisites-admin-only">{t("adminOnly")}</p>

  if (mode === "sheet") {
    return (
      <div className="flex h-full flex-col gap-4" data-testid="requisites-sheet">
        {gapsLine}
        {adminNote}
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("company")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("companyName", "sm:col-span-2")}
          {field("companyVoen")}
          {field("signerName")}
          {field("companyAddress", "sm:col-span-2")}
        </div>
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("bank")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("bankName")}
          {field("bankAccount")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("sheetMore")}{" "}
          <Link href="/contracts/requisites" target="_blank" rel="noopener" className="underline" data-testid="requisites-sheet-page-link">
            {t("openPage")}
          </Link>
        </p>
        <div className="mt-auto flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" onClick={onClose}>{tc("close")}</Button>
          {saveButton}
        </div>
      </div>
    )
  }

  const card = "min-w-0 rounded-xl border bg-card p-5"
  const cardTitle = (icon: ReactNode, title: string, hint: string) => (
    <div className="mb-4">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</span>
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
    </div>
  )

  return (
    <div className="space-y-5" data-testid="requisites-page">
      {/* «Take our requisites from a file» — one of Da Vinci's jobs on the page — is this page's own sheet. */}
      <PageJob id="requisites-file" ready={canEdit} onOpen={() => setFileOpen(true)} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("sameAsInvoices")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button type="button" variant="outline" onClick={() => setFileOpen(true)} data-testid="requisites-from-file">
              <Upload className="mr-1.5 h-4 w-4" aria-hidden /> {t("fromFile")}
            </Button>
          )}
          {saveButton}
        </div>
      </div>
      <RequisitesFromFileSheet
        open={fileOpen}
        onOpenChange={setFileOpen}
        subject={values.companyName}
        whose="ours"
        fields={FILE_FIELDS}
        current={fileCurrent}
        onTake={takeFromFile}
      />

      <div className="rounded-xl border bg-card px-4 py-3">{gapsLine}</div>
      {adminNote}

      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <section className={card} data-testid="requisites-company">
          {cardTitle(<Building2 className="h-4 w-4" />, t("company"), t("companyHint"))}
          <div className="grid gap-3 sm:grid-cols-2">
            {field("companyName", "sm:col-span-2")}
            {field("companyVoen")}
            {field("companyPhone")}
            {field("companyAddress", "sm:col-span-2")}
            {field("companyEmail", "sm:col-span-2")}
          </div>
        </section>
        <section className={card} data-testid="requisites-bank">
          {cardTitle(<Landmark className="h-4 w-4" />, t("bank"), t("bankHint"))}
          <div className="grid gap-3 sm:grid-cols-2">
            {field("bankName", "sm:col-span-2")}
            {field("bankCode")}
            {field("bankSwift")}
            {field("bankAccount", "sm:col-span-2")}
            {field("bankCorrAccount")}
            {field("bankVoen")}
          </div>
        </section>
      </div>

      <OurBankAccounts canEdit={canEdit} />

      <section className={card} data-testid="requisites-signer">
        {cardTitle(<PenLine className="h-4 w-4" />, t("signer"), t("signerHint"))}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-3 sm:col-span-2 xl:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              {field("signerName")}
              {field("signerTitle")}
            </div>
            <p className="text-xs text-muted-foreground">{t("marksHint")}</p>
          </div>
          <MarkBox
            testId="requisites-signature"
            label={t("signature")}
            url={values.signerSignatureUrl}
            uploadText={t("uploadSignature")}
            canChange={canEdit}
            c={{ markNotShown: t("markNotShown"), fileHint: t("fileHint"), replace: t("replace"), remove: t("remove") }}
            onPick={(file) => pickMark("signerSignatureUrl", file)}
            onRemove={() => set("signerSignatureUrl", "")}
          />
          <MarkBox
            testId="requisites-stamp"
            label={t("stamp")}
            url={values.companyStampUrl}
            uploadText={t("uploadStamp")}
            canChange={canEdit}
            c={{ markNotShown: t("markNotShown"), fileHint: t("fileHint"), replace: t("replace"), remove: t("remove") }}
            onPick={(file) => pickMark("companyStampUrl", file)}
            onRemove={() => set("companyStampUrl", "")}
          />
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        {(["Wizard", "Letter", "Docs"] as const).map((where) => (
          <div key={where} className="rounded-xl border bg-card px-4 py-3 text-sm">
            <b className="block">{t(`where${where}`)}</b>
            <span className="text-muted-foreground">{t(`where${where}What`)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
