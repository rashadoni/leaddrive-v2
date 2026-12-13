"use client"

/** A document that is out for signature or finished: who has signed, the file as it stands, what can be done. */
import { useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Building2, Download, Loader2, PenLine, Undo2, Users } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { SignerLine } from "@/components/contracts/contract-signers"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { DocumentHistory } from "@/components/signatures/document-history"
import { PdfPage, usePdf } from "@/components/signatures/pdf-pages"
import { SaveTemplate } from "@/components/signatures/save-template"
import { SIGNER_STATE_CLASS, STATUS_CLASS, StatusDot } from "@/components/signatures/shared"
import { cardHref, cardOf, type SignDocumentView } from "@/components/signatures/types"
import { formatDate, formatDateTime } from "@/lib/format-date"
import { announceSignaturesChanged } from "@/lib/sign-docs/signatures-changed"
import { cn } from "@/lib/utils"

export function DocumentStatus({ doc, onChanged }: { doc: SignDocumentView; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("signatures")
  const locale = useLocale()
  const search = useSearchParams()
  const envelope = doc.envelope
  const signers = envelope?.signers.filter((s) => s.role === "signer") ?? []
  const copies = envelope?.signers.filter((s) => s.role !== "signer") ?? []
  const done = signers.filter((s) => s.state === "signed").length
  const finished = doc.status === "signed"
  const card = cardOf(doc)
  const file = `/api/v1/signatures/${doc.id}/file`
  // another signature on it — another file: the address says so, and the page is read again
  const { state, retry } = usePdf(`${file}?v=${doc.status}-${done}`)
  const [opening, setOpening] = useState(false)
  const [recalling, setRecalling] = useState(false)
  const pageCount = state.status === "ready" ? state.pdf.numPages : doc.pages.length

  const sign = async () => {
    setOpening(true)
    try {
      const res = await fetch(`/api/v1/signatures/${doc.id}/my-link`, { method: "POST" })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data?.path) return window.location.assign(`${body.data.path}?back=${encodeURIComponent(`/signatures/${doc.id}`)}`)
      toast.error(t("openFailed"))
      await onChanged()
    } catch {
      toast.error(t("openFailed"))
    }
    setOpening(false)
  }
  const changed = () => {
    announceSignaturesChanged()
    void onChanged()
  }
  const download = (
    <Button asChild variant={finished ? "default" : "outline"}><a href={`${file}?download=1`} data-testid="signature-download"><Download /> {t(finished ? "downloadSigned" : "downloadNow")}</a></Button>
  )

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        title={<span className="break-words">{doc.title}</span>}
        description={
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <Link href="/signatures" className="text-primary hover:underline">{t("title")}</Link> /
            <StatusDot className={STATUS_CLASS[doc.status]}>{finished ? t("everyoneSigned", { count: signers.length }) : doc.status === "waiting" ? t("signedOf", { signed: done, total: signers.length }) : t(`status_${doc.status}`)}</StatusDot>
          </p>
        }
        actions={
          <>
            {card && <Button asChild variant="outline"><Link href={cardHref(card)}><Building2 /> {t("openCard", { name: card.name })}</Link></Button>}
            {doc.batchId && <Button asChild variant="outline"><Link href={`/signatures/batch/${doc.batchId}`}><Users /> {t("openBatch")}</Link></Button>}
            {doc.may.manage && !doc.batchId && doc.places.length > 0 && <SaveTemplate documentId={doc.id} title={doc.title} />}
            {doc.may.manage && doc.status === "waiting" && (
              <Hint text={t("recallHint")}><Button type="button" variant="outline" onClick={() => setRecalling(true)} data-testid="signature-recall"><Undo2 /> {t("recall")}</Button></Hint>
            )}
            {download}
            {doc.may.sign && <Button type="button" onClick={() => void sign()} disabled={opening} data-testid="signature-sign">{opening ? <Loader2 className="animate-spin" /> : <PenLine />} {t("action_sign")}</Button>}
          </>
        }
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className={cn("order-2 grid gap-5 lg:order-1", finished && pageCount > 1 && "xl:grid-cols-2")}>
          {state.status === "failed" ? (
            <div className="rounded-xl border bg-card p-8 text-center text-sm" data-testid="pdf-failed">
              <p>{t("pdfFailed")}</p>
              <Button type="button" size="sm" variant="outline" className="mt-3" onClick={retry}>{t("retry")}</Button>
            </div>
          ) : (
            Array.from({ length: pageCount }, (_, i) => {
              const sheet = i >= doc.pages.length
              return (
                <div key={i} className="overflow-hidden rounded-xl border bg-card">
                  <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5 text-sm">
                    <span className="font-medium">{t("pageN", { page: i + 1 })} — {t(sheet ? "sheetPage" : "ownPage")}</span>
                    {finished && <span className="text-xs text-muted-foreground">{t(sheet ? "sheetNote" : "ownNote")}</span>}
                  </div>
                  <div className="bg-slate-200/70 p-3 dark:bg-slate-900/60 sm:p-6">
                    <div className="mx-auto max-w-[780px]"><PdfPage pdf={state.status === "ready" ? state.pdf : null} number={i + 1} size={doc.pages[i]} label={t("pageN", { page: i + 1 })} /></div>
                  </div>
                </div>
              )
            })
          )}
        </section>

        <div className="order-1 space-y-5 lg:order-2">
          <section className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">{t("whoSigns")}</h2>
            <div className="mt-2 divide-y">
              {signers.map((signer) => (
                <div key={signer.id}>
                  <SignerLine
                    signer={signer}
                    statusLabel={signer.state === "signed" ? t("state_signed") : signer.state === "declined" ? t("state_declined") : t(`state_${signer.state ?? "sent"}`)}
                    statusClassName={cn("text-xs font-medium", SIGNER_STATE_CLASS[signer.state ?? "sent"])}
                    actionsUrl={doc.may.manage && doc.status === "waiting" ? `/api/v1/signatures/${doc.id}/signers` : null}
                    openFix={search.get("fix") === signer.id}
                    onChanged={changed}
                  />
                  {signer.declineReason && <p className="pb-2 text-sm">«{signer.declineReason}»</p>}
                </div>
              ))}
            </div>
          </section>
          {envelope && (
            <section className="rounded-xl border bg-card p-5 text-sm">
              <h2 className="font-semibold">{t("sending")}</h2>
              <dl className="mt-3 space-y-2.5">
                {([
                  [t("sentAt"), envelope.sentAt ? formatDateTime(envelope.sentAt, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : null],
                  [t("sentBy"), doc.sentBy],
                  [t("linkDays"), !finished && envelope.expiresAt ? t("until", { day: formatDate(envelope.expiresAt, locale, { day: "numeric", month: "long" }) }) : null],
                  [t("copiesTo"), copies.map((c) => c.email || c.phone || c.fullName).join(", ") || null],
                  [t("note"), envelope.message],
                ] as Array<[string, string | null]>).filter(([, value]) => value).map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-3"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 break-words text-right font-medium">{value}</dd></div>
                ))}
              </dl>
            </section>
          )}
          {doc.history.length > 0 && <DocumentHistory history={doc.history} />}
        </div>
      </div>

      <ConfirmDialog
        open={recalling}
        onOpenChange={setRecalling}
        title={t("recallTitle")}
        description={done > 0 ? t("recallTextSigned", { count: done }) : t("recallText")}
        confirmLabel={t("recallYes")}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/signatures/${doc.id}/recall`, { method: "POST" })
          if (!res.ok) throw new Error(t("recallFailed"))
          setRecalling(false)
          announceSignaturesChanged()
          await onChanged()
        }}
      />
    </div>
  )
}
