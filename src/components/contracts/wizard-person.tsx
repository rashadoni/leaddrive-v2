"use client"

/**
 * The wizard's step 2 when the other side is a private person (owner 2026-12-02, mock «Договор с физлицом по FİN»):
 * find them among the CRM's contacts by name, phone or the whole FİN, else type them in from the identity document.
 *
 * There is no open registry of people: what is typed here is kept on the contact card, sealed
 * (src/lib/contacts/person-document-store.ts), and the next contract fills it by itself.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { CheckCircle2, Loader2, Lock, Search, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { BANK_FIELDS, type BankField } from "@/lib/companies/bank-requisites"
import { PERSON_DOC_KINDS, normaliseFin, personIntro, type DocLang, type PersonDocKind, type PersonDocument } from "@/lib/contacts/person-document"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { cn } from "@/lib/utils"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"

type Bank = Record<BankField, string>

export interface PersonForm {
  /** The contact card this person is; null — a new card is made with the contract. */
  contactId: string | null
  legalName: string
  kind: PersonDocKind
  fin: string
  number: string
  issuedAt: string
  issuedBy: string
  country: string
  address: string
  phone: string
  email: string
  bank: Bank
  saveDocument: boolean
}

/** A contact as the server gives it to the wizard: the card and, for someone who reads contacts, its document. */
export interface PersonCard {
  id: string
  fullName: string
  phone: string | null
  email: string | null
  document: PersonDocument | null
}

interface Hit {
  id: string
  fullName: string
  phone: string | null
  company: { id: string; name: string } | null
  hasDocument: boolean
  legalName: string | null
  fin: string | null
  finMatch: boolean
}

const blankBank = (): Bank => Object.fromEntries(BANK_FIELDS.map((f) => [f, ""])) as Bank

export function emptyPersonForm(): PersonForm {
  return {
    contactId: null,
    legalName: "",
    kind: "id_card",
    fin: "",
    number: "",
    issuedAt: "",
    issuedBy: "",
    country: "",
    address: "",
    phone: "",
    email: "",
    bank: blankBank(),
    saveDocument: true,
  }
}

export function personFormFrom(card: PersonCard): PersonForm {
  const doc = card.document
  return {
    contactId: card.id,
    legalName: doc?.legalName ?? card.fullName,
    kind: doc?.kind ?? "id_card",
    fin: doc?.fin ?? "",
    number: doc?.number ?? "",
    issuedAt: doc?.issuedAt ?? "",
    issuedBy: doc?.issuedBy ?? "",
    country: doc?.country ?? "",
    address: doc?.address ?? "",
    phone: card.phone ?? "",
    email: card.email ?? "",
    bank: Object.fromEntries(BANK_FIELDS.map((f) => [f, doc?.bank?.[f] ?? ""])) as Bank,
    saveDocument: true,
  }
}

/** What is wrong with the FİN as typed: nothing, missing (an ID card or a residence permit has one), or not seven signs. */
export function finProblem(form: Pick<PersonForm, "fin" | "kind">): null | "required" | "invalid" {
  const typed = form.fin.replace(/\s+/g, "")
  if (!typed) return form.kind === "passport" ? null : "required"
  return normaliseFin(typed) ? null : "invalid"
}

const text = (value: string) => value.trim() || null

/** The document as the server's `personDocumentInput` takes it. */
export function personPayload(form: PersonForm) {
  return {
    legalName: form.legalName.trim(),
    kind: form.kind,
    fin: text(form.fin),
    number: text(form.number),
    issuedAt: form.issuedAt || null,
    issuedBy: text(form.issuedBy),
    country: form.kind === "passport" ? text(form.country) : null,
    address: text(form.address),
    bank: Object.fromEntries(BANK_FIELDS.map((f) => [f, form.bank[f].trim() || null])),
  }
}

/** The document as the contract will write it — for the line «so the contract names them». */
function documentOf(form: PersonForm): PersonDocument {
  const payload = personPayload(form)
  return {
    ...payload,
    fin: payload.fin ? (normaliseFin(payload.fin) ?? payload.fin) : null,
    bank: payload.bank as PersonDocument["bank"],
  }
}

