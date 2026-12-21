"use client"

/**
 * «Документ человека» on a contact card (owner 2026-12-02, mock «Договор с физлицом по FİN»): the identity document
 * a contract with this person is made by. The next contract fills it by itself.
 *
 * Someone who may change contacts sees it whole and may change it; someone who only reads them sees the name, the
 * kind of document and «••••P7Q» (GET /api/v1/contacts/[id]/identity decides, not this screen).
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Lock, Pencil, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PERSON_DOC_KINDS, normaliseFin, type PersonDocKind, type PersonDocument } from "@/lib/contacts/person-document"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

type Loaded =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; canEdit: boolean; masked: boolean; document: Partial<PersonDocument> & { legalName: string; kind: PersonDocKind } | null }

interface Form {
  legalName: string
  kind: PersonDocKind
  fin: string
  number: string
  issuedAt: string
  issuedBy: string
  country: string
  address: string
}

const dayText = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join(".") : null)

function formOf(document: Partial<PersonDocument> | null, fallbackName: string): Form {
  return {
    legalName: document?.legalName ?? fallbackName,
    kind: document?.kind ?? "id_card",
    fin: document?.fin ?? "",
    number: document?.number ?? "",
    issuedAt: document?.issuedAt ?? "",
    issuedBy: document?.issuedBy ?? "",
    country: document?.country ?? "",
    address: document?.address ?? "",
  }
}

export function PersonDocumentPanel({
  contactId,
  contactName,
  /** Draw nothing while there is no document and nobody here may add one (the «Обзор» tab of a company's employee). */
  hideWhenEmpty = false,
  /** Where the document is read and written: the CRM's contact card, or «Договоры → Контрагенты» for a client without CRM. */
  endpoint,
}: {
  contactId: string
  contactName: string
  hideWhenEmpty?: boolean
  endpoint?: string
}) {
  const t = useTranslations("personDocument")
  const tw = useTranslations("contractWizard")
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" })
  const [editing, setEditing] = useState<Form | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const url = endpoint ?? `/api/v1/contacts/${encodeURIComponent(contactId)}/identity`

  /** Bumped after a save: the panel reads the card again. */
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch(url)
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => null) }))
      .catch(() => ({ ok: false, json: null }))
      .then(({ ok, json }) => {
        if (cancelled) return
        if (!ok || !json?.success) return setLoaded({ state: "failed" })
        setLoaded({ state: "ready", canEdit: json.canEdit === true, masked: json.data?.masked === true, document: json.data?.document ?? null })
      })
    return () => {
      cancelled = true
    }
  }, [url, version])

  if (loaded.state === "failed") return null
  if (loaded.state === "loading") {
    return hideWhenEmpty ? null : (
      <div className="flex justify-center rounded-xl border bg-card p-4 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    )
  }
  const { document, canEdit, masked } = loaded
  if (!document && (hideWhenEmpty || !canEdit)) return null

  const save = async () => {
    if (!editing) return
    setSaving(true)
    setError(null)
    const keptBank = loaded.document && !masked ? (loaded.document as PersonDocument).bank : undefined
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document: {
          legalName: editing.legalName.trim(),
          kind: editing.kind,
          fin: editing.fin.trim() || null,
          number: editing.number.trim() || null,
          issuedAt: editing.issuedAt || null,
          issuedBy: editing.issuedBy.trim() || null,
          country: editing.kind === "passport" ? editing.country.trim() || null : null,
          address: editing.address.trim() || null,
          ...(keptBank ? { bank: keptBank } : {}),
        },
      }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    setSaving(false)
    if (!res?.ok || !json?.success) {
      const code = json?.code
      setError(
        code === "PERSON_FIN_REQUIRED"
          ? tw("personFinRequired")
          : code === "PERSON_FIN_INVALID"
            ? tw("personFinInvalidShort")
            : code === "PERSON_ISSUED_IN_FUTURE"
              ? tw("errIssuedFuture")
              : t("saveFailed"),
      )
      return
    }
    setEditing(null)
    setVersion((v) => v + 1)
  }

  const finTyped = editing?.fin.replace(/\s+/g, "") ?? ""
  const finBad = editing ? (finTyped ? !normaliseFin(finTyped) : editing.kind !== "passport") : false

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" data-testid="person-document">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t("title")}</h3>
          <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
        </div>
        {canEdit && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(formOf(document, contactName))} data-testid="person-document-edit">
            {document ? <Pencil className="mr-1 h-3.5 w-3.5" /> : <Plus className="mr-1 h-3.5 w-3.5" />}
            {document ? t("edit") : t("add")}
          </Button>
        )}
      </div>
      {document ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t("name")}</dt>
          <dd className="break-words">{document.legalName}</dd>
          <dt className="text-muted-foreground">FİN</dt>
          <dd className="font-mono" data-testid="person-document-fin">{document.fin || "—"}</dd>
          <dt className="text-muted-foreground">{t("document")}</dt>
          <dd className="break-words">
            {[tw(`personDoc_${document.kind}`), !masked ? document.number : null, !masked ? dayText(document.issuedAt) : null, !masked ? document.issuedBy : null]
              .filter(Boolean)
              .join(" · ")}
          </dd>
          {!masked && document.kind === "passport" && document.country && (
            <>
              <dt className="text-muted-foreground">{tw("personCountry")}</dt>
              <dd>{document.country}</dd>
            </>
          )}
          {!masked && (
            <>
              <dt className="text-muted-foreground">{t("registration")}</dt>
              <dd className="break-words">{document.address || "—"}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {masked ? t("maskedNote") : t("fullNote")}
      </p>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} widthClassName="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        {editing && (
          <DialogContent>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="person-doc-name">{`${tw("personName")} *`}</Label>
                <Input autoComplete={NO_AUTOFILL} id="person-doc-name" value={editing.legalName} maxLength={200} onChange={(e) => setEditing({ ...editing, legalName: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="person-doc-kind">{tw("personDocKind")}</Label>
                <Select id="person-doc-kind" value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as PersonDocKind })}>
                  {PERSON_DOC_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {tw(`personDoc_${kind}`)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="person-doc-fin">{editing.kind === "passport" ? `FİN · ${tw("optional")}` : "FİN *"}</Label>
                <Input autoComplete={NO_AUTOFILL}
                  id="person-doc-fin"
                  className="font-mono uppercase"
                  value={editing.fin}
                  maxLength={20}
                  aria-invalid={finBad}
                  onChange={(e) => setEditing({ ...editing, fin: e.target.value.toUpperCase() })}
                />
                {finTyped && finBad && <p className="mt-1 text-xs text-destructive">{tw("personFinInvalid", { count: finTyped.length })}</p>}
              </div>
              <div>
                <Label htmlFor="person-doc-number">{tw("personDocNumber")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="person-doc-number" value={editing.number} maxLength={40} onChange={(e) => setEditing({ ...editing, number: e.target.value })} />
              </div>
              {editing.kind === "passport" ? (
                <div>
                  <Label htmlFor="person-doc-country">{tw("personCountry")}</Label>
                  <Input autoComplete={NO_AUTOFILL} id="person-doc-country" value={editing.country} maxLength={80} onChange={(e) => setEditing({ ...editing, country: e.target.value })} />
                </div>
              ) : (
                <div className="hidden sm:block" aria-hidden />
              )}
              <div>
                <Label htmlFor="person-doc-issued-at">{tw("personIssuedAt")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="person-doc-issued-at" type="date" value={editing.issuedAt} onChange={(e) => setEditing({ ...editing, issuedAt: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="person-doc-issued-by">{tw("personIssuedBy")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="person-doc-issued-by" value={editing.issuedBy} maxLength={200} onChange={(e) => setEditing({ ...editing, issuedBy: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="person-doc-address">{tw("personAddress")}</Label>
                <Input autoComplete={NO_AUTOFILL} id="person-doc-address" value={editing.address} maxLength={500} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
              </div>
            </div>
            {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          </DialogContent>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setEditing(null)}>
            {t("cancel")}
          </Button>
          <Button type="button" onClick={save} disabled={saving || !editing?.legalName.trim() || finBad} data-testid="person-document-save">
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  )
}
