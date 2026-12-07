"use client"

/**
 * Signing a price protocol or an acceptance act, on its page — the contract's
 * own e-sign flow pointed at the document (…/documents/[docId]/esign):
 *   draft      — «İmzaya göndər»: who signs (the people who signed the
 *                contract come first) — name, mobile number, e-mail — then
 *                who was sent what;
 *   in_signing — who has signed and who not yet, «Напомнить» and a corrected
 *                number for one who has not, and «İmzadan geri çağır»
 *                (the document becomes a draft again, the links die);
 *   signed     — the signature sheet and the signed PDF.
 * In draft and in signing, «Подписан на бумаге» records a paper signature instead
 * (contract-document-paper-signature.tsx); a document signed so shows the day and the scan.
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import {
  SignerDraftFields,
  SignerLine,
  SignersSentList,
  emptySignerDraft,
  signerContactErrorKey,
  signerDraftsProblem,
  type SignerDraft,
  type SignerView,
  type SigningLink,
} from "@/components/contracts/contract-signers"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { EsignSignatureSheet } from "@/components/contract-esign-signature-sheet"
import { DocumentPaperSignatureButton, DocumentPaperSignedRow } from "@/components/contracts/contract-document-paper-signature"

type DocStatus = "draft" | "in_signing" | "signed" | "cancelled"
type Signer = SignerView
interface Envelope { id: string; status: string; sentAt: string | null; completedAt: string | null; boundContentHash: string | null; signers: Signer[] }

export function ContractDocumentSigning({
  contractId,
  docId,
  status,
  hasLines,
  unsaved,
  blockedReason = null,
  paperConsequence,
  paperSigned = null,
  onChanged,
}: {
  contractId: string
  docId: string
  status: DocStatus
  /** The saved document has lines: an empty one is not sent. */
  hasLines: boolean
  /** Edits not saved yet: what goes for signing is the saved document. */
  unsaved: boolean
  /** Why it may not be signed yet, beside the two above (an incomplete amendment); null — it may. */
  blockedReason?: string | null
  /** What a signature on paper leads to, in words; the default says the document becomes signed. */
  paperConsequence?: string
  /** Signed on paper: the day and the scan. */
  paperSigned?: { signedAt: string; scan: { fileName: string; originalName: string } | null } | null
  onChanged: () => void
}) {
  const t = useTranslations("contractDocuments")
  const tc = useTranslations("contracts")
  const locale = useLocale()
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  const base = `/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}`
  const [envelopes, setEnvelopes] = useState<Envelope[]>([])
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<SignerDraft[]>([emptySignerDraft()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [links, setLinks] = useState<SigningLink[]>([])
  const [sent, setSent] = useState<Signer[]>([])
  const [confirmRecall, setConfirmRecall] = useState(false)

  const load = useCallback(() => {
    fetch(`${base}/esign`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setEnvelopes((json?.data?.envelopes as Envelope[]) ?? []))
      .catch(() => setEnvelopes([]))
  }, [base])
  useEffect(load, [load, status])

  // The people who signed the contract usually sign its protocol and acts too.
  const openDialog = async () => {
    setError(null)
    setOpen(true)
    const json = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/esign`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    const done = ((json?.data ?? []) as Envelope[]).find((e) => e.status === "completed")
    const people: SignerDraft[] =
      done?.signers
        .filter((s) => s.role === "signer")
        .map((s) => ({ fullName: s.fullName, phone: formatSignerPhone(s.phone), email: s.email ?? "", role: "signer" as const })) ?? []
    if (people.length > 0) setRows(people)
  }

  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`${base}/esign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signers: rows.map((r) => ({ fullName: r.fullName.trim(), phone: r.phone.trim() || null, email: r.email.trim() || null })),
          lang,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        if (json?.code === "SIGNER_CONTACT") {
          setError(tc(signerContactErrorKey(json.problem)))
          return
        }
        setError(json?.errorKey === "esignNotConfigured" ? t("errEsignNotConfigured") : json?.code === "CONFLICT" ? t("errChanged") : json?.code === "NO_LINES" ? t("errNoLines") : json?.code === "CONTRACT_NOT_SIGNED" ? t("errContractNotSigned") : json?.code === "CONTRACT_CLOSED" ? t("errContractClosed") : t("errSend"))
        return
      }
      setLinks(json.data.signingLinks as SigningLink[])
      setSent((json.data.signers ?? []) as Signer[])
      setOpen(false)
      onChanged()
    } catch {
      // the request did not reach the server: the signers typed stay in the form
      setError(t("errSend"))
    } finally {
      setBusy(false)
    }
  }

  const blocked = unsaved ? t("saveFirst") : !hasLines ? t("errNoLines") : blockedReason
  const paperButton = (
    <DocumentPaperSignatureButton
      contractId={contractId}
      docId={docId}
      inSigning={status === "in_signing"}
      blockedReason={blocked}
      consequence={paperConsequence ?? t("paperConsequence")}
      onSigned={onChanged}
    />
  )
  const live = envelopes.find((e) => e.status === "sent" || e.status === "in_progress")
  const completed = envelopes.find((e) => e.status === "completed")
  const rowsValid = rows.length > 0 && signerDraftsProblem(rows) === null
  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      return "UTC"
    }
  })()

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" data-testid="document-signing">
      <h2 className="text-base font-semibold">{t("signingTitle")}</h2>

      {status === "draft" && !open && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{t("signingDraft")}</p>
          <div className="flex flex-wrap gap-2">
            {paperButton}
            <Hint text={blocked ?? t("sendHint")} wrap>
              <Button onClick={openDialog} disabled={Boolean(blocked)} data-testid="document-send-open">
                <Send className="mr-1 h-4 w-4" /> {t("send")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {status === "draft" && open && (
        <div className="space-y-3" data-testid="document-send-form">
          <p className="text-sm text-muted-foreground">{t("sendExplain")}</p>
          <SignerDraftFields rows={rows} onChange={setRows} idPrefix="signer" />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("close")}
            </Button>
            <Hint text={rowsValid ? null : t("signersInvalid")} wrap>
              <Button onClick={send} disabled={busy || !rowsValid} data-testid="document-send">
                {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {t("send")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {links.length > 0 && sent.length > 0 && (
        <div className="space-y-2 rounded-md border p-3" data-testid="document-signing-links">
          <p className="text-sm">{t("linksExplain")}</p>
          <SignersSentList signers={sent} links={links} />
        </div>
      )}

      {status === "in_signing" && live && (
        <div className="space-y-2" data-testid="document-in-signing">
          <div className="divide-y rounded-md border px-3 text-sm">
            {live.signers.map((s) => (
              <SignerLine
                key={s.id}
                signer={s}
                statusLabel={t(`signer_${s.status}`)}
                statusClassName={`rounded-full px-2 py-0.5 text-[11px] ${s.status === "signed" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-muted"}`}
                actionsUrl={`/api/v1/contracts/${encodeURIComponent(contractId)}/esign/${encodeURIComponent(live.id)}/signers`}
                onChanged={load}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Hint text={t("recallHint")}>
              <Button variant="outline" onClick={() => setConfirmRecall(true)} data-testid="document-recall">
                {t("recall")}
              </Button>
            </Hint>
            {paperButton}
          </div>
        </div>
      )}

      {status === "signed" && paperSigned && <DocumentPaperSignedRow signedAt={paperSigned.signedAt} scan={paperSigned.scan} />}

      {status === "signed" && completed && completed.boundContentHash && (
        <EsignSignatureSheet
          envelope={completed}
          signedVersion={{ versionNo: null, contentHash: completed.boundContentHash }}
          pdfUrl={`${base}/pdf?lang=${lang}&signed=1&download=1&tz=${encodeURIComponent(tz)}`}
        />
      )}

      {error && <p className="text-sm text-destructive" data-testid="document-signing-error">{error}</p>}

      <ConfirmDialog
        open={confirmRecall}
        onOpenChange={setConfirmRecall}
        title={t("recallTitle")}
        description={t("recallDescription")}
        confirmLabel={t("recall")}
        onConfirm={async () => {
          const res = await fetch(`${base}/esign`, { method: "DELETE" })
          if (!res.ok) throw new Error(t("errSend"))
          setLinks([])
          setSent([])
          onChanged()
        }}
      />
    </section>
  )
}