export function PersonCounterparty({
  value,
  onChange,
  textLang,
  mark = null,
}: {
  value: PersonForm
  onChange: (next: PersonForm) => void
  /** The language the contract's text is written in: the line below shows the person as the text will. */
  textLang: DocLang
  /** What keeps step 2 from going on, at its field (`wizard-person-name`, `wizard-person-fin`) — after a try. */
  mark?: { target: string; text: string } | null
}) {
  const t = useTranslations("contractWizard")
  const tb = useTranslations("companyBank")
  const [query, setQuery] = useState("")
  const [search, setSearch] = useState<{ state: "idle" | "busy" | "done" | "denied" | "error"; hits: Hit[] }>({ state: "idle", hits: [] })
  const [picking, setPicking] = useState<string | null>(null)
  const [finTouched, setFinTouched] = useState(false)
  const [showBank, setShowBank] = useState(() => BANK_FIELDS.some((f) => value.bank[f].trim()))

  const set = <K extends keyof PersonForm>(key: K, next: PersonForm[K]) => onChange({ ...value, [key]: next })

  const find = async () => {
    const q = query.trim()
    if (q.length < 2) return
    setSearch({ state: "busy", hits: [] })
    const res = await fetch(`/api/v1/contracts/wizard/people?q=${encodeURIComponent(q)}`).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (res?.status === 403) return setSearch({ state: "denied", hits: [] })
    if (!res?.ok || !json?.success) return setSearch({ state: "error", hits: [] })
    setSearch({ state: "done", hits: json.data as Hit[] })
  }

  const pick = async (hit: Hit) => {
    setPicking(hit.id)
    const res = await fetch(`/api/v1/contracts/wizard/people?id=${encodeURIComponent(hit.id)}`).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    setPicking(null)
    if (!res?.ok || !json?.success) return setSearch((s) => ({ ...s, state: "error" }))
    onChange(personFormFrom(json.data as PersonCard))
    setShowBank(BANK_FIELDS.some((f) => Boolean((json.data as PersonCard).document?.bank?.[f])))
  }

  const problem = finProblem(value)
  const finCount = value.fin.replace(/\s+/g, "").length
  const finOptional = value.kind === "passport"
  const named = value.legalName.trim() ? personIntro(documentOf(value), textLang) : null

  return (
    <div className="space-y-3" data-testid="wizard-person">
      <div>
        <Label htmlFor="wizard-person-search">{t("personSearch")}</Label>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            void find()
          }}
        >
          <Input id="wizard-person-search" className="sm:flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("personSearchPlaceholder")} />
          <Button type="submit" variant="outline" disabled={search.state === "busy" || query.trim().length < 2} data-testid="wizard-person-find">
            {search.state === "busy" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Search className="mr-1 h-4 w-4" />}
            {t("personFind")}
          </Button>
        </form>
      </div>

      {search.state === "done" && search.hits.length > 0 && (
        <ul className="divide-y rounded-md border" data-testid="wizard-person-hits">
          {search.hits.map((hit) => {
            const chosen = value.contactId === hit.id
            return (
              <li key={hit.id} className={`flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm ${chosen ? "bg-primary/5" : ""}`}>
                <div className="min-w-0">
                  <p className="font-medium">{hit.fullName}</p>
                  <p className="text-xs text-muted-foreground">
                    {[hit.phone, hit.fin ? `FİN ${hit.fin}` : t("personNoFin"), hit.company?.name].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button type="button" size="sm" variant={chosen ? "secondary" : "outline"} onClick={() => pick(hit)} disabled={picking !== null} data-testid={`wizard-person-pick-${hit.id}`}>
                  {picking === hit.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                  {chosen ? t("personPicked") : t("personPick")}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {search.state === "done" && search.hits.length === 0 && (
        <p className="rounded-md bg-muted/50 p-2.5 text-sm" data-testid="wizard-person-none">
          {t("personNotFound")}
        </p>
      )}
      {search.state === "denied" && <p className="text-sm text-muted-foreground">{t("personSearchDenied")}</p>}
      {search.state === "error" && <p className="text-sm text-destructive">{t("personSearchError")}</p>}

      {value.contactId ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="wizard-person-known">
          <UserRound className="h-3.5 w-3.5" /> {t("personKnown")}
          <button type="button" className="underline" onClick={() => onChange(emptyPersonForm())}>
            {t("personOther")}
          </button>
        </p>
      ) : (
        value.legalName.trim() && <p className="text-xs text-muted-foreground">{t("personNew")}</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="wizard-person-name">{`${t("personName")} *`}</Label>
          <Input
            autoComplete={NO_AUTOFILL}
            id="wizard-person-name"
            className={cn(mark?.target === "wizard-person-name" && PROBLEM_FIELD)}
            aria-invalid={mark?.target === "wizard-person-name" || undefined}
            value={value.legalName}
            maxLength={200}
            onChange={(e) => set("legalName", e.target.value)}
          />
          {mark?.target === "wizard-person-name" && <FieldProblem text={mark.text} />}
        </div>
        <div>
          <Label htmlFor="wizard-person-kind">{t("personDocKind")}</Label>
          <Select id="wizard-person-kind" value={value.kind} onChange={(e) => set("kind", e.target.value as PersonDocKind)}>
            {PERSON_DOC_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`personDoc_${kind}`)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="wizard-person-fin">{finOptional ? `FİN · ${t("optional")}` : "FİN *"}</Label>
          <Input autoComplete={NO_AUTOFILL}
            id="wizard-person-fin"
            value={value.fin}
            maxLength={20}
            autoCapitalize="characters"
            spellCheck={false}
            className={cn("font-mono uppercase", mark?.target === "wizard-person-fin" && PROBLEM_FIELD)}
            aria-invalid={(finTouched && problem !== null) || mark?.target === "wizard-person-fin"}
            onBlur={() => setFinTouched(true)}
            onChange={(e) => set("fin", e.target.value.toUpperCase())}
          />
          {problem === "invalid" && (finTouched || finCount >= 7) && (
            <p className="mt-1 text-xs text-destructive" data-testid="wizard-person-fin-problem">
              {t("personFinInvalid", { count: finCount })}
            </p>
          )}
          {problem === "required" && finTouched && <p className="mt-1 text-xs text-destructive">{t("personFinRequired")}</p>}
          {/* tried to go on and the field has said nothing yet: the reason is said here */}
          {mark?.target === "wizard-person-fin" && !finTouched && !(problem === "invalid" && finCount >= 7) && <FieldProblem text={mark.text} />}
          {finOptional && <p className="mt-1 text-xs text-muted-foreground">{t("personPassportHint")}</p>}
        </div>
        <div>
          <Label htmlFor="wizard-person-number">{t("personDocNumber")}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-number" value={value.number} maxLength={40} placeholder={t("personAsOnDocument")} onChange={(e) => set("number", e.target.value)} />
        </div>
        {value.kind === "passport" ? (
          <div>
            <Label htmlFor="wizard-person-country">{t("personCountry")}</Label>
            <Input autoComplete={NO_AUTOFILL} id="wizard-person-country" value={value.country} maxLength={80} onChange={(e) => set("country", e.target.value)} />
          </div>
        ) : (
          <div className="hidden sm:block" aria-hidden />
        )}
        <div>
          <Label htmlFor="wizard-person-issued-at">{t("personIssuedAt")}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-issued-at" type="date" value={value.issuedAt} onChange={(e) => set("issuedAt", e.target.value)} />
        </div>
        <div>
          <Label htmlFor="wizard-person-issued-by">{t("personIssuedBy")}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-issued-by" value={value.issuedBy} maxLength={200} placeholder="ASAN xidmət" onChange={(e) => set("issuedBy", e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="wizard-person-address">{t("personAddress")}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-address" value={value.address} maxLength={500} placeholder={t("personAsOnDocument")} onChange={(e) => set("address", e.target.value)} />
        </div>
        <div>
          <Label htmlFor="wizard-person-phone">{t("personPhone")}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-phone" type="tel" inputMode="tel" value={value.phone} maxLength={40} placeholder="+994 50 000 00 00" onChange={(e) => set("phone", e.target.value)} />
        </div>
        <div>
          <Label htmlFor="wizard-person-email">{`E-mail · ${t("optional")}`}</Label>
          <Input autoComplete={NO_AUTOFILL} id="wizard-person-email" type="email" value={value.email} maxLength={200} onChange={(e) => set("email", e.target.value)} />
        </div>
      </div>

      <fieldset className="rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">
          <button type="button" className="flex items-center gap-1.5" aria-expanded={showBank} onClick={() => setShowBank((x) => !x)} data-testid="wizard-person-bank-toggle">
            <span aria-hidden>{showBank ? "▾" : "▸"}</span> {t("personBank")}
          </button>
        </legend>
        {!showBank && <p className="text-xs text-muted-foreground">{t("personBankHint")}</p>}
        {showBank && (
          <div className="grid gap-3 sm:grid-cols-2">
            {BANK_FIELDS.map((field) => (
              <div key={field}>
                <Label htmlFor={`wizard-person-${field}`}>{tb(field)}</Label>
                <Input autoComplete={NO_AUTOFILL} id={`wizard-person-${field}`} value={value.bank[field]} onChange={(e) => set("bank", { ...value.bank, [field]: e.target.value })} />
              </div>
            ))}
          </div>
        )}
      </fieldset>

      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input type="checkbox" className="mt-0.5 accent-[hsl(var(--primary))]" checked={value.saveDocument} onChange={(e) => set("saveDocument", e.target.checked)} data-testid="wizard-person-save" />
        {t("personSave")}
      </label>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("personSealed")}
      </p>

      {named && (
        <div className="rounded-md border border-dashed p-3 text-sm" data-testid="wizard-person-named">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5" /> {t("personNamedAs")}
          </p>
          <p className="break-words">{named}</p>
        </div>
      )}
    </div>
  )
}
